-- V3.1 deltas (docs/DECISIONS.md section 8 and 2.4). The init migration is applied and never edited.
--
-- Grants. New functions are revoked from public, anon and authenticated and granted to service_role only,
-- except match_passages and recheck_sources (security invoker, RLS applies), granted to authenticated.
-- Server-only (security definer) functions use `set search_path = ''` and schema-qualified names.
-- New tables are service-only: RLS on, no policies, no grants to anon or authenticated.
-- Sample cloning (clone_sample) is on the cut list (DECISIONS 16) and is not created here.

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8.1 Profiles: consent
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column free_fallback_consent_at timestamptz,
  add column free_fallback_consent_version text,
  add column age_confirmed_at timestamptz,
  add column allow_gemini_free boolean not null default false,
  add column gemini_consent_at timestamptz,
  add column gemini_consent_version text,
  add constraint profiles_free_fallback_consent_chk check (
    not allow_free_fallback
    or (free_fallback_consent_at is not null
        and free_fallback_consent_version is not null
        and age_confirmed_at is not null)),
  add constraint profiles_gemini_consent_chk check (
    not allow_gemini_free
    or (allow_free_fallback
        and gemini_consent_at is not null
        and gemini_consent_version is not null));

-- ---------------------------------------------------------------------------
-- 8.2 Pages: staging lines (written by extract, set to null by chunk; shape owned by ingest/extract.ts)
-- 8.3 Jobs: slices
-- ---------------------------------------------------------------------------
alter table public.pages add column lines jsonb;
alter table public.jobs add column slices int not null default 0;

-- ---------------------------------------------------------------------------
-- 8.4 Job functions. Every lease function takes (p_job_id, p_lease_token, ...), updates only the row whose
-- id and lease_token match and whose state is 'running', and returns false when the lease was lost.
-- The job runner, not these functions, sets document_versions.status, progress and error_code
-- (except fail_exhausted_jobs, below).
-- ---------------------------------------------------------------------------
drop function public.claim_job(text[], int);

create or replace function public.claim_job(p_lane text, p_lease_seconds int default 330)
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  kinds text[] := case p_lane
    when 'light' then array['purge_version', 'purge_document', 'purge_account']
    when 'heavy' then array['ingest', 'brief'] end;
begin
  if kinds is null then
    raise exception 'unknown lane';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sourcelens.claim_job.' || p_lane));
  if p_lane = 'heavy' and exists (
    select 1 from public.jobs r
     where r.kind = any (kinds) and r.state = 'running' and r.lease_until >= pg_catalog.now()) then
    return;
  end if;
  return query
  update public.jobs j
     set state = 'running',
         lease_until = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds),
         lease_token = pg_catalog.gen_random_uuid(),
         attempts = j.attempts + 1,
         updated_at = pg_catalog.now()
   where j.id = (
     select q.id from public.jobs q
      where ((q.state = 'queued' and q.run_after <= pg_catalog.now())
             or (q.state = 'running' and q.lease_until < pg_catalog.now()))
        and q.kind = any (kinds)
        and q.attempts < q.max_attempts
      order by q.run_after
      for update skip locked
      limit 1)
  returning j.*;
end;
$$;

-- Extend the lease and checkpoint the step and cursor.
create or replace function public.touch_lease(
  p_job_id uuid, p_lease_token uuid, p_step text, p_cursor jsonb, p_lease_seconds int default 330)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set lease_until = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds),
         step = p_step,
         cursor = coalesce(p_cursor, cursor),
         updated_at = pg_catalog.now()
   where id = p_job_id and lease_token = p_lease_token and state = 'running';
  return found;
end;
$$;

-- Graceful end of a slice: requeue now, refund the attempt, count the slice. At 40 slices the job fails.
create or replace function public.yield_job(p_job_id uuid, p_lease_token uuid, p_step text, p_cursor jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set state = case when slices + 1 >= 40 then 'failed' else 'queued' end,
         last_error_code = case when slices + 1 >= 40 then 'too_many_slices' else last_error_code end,
         finished_at = case when slices + 1 >= 40 then pg_catalog.now() else finished_at end,
         attempts = greatest(attempts - 1, 0),
         slices = slices + 1,
         step = p_step,
         cursor = coalesce(p_cursor, cursor),
         run_after = pg_catalog.now(),
         lease_until = null,
         lease_token = null,
         updated_at = pg_catalog.now()
   where id = p_job_id and lease_token = p_lease_token and state = 'running';
  return found;
end;
$$;

-- An error: back off least(600, 30 * 2^attempts) seconds, or fail at max_attempts.
create or replace function public.retry_job(p_job_id uuid, p_lease_token uuid, p_error_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set state = case when attempts >= max_attempts then 'failed' else 'queued' end,
         finished_at = case when attempts >= max_attempts then pg_catalog.now() else finished_at end,
         run_after = case when attempts >= max_attempts then run_after
           else pg_catalog.now()
                + pg_catalog.make_interval(secs => least(600, 30 * power(2, attempts))::int) end,
         last_error_code = p_error_code,
         lease_until = null,
         lease_token = null,
         updated_at = pg_catalog.now()
   where id = p_job_id and lease_token = p_lease_token and state = 'running';
  return found;
end;
$$;

-- A quota wait: requeue at p_until and refund the attempt. p_reason is recorded as last_error_code.
create or replace function public.park_job(p_job_id uuid, p_lease_token uuid, p_until timestamptz, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set state = 'queued',
         attempts = greatest(attempts - 1, 0),
         run_after = p_until,
         last_error_code = p_reason,
         lease_until = null,
         lease_token = null,
         updated_at = pg_catalog.now()
   where id = p_job_id and lease_token = p_lease_token and state = 'running';
  return found;
end;
$$;

create or replace function public.complete_job(p_job_id uuid, p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set state = 'done',
         finished_at = pg_catalog.now(),
         lease_until = null,
         lease_token = null,
         updated_at = pg_catalog.now()
   where id = p_job_id and lease_token = p_lease_token and state = 'running';
  return found;
end;
$$;

-- Jobs whose last attempt is spent are failed so they stop blocking; an exhausted ingest also fails its version.
create or replace function public.fail_exhausted_jobs()
returns int
language sql
security definer
set search_path = ''
as $$
  with failed as (
    update public.jobs
       set state = 'failed', updated_at = pg_catalog.now(), finished_at = pg_catalog.now(),
           last_error_code = coalesce(last_error_code, 'attempts_exhausted')
     where state in ('queued', 'running')
       and attempts >= max_attempts
       and (lease_until is null or lease_until < pg_catalog.now())
    returning kind, owner_id, version_id
  ),
  versions as (
    update public.document_versions v
       set status = 'failed', error_code = 'attempts_exhausted', progress = null
      from failed f
     where f.kind = 'ingest' and v.id = f.version_id and v.owner_id = f.owner_id
       and v.status in ('queued', 'processing')
    returning 1
  )
  select count(*)::int from failed;
$$;

-- ---------------------------------------------------------------------------
-- 8.5 Embeddings. p_items: [{ "id": "<chunk uuid>", "e": [384 numbers] }]
-- ---------------------------------------------------------------------------
create or replace function public.set_chunk_embeddings(p_owner_id uuid, p_version_id uuid, p_items jsonb)
returns int
language sql
security definer
set search_path = ''
as $$
  with upd as (
    update public.chunks c
       set embedding = (x.e)::text::extensions.halfvec(384)
      from pg_catalog.jsonb_to_recordset(p_items) as x(id uuid, e jsonb)
     where c.id = x.id and c.version_id = p_version_id and c.owner_id = p_owner_id
    returning 1)
  select count(*)::int from upd;
$$;

-- ---------------------------------------------------------------------------
-- 8.6 Search: the vector branch only scores chunks whose version has embedding_model = p_embedding_model.
-- A null p_embedding_model (or a null query_embedding) means keyword-only. Security invoker: RLS applies.
-- ---------------------------------------------------------------------------
drop function public.match_passages(extensions.halfvec, text, uuid[], int);

create or replace function public.match_passages(
  query_embedding extensions.halfvec(384),
  keyword_query text,
  doc_ids uuid[] default null,
  match_count int default 12,
  p_embedding_model text default null
)
returns table (
  chunk_id uuid,
  document_id uuid,
  version_id uuid,
  version_no int,
  document_title text,
  ordinal int,
  page_no int,
  page_end int,
  kind text,
  heading_path text[],
  content text,
  context text,
  layout jsonb,
  token_count int,
  table_confidence real,
  score double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with params as (
    select
      (select to_tsquery('simple', string_agg(quote_literal(t.lexeme), ' | '))
         from unnest(to_tsvector('english', coalesce(keyword_query, ''))) as t) as kq,
      (select to_tsquery('simple', string_agg(quote_literal(t.lexeme), ' | '))
         from unnest(to_tsvector('simple', coalesce(keyword_query, ''))) as t) as sq
  ),
  scope as (
    select c.id, c.embedding, c.fts, c.fts_simple, v.embedding_model
    from public.chunks c
    join public.documents d on d.id = c.document_id
    join public.document_versions v on v.id = c.version_id
    where c.owner_id = (select auth.uid())
      and d.owner_id = (select auth.uid())
      and d.status = 'active'
      and c.version_id = d.active_version_id
      and (doc_ids is null or cardinality(doc_ids) = 0 or c.document_id = any (doc_ids))
  ),
  semantic as (
    select s.id, row_number() over (order by s.embedding <=> query_embedding) as r
    from scope s
    where query_embedding is not null and s.embedding is not null
      and p_embedding_model is not null and s.embedding_model = p_embedding_model
    order by s.embedding <=> query_embedding
    limit 40
  ),
  keyword as (
    select s.id, row_number() over (order by ts_rank_cd(s.fts, p.kq) desc) as r
    from scope s cross join params p
    where p.kq is not null and s.fts @@ p.kq
    order by ts_rank_cd(s.fts, p.kq) desc
    limit 40
  ),
  exact as (
    select s.id, row_number() over (order by ts_rank_cd(s.fts_simple, p.sq) desc) as r
    from scope s cross join params p
    where p.sq is not null and s.fts_simple @@ p.sq
    order by ts_rank_cd(s.fts_simple, p.sq) desc
    limit 40
  ),
  fused as (
    select u.id, sum(1.0 / (50 + u.r)) as score
    from (
      select id, r from semantic
      union all select id, r from keyword
      union all select id, r from exact
    ) as u
    group by u.id
  )
  select c.id, c.document_id, c.version_id, v.version_no, d.title, c.ordinal, c.page_no, c.page_end,
         c.kind, c.heading_path, c.content, c.context, c.layout, c.token_count, c.table_confidence,
         f.score::double precision
  from fused f
  join public.chunks c on c.id = f.id
  join public.document_versions v on v.id = c.version_id
  join public.documents d on d.id = c.document_id
  order by f.score desc
  limit greatest(1, least(match_count, 50));
$$;

-- ---------------------------------------------------------------------------
-- 8.7 model_usage (still no owner and no content). It has no rows until the API first calls a model.
-- provider holds the ModelProvider value; upstream is the company that served an OpenRouter call.
-- ---------------------------------------------------------------------------
alter table public.model_usage
  add column slot text not null,
  add column model_requested text not null,
  add column upstream text,
  add column privacy text check (privacy in ('zdr', 'safety_retention', 'retained', 'may_train')),
  add column reasoning_tokens int,
  add column latency_ms int,
  add column outcome text not null check (outcome in ('ok', 'wait', 'too_large', 'budget_exhausted',
    'refused', 'quota_exhausted', 'config', 'unavailable', 'invalid_output', 'truncated',
    'schema_rejected', 'deadline', 'aborted')),
  add column http_status int,
  add column limit_source text,
  add column run_id uuid,
  add column job_id uuid,
  add column document_ids uuid[] not null default '{}',
  add constraint model_usage_role_chk check (role in ('planner', 'writer', 'judge', 'brief_writer', 'brief_judge'));
create index model_usage_documents_idx on public.model_usage using gin (document_ids);

-- ---------------------------------------------------------------------------
-- 8.8 provider_circuits (replaces provider_state)
-- ---------------------------------------------------------------------------
drop table public.provider_state;

create table public.provider_circuits (
  scope text primary key,                  -- 'key:openrouter', 'key:openrouter_free', 'model:groq:<model>'
  open_until timestamptz,                  -- null or in the past = closed
  reason text,                             -- Outcome
  consecutive_failures int not null default 0,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 8.9 Budget, quotas and kill switches
-- ---------------------------------------------------------------------------
create table public.budget_state (
  provider text primary key check (provider in ('openrouter', 'openrouter_free')),
  limit_usd numeric(12, 6),
  limit_remaining_usd numeric(12, 6),
  usage_usd numeric(12, 6),
  free_requests_limit int,
  free_requests_remaining int,
  refreshed_at timestamptz,
  refresh_lease_until timestamptz,
  updated_at timestamptz not null default now()
);

create table public.provider_quota (
  scope text not null,                     -- 'openrouter_free', 'groq:<model>', 'gemini:<model>', 'gemini429:<model>',
                                           -- 'workers-ai', 'pages', 'guest-pages', 'guest-paid-questions'
  day_key text not null,                   -- UTC date; Pacific date for Gemini
  requests int not null default 0,
  tokens bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (scope, day_key)
);

create or replace function public.reserve_quota(p_scope text, p_day_key text, p_requests int,
  p_tokens bigint, p_max_requests int, p_max_tokens bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ok boolean;
begin
  if p_requests is null or p_tokens is null or p_requests < 0 or p_tokens < 0 then
    raise exception 'negative reservation';
  end if;
  insert into public.provider_quota (scope, day_key) values (p_scope, p_day_key)
  on conflict (scope, day_key) do nothing;
  update public.provider_quota
     set requests = requests + p_requests, tokens = tokens + p_tokens, updated_at = pg_catalog.now()
   where scope = p_scope and day_key = p_day_key
     and (p_max_requests is null or requests + p_requests <= p_max_requests)
     and (p_max_tokens is null or tokens + p_tokens <= p_max_tokens)
  returning true into ok;
  return coalesce(ok, false);
end;
$$;

create table public.app_config (
  key text primary key check (key in ('asking_enabled', 'ingest_enabled', 'paid_enabled', 'free_enabled')),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.app_config (key, value) values
  ('asking_enabled', 'true'), ('ingest_enabled', 'true'), ('paid_enabled', 'true'), ('free_enabled', 'true')
on conflict (key) do nothing;

-- Service-only tables: RLS on, no policies, no grants to clients.
alter table public.provider_circuits enable row level security;
alter table public.budget_state enable row level security;
alter table public.provider_quota enable row level security;
alter table public.app_config enable row level security;
revoke all on public.provider_circuits, public.budget_state, public.provider_quota, public.app_config
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8.10 Daily usage
-- ---------------------------------------------------------------------------
alter table public.usage_daily
  add column pages_ingested int not null default 0,
  add column paid_questions int not null default 0,
  add column free_answers int not null default 0,
  add column briefs int not null default 0;

-- Adds p_amount to one metric of today's (UTC) row. Returns the new value, or null when p_limit would be passed.
create or replace function public.consume_usage(p_owner_id uuid, p_metric text, p_amount int, p_limit int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if p_metric not in ('questions', 'pages_ingested', 'paid_questions', 'free_answers', 'briefs') then
    raise exception 'unknown metric';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive';
  end if;
  insert into public.usage_daily (owner_id, day) values (p_owner_id, (pg_catalog.now() at time zone 'utc')::date)
  on conflict (owner_id, day) do nothing;
  execute pg_catalog.format(
    'update public.usage_daily set %1$I = %1$I + $1
      where owner_id = $2 and day = (pg_catalog.now() at time zone ''utc'')::date and %1$I + $1 <= $3
      returning %1$I', p_metric)
    into n using p_amount, p_owner_id, p_limit;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8.11 Heartbeat (clone_sample is cut)
-- ---------------------------------------------------------------------------
create or replace function public.touch_heartbeat()
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  insert into public.heartbeats (id, at) values (1, pg_catalog.now())
  on conflict (id) do update set at = excluded.at
  returning at;
$$;

-- ---------------------------------------------------------------------------
-- 8.12 Pump: post to the runner only when work exists that a runner could claim.
-- ---------------------------------------------------------------------------
create or replace function public.kick_job_runner()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  runner_url text;
  runner_secret text;
begin
  perform public.fail_exhausted_jobs();
  if not exists (
    select 1 from public.jobs q
     where ((q.state = 'queued' and q.run_after <= pg_catalog.now())
            or (q.state = 'running' and q.lease_until < pg_catalog.now()))
       and q.attempts < q.max_attempts
       and (q.kind like 'purge\_%'
            or not exists (select 1 from public.jobs r
                            where r.kind in ('ingest', 'brief') and r.state = 'running'
                              and r.lease_until >= pg_catalog.now()))
  ) then
    return;
  end if;
  select decrypted_secret into runner_url from vault.decrypted_secrets where name = 'job_runner_url';
  select decrypted_secret into runner_secret from vault.decrypted_secrets where name = 'job_runner_secret';
  if runner_url is null or runner_secret is null then
    return;
  end if;
  perform net.http_post(
    url := runner_url,
    body := pg_catalog.jsonb_build_object('source', 'cron'),
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json',
                                             'Authorization', 'Bearer ' || runner_secret),
    timeout_milliseconds := 5000);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants for every function created or replaced above
-- ---------------------------------------------------------------------------
revoke execute on function public.claim_job(text, int) from public, anon, authenticated;
revoke execute on function public.touch_lease(uuid, uuid, text, jsonb, int) from public, anon, authenticated;
revoke execute on function public.yield_job(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.retry_job(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.park_job(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.complete_job(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.fail_exhausted_jobs() from public, anon, authenticated;
revoke execute on function public.set_chunk_embeddings(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.reserve_quota(text, text, int, bigint, int, bigint) from public, anon, authenticated;
revoke execute on function public.consume_usage(uuid, text, int, int) from public, anon, authenticated;
revoke execute on function public.touch_heartbeat() from public, anon, authenticated;
revoke execute on function public.kick_job_runner() from public, anon, authenticated;
revoke execute on function public.match_passages(extensions.halfvec, text, uuid[], int, text) from public, anon;

grant execute on function public.claim_job(text, int) to service_role;
grant execute on function public.touch_lease(uuid, uuid, text, jsonb, int) to service_role;
grant execute on function public.yield_job(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.retry_job(uuid, uuid, text) to service_role;
grant execute on function public.park_job(uuid, uuid, timestamptz, text) to service_role;
grant execute on function public.complete_job(uuid, uuid) to service_role;
grant execute on function public.fail_exhausted_jobs() to service_role;
grant execute on function public.set_chunk_embeddings(uuid, uuid, jsonb) to service_role;
grant execute on function public.reserve_quota(text, text, int, bigint, int, bigint) to service_role;
grant execute on function public.consume_usage(uuid, text, int, int) to service_role;
grant execute on function public.touch_heartbeat() to service_role;
grant execute on function public.kick_job_runner() to service_role;
grant execute on function public.match_passages(extensions.halfvec, text, uuid[], int, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2.4 Storage bucket limit and pg_cron schedules
-- ---------------------------------------------------------------------------
update storage.buckets set file_size_limit = 50000000 where id = 'documents';

select cron.unschedule(jobid) from cron.job where jobname = 'sourcelens-kick-job-runner';
select cron.schedule('sourcelens-job-pump', '30 seconds', $$ select public.kick_job_runner(); $$);
select cron.schedule('sourcelens-clean-cron-history', '47 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '1 day'; $$);
