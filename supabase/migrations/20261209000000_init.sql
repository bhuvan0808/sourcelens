-- SourceLens schema. Every user row carries owner_id; clients may only SELECT their own rows (RLS).
-- All writes go through the Express API with the secret key, via repository functions that filter by owner_id.

create extension if not exists vector with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user; guests are anonymous users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  is_guest boolean not null default false,
  allow_free_fallback boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create or replace function public.handle_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, is_guest)
  values (new.id, coalesce(new.is_anonymous, false))
  on conflict (id) do update set is_guest = coalesce(new.is_anonymous, false);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_auth_user();

create trigger on_auth_user_anonymity_changed
  after update of is_anonymous on auth.users
  for each row execute function public.handle_auth_user();

-- ---------------------------------------------------------------------------
-- Documents and versions
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  status text not null default 'active' check (status in ('active', 'deleting')),
  active_version_id uuid,
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index documents_owner_idx on public.documents (owner_id, created_at desc);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  owner_id uuid not null,
  version_no int not null check (version_no > 0),
  file_name text not null,
  object_path text not null,
  byte_size bigint not null check (byte_size > 0),
  sha256 text,
  status text not null default 'uploading'
    check (status in ('uploading', 'queued', 'processing', 'ready', 'failed', 'superseded', 'purged')),
  page_count int,
  coverage jsonb,
  progress jsonb,
  embedding_model text,
  parser_version text,
  error_code text,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  superseded_at timestamptz,
  unique (id, document_id, owner_id),
  unique (document_id, version_no),
  foreign key (document_id, owner_id) references public.documents (id, owner_id) on delete cascade
);
create index document_versions_owner_idx on public.document_versions (owner_id, document_id);

alter table public.documents
  add constraint documents_active_version_fk
  foreign key (active_version_id) references public.document_versions (id)
  on delete set null deferrable initially deferred;

create table public.pages (
  version_id uuid not null,
  document_id uuid not null,
  owner_id uuid not null,
  page_no int not null check (page_no > 0),
  width real not null,
  height real not null,
  rotation int not null default 0,
  kind text not null check (kind in ('text', 'table', 'mixed', 'scanned', 'empty')),
  char_count int not null default 0,
  table_confidence real,
  primary key (version_id, page_no),
  foreign key (version_id, document_id, owner_id)
    references public.document_versions (id, document_id, owner_id) on delete cascade
);
create index pages_owner_idx on public.pages (owner_id, version_id);

-- Passages. `content` is the only citable text; `context` (title > heading > page) is shown to models, never cited.
-- `layout` holds one entry per line of content: {s, e, p, x, y, w, h} (char offsets, page, percentage box).
create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null,
  document_id uuid not null,
  owner_id uuid not null,
  ordinal int not null,
  page_no int not null,
  page_end int not null,
  kind text not null check (kind in ('prose', 'table_rows')),
  heading_path text[] not null default '{}',
  content text not null,
  context text not null,
  layout jsonb not null default '[]',
  token_count int not null,
  table_confidence real,
  embedding extensions.halfvec(384),
  fts tsvector generated always as (to_tsvector('english', context || ' ' || content)) stored,
  fts_simple tsvector generated always as (to_tsvector('simple', content)) stored,
  unique (version_id, ordinal),
  foreign key (version_id, document_id, owner_id)
    references public.document_versions (id, document_id, owner_id) on delete cascade
);
create index chunks_owner_version_idx on public.chunks (owner_id, version_id);
create index chunks_document_idx on public.chunks (document_id);
create index chunks_fts_idx on public.chunks using gin (fts);
create index chunks_fts_simple_idx on public.chunks using gin (fts_simple);

create table public.document_briefs (
  version_id uuid primary key,
  document_id uuid not null,
  owner_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed', 'skipped')),
  content jsonb,
  provider text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (version_id, document_id, owner_id)
    references public.document_versions (id, document_id, owner_id) on delete cascade
);
create index document_briefs_owner_idx on public.document_briefs (owner_id);

-- ---------------------------------------------------------------------------
-- Jobs (durable pipeline: ingest, brief, purges). No client access.
-- ---------------------------------------------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ingest', 'brief', 'purge_version', 'purge_document', 'purge_account')),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed', 'cancelled')),
  owner_id uuid,
  document_id uuid,
  version_id uuid,
  step text,
  cursor jsonb not null default '{}',
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  lease_until timestamptz,
  lease_token uuid,
  last_error_code text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_runnable_idx on public.jobs (run_after) where state in ('queued', 'running');
create index jobs_document_idx on public.jobs (document_id) where document_id is not null;

-- ---------------------------------------------------------------------------
-- Conversations and saved answers
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  document_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index conversations_owner_idx on public.conversations (owner_id, updated_at desc);

-- One row per question and its result. `run_record` holds timings, counts, model ids, tokens and cost: never content.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  owner_id uuid not null,
  question text not null,
  status text not null check (status in ('answered', 'abstained', 'failed')),
  answer jsonb,
  abstention jsonb,
  run_record jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (conversation_id, owner_id) references public.conversations (id, owner_id) on delete cascade
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_owner_idx on public.messages (owner_id);

-- Which document, version and passage each saved answer cited: drives the deletion cascade and "based on v1" labels.
create table public.message_sources (
  id bigint generated always as identity primary key,
  message_id uuid not null references public.messages (id) on delete cascade,
  owner_id uuid not null,
  document_id uuid not null,
  version_id uuid not null,
  chunk_id uuid
);
create index message_sources_message_idx on public.message_sources (message_id);
create index message_sources_document_idx on public.message_sources (owner_id, document_id);
create index message_sources_version_idx on public.message_sources (version_id);

-- ---------------------------------------------------------------------------
-- Deletion receipts: counts and times only, never titles or content
-- ---------------------------------------------------------------------------
create table public.deletion_receipts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('document', 'account')),
  status text not null default 'pending' check (status in ('pending', 'complete')),
  counts jsonb,
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);
create index deletion_receipts_owner_idx on public.deletion_receipts (owner_id, requested_at desc);

-- ---------------------------------------------------------------------------
-- Quotas, budget, rate limits, provider circuit breaker, heartbeat (no client access)
-- ---------------------------------------------------------------------------
create table public.usage_daily (
  owner_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  questions int not null default 0,
  primary key (owner_id, day)
);

-- One row per model call: tokens and reported cost. No owner, no content.
create table public.model_usage (
  id bigint generated always as identity primary key,
  day date not null default ((now() at time zone 'utc')::date),
  provider text not null,
  model text not null,
  role text not null,
  input_tokens int,
  output_tokens int,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);
create index model_usage_day_idx on public.model_usage (day, provider);

create table public.provider_state (
  provider text primary key,
  disabled_until timestamptz,
  reason text,
  updated_at timestamptz not null default now()
);

create table public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (bucket, window_start)
);

create table public.heartbeats (
  id int primary key default 1 check (id = 1),
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row-level security: select-only policies for the owner; no client writes anywhere
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.pages enable row level security;
alter table public.chunks enable row level security;
alter table public.document_briefs enable row level security;
alter table public.jobs enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.message_sources enable row level security;
alter table public.deletion_receipts enable row level security;
alter table public.usage_daily enable row level security;
alter table public.model_usage enable row level security;
alter table public.provider_state enable row level security;
alter table public.rate_limits enable row level security;
alter table public.heartbeats enable row level security;

create policy profiles_owner_select on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy documents_owner_select on public.documents
  for select to authenticated using (owner_id = (select auth.uid()) and status = 'active');
create policy document_versions_owner_select on public.document_versions
  for select to authenticated using (owner_id = (select auth.uid()));
create policy pages_owner_select on public.pages
  for select to authenticated using (owner_id = (select auth.uid()));
create policy chunks_owner_select on public.chunks
  for select to authenticated using (owner_id = (select auth.uid()));
create policy document_briefs_owner_select on public.document_briefs
  for select to authenticated using (owner_id = (select auth.uid()));
create policy conversations_owner_select on public.conversations
  for select to authenticated using (owner_id = (select auth.uid()));
create policy messages_owner_select on public.messages
  for select to authenticated using (owner_id = (select auth.uid()));
create policy message_sources_owner_select on public.message_sources
  for select to authenticated using (owner_id = (select auth.uid()));
create policy deletion_receipts_owner_select on public.deletion_receipts
  for select to authenticated using (owner_id = (select auth.uid()));
create policy usage_daily_owner_select on public.usage_daily
  for select to authenticated using (owner_id = (select auth.uid()));
-- jobs, model_usage, provider_state, rate_limits, heartbeats: RLS on, no policies, no grants.

revoke all on public.jobs, public.model_usage, public.provider_state, public.rate_limits, public.heartbeats
  from anon, authenticated;
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hybrid search: runs as the caller (security invoker), so RLS applies inside. No user-id argument.
-- Exact vector scan over the caller's active versions + OR-style stemmed keywords + unstemmed exact terms,
-- fused with reciprocal rank fusion (k = 50).
-- ---------------------------------------------------------------------------
create or replace function public.match_passages(
  query_embedding extensions.halfvec(384),
  keyword_query text,
  doc_ids uuid[] default null,
  match_count int default 12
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
    select c.id, c.embedding, c.fts, c.fts_simple
    from public.chunks c
    join public.documents d on d.id = c.document_id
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

revoke execute on function public.match_passages(extensions.halfvec, text, uuid[], int) from public, anon;
grant execute on function public.match_passages(extensions.halfvec, text, uuid[], int) to authenticated;

-- Layer 3 lifecycle recheck, as the caller: which cited passages still belong to an active document's active version.
create or replace function public.recheck_sources(p_chunk_ids uuid[])
returns table (chunk_id uuid, ok boolean)
language sql
stable
security invoker
set search_path = public
as $$
  select c.id, (d.status = 'active' and c.version_id = d.active_version_id)
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.id = any (p_chunk_ids)
    and c.owner_id = (select auth.uid());
$$;

revoke execute on function public.recheck_sources(uuid[]) from public, anon;
grant execute on function public.recheck_sources(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Privileged functions (service role only)
-- ---------------------------------------------------------------------------

-- Claim one runnable job with a lease. Expired leases are reclaimed. Single statement, safe through any pooler.
create or replace function public.claim_job(p_kinds text[] default null, p_lease_seconds int default 290)
returns setof public.jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.jobs j
     set state = 'running',
         lease_until = now() + make_interval(secs => p_lease_seconds),
         lease_token = gen_random_uuid(),
         attempts = j.attempts + 1,
         updated_at = now()
   where j.id = (
     select q.id
       from public.jobs q
      where ((q.state = 'queued' and q.run_after <= now())
             or (q.state = 'running' and q.lease_until < now()))
        and (p_kinds is null or q.kind = any (p_kinds))
        and q.attempts < q.max_attempts
      order by q.run_after
      for update skip locked
      limit 1
   )
  returning j.*;
end;
$$;

-- Jobs whose lease expired after their last attempt are marked failed so they stop blocking.
create or replace function public.fail_exhausted_jobs()
returns int
language sql
security definer
set search_path = public
as $$
  with failed as (
    update public.jobs
       set state = 'failed', updated_at = now(), finished_at = now(),
           last_error_code = coalesce(last_error_code, 'attempts_exhausted')
     where state in ('queued', 'running')
       and attempts >= max_attempts
       and (lease_until is null or lease_until < now())
    returning 1
  )
  select count(*)::int from failed;
$$;

-- Publish a version in one transaction: confirm the document is not being deleted and that no newer version exists,
-- swap the pointer, supersede the previous version and enqueue its purge.
create or replace function public.publish_version(p_version_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.document_versions%rowtype;
  d public.documents%rowtype;
  newer int;
  prev uuid;
begin
  select * into v from public.document_versions where id = p_version_id for update;
  if not found then
    return 'missing';
  end if;
  select * into d from public.documents where id = v.document_id for update;
  if d.status <> 'active' then
    update public.document_versions set status = 'failed', error_code = 'document_deleted', progress = null
     where id = p_version_id;
    return 'document_deleting';
  end if;
  select count(*) into newer
    from public.document_versions
   where document_id = v.document_id and version_no > v.version_no and status not in ('failed', 'purged');
  if newer > 0 then
    update public.document_versions set status = 'superseded', superseded_at = now(), progress = null
     where id = p_version_id;
    insert into public.jobs (kind, owner_id, document_id, version_id, idempotency_key)
    values ('purge_version', v.owner_id, v.document_id, v.id, 'purge_version:' || v.id)
    on conflict (idempotency_key) do nothing;
    return 'superseded_by_newer';
  end if;
  prev := d.active_version_id;
  update public.document_versions set status = 'ready', published_at = now(), progress = null
   where id = p_version_id;
  update public.documents set active_version_id = p_version_id, updated_at = now() where id = d.id;
  if prev is not null and prev <> p_version_id then
    update public.document_versions set status = 'superseded', superseded_at = now() where id = prev;
    insert into public.jobs (kind, owner_id, document_id, version_id, idempotency_key)
    values ('purge_version', v.owner_id, v.document_id, prev, 'purge_version:' || prev)
    on conflict (idempotency_key) do nothing;
  end if;
  return 'published';
end;
$$;

-- Start deleting a document in one transaction: hide it, clear the pointer, cancel its jobs,
-- create a pending receipt and enqueue the purge. Idempotent: a second call returns the same receipt.
create or replace function public.start_document_deletion(p_document_id uuid, p_owner_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.documents%rowtype;
  rid uuid;
begin
  select * into d from public.documents where id = p_document_id and owner_id = p_owner_id for update;
  if not found then
    return null;
  end if;
  if d.status = 'deleting' then
    select (cursor ->> 'receiptId')::uuid into rid
      from public.jobs where idempotency_key = 'purge_document:' || d.id;
    return rid;
  end if;
  update public.documents set status = 'deleting', active_version_id = null, updated_at = now() where id = d.id;
  update public.jobs set state = 'cancelled', updated_at = now(), finished_at = now()
   where document_id = d.id and kind in ('ingest', 'brief') and state in ('queued', 'running');
  insert into public.deletion_receipts (owner_id, kind) values (p_owner_id, 'document') returning id into rid;
  insert into public.jobs (kind, owner_id, document_id, cursor, idempotency_key)
  values ('purge_document', p_owner_id, d.id, jsonb_build_object('receiptId', rid), 'purge_document:' || d.id);
  return rid;
end;
$$;

-- Start deleting an account: every document is hidden and its jobs cancelled; one purge job does the rest.
create or replace function public.start_account_deletion(p_owner_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  rid uuid;
begin
  select (cursor ->> 'receiptId')::uuid into rid
    from public.jobs where idempotency_key = 'purge_account:' || p_owner_id and state in ('queued', 'running');
  if rid is not null then
    return rid;
  end if;
  update public.documents set status = 'deleting', active_version_id = null, updated_at = now()
   where owner_id = p_owner_id;
  update public.jobs set state = 'cancelled', updated_at = now(), finished_at = now()
   where owner_id = p_owner_id and kind in ('ingest', 'brief', 'purge_version', 'purge_document')
     and state in ('queued', 'running');
  insert into public.deletion_receipts (owner_id, kind) values (p_owner_id, 'account') returning id into rid;
  insert into public.jobs (kind, owner_id, cursor, idempotency_key)
  values ('purge_account', p_owner_id, jsonb_build_object('receiptId', rid), 'purge_account:' || p_owner_id)
  on conflict (idempotency_key) do update
    set state = 'queued', cursor = excluded.cursor, attempts = 0, run_after = now(), updated_at = now();
  return rid;
end;
$$;

-- Count one question against the caller's daily quota. Returns the new count, or null when the limit is reached.
create or replace function public.consume_question(p_owner_id uuid, p_limit int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  insert into public.usage_daily (owner_id, day, questions)
  values (p_owner_id, (now() at time zone 'utc')::date, 1)
  on conflict (owner_id, day) do update
    set questions = public.usage_daily.questions + 1
    where public.usage_daily.questions < p_limit
  returning questions into n;
  return n;
end;
$$;

-- Fixed-window rate limiter shared by every serverless instance.
create or replace function public.consume_rate_limit(p_bucket text, p_limit int, p_window_seconds int)
returns table (allowed boolean, remaining int, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  c int;
begin
  insert into public.rate_limits (bucket, window_start, count) values (p_bucket, ws, 1)
  on conflict (bucket, window_start) do update set count = public.rate_limits.count + 1
  returning count into c;
  return query select c <= p_limit, greatest(p_limit - c, 0), ws + make_interval(secs => p_window_seconds);
end;
$$;

-- Total reported model spend for a provider on the current UTC day.
create or replace function public.daily_spend(p_provider text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(cost_usd), 0) from public.model_usage
   where day = (now() at time zone 'utc')::date and provider = p_provider;
$$;

-- Project-wide storage and database use, for the 80% upload guard.
create or replace function public.project_usage()
returns table (storage_bytes bigint, database_bytes bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    (select coalesce(sum(byte_size), 0)::bigint from public.document_versions where status <> 'purged'),
    pg_database_size(current_database())::bigint;
$$;

-- Kick the job runner over HTTP when runnable jobs exist. URL and secret live in Supabase Vault
-- (names: job_runner_url, job_runner_secret) and are set per environment by scripts/configure-supabase.ts.
create or replace function public.kick_job_runner()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  runner_url text;
  runner_secret text;
begin
  perform public.fail_exhausted_jobs();
  if not exists (
    select 1 from public.jobs
     where (state = 'queued' and run_after <= now()) or (state = 'running' and lease_until < now())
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
    body := jsonb_build_object('source', 'cron'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || runner_secret),
    timeout_milliseconds := 2000
  );
end;
$$;

revoke execute on function public.claim_job(text[], int) from public, anon, authenticated;
revoke execute on function public.fail_exhausted_jobs() from public, anon, authenticated;
revoke execute on function public.publish_version(uuid) from public, anon, authenticated;
revoke execute on function public.start_document_deletion(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.start_account_deletion(uuid) from public, anon, authenticated;
revoke execute on function public.consume_question(uuid, int) from public, anon, authenticated;
revoke execute on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
revoke execute on function public.daily_spend(text) from public, anon, authenticated;
revoke execute on function public.project_usage() from public, anon, authenticated;
revoke execute on function public.kick_job_runner() from public, anon, authenticated;
revoke execute on function public.handle_auth_user() from public, anon, authenticated;

grant execute on function public.claim_job(text[], int) to service_role;
grant execute on function public.fail_exhausted_jobs() to service_role;
grant execute on function public.publish_version(uuid) to service_role;
grant execute on function public.start_document_deletion(uuid, uuid) to service_role;
grant execute on function public.start_account_deletion(uuid) to service_role;
grant execute on function public.consume_question(uuid, int) to service_role;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;
grant execute on function public.daily_spend(text) to service_role;
grant execute on function public.project_usage() to service_role;
grant execute on function public.kick_job_runner() to service_role;

-- ---------------------------------------------------------------------------
-- Private storage bucket: no client policies. Uploads use signed upload URLs issued by the API.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Scheduled jobs (pg_cron)
-- ---------------------------------------------------------------------------
-- Every minute: kick the job runner if work is waiting (stuck-job sweeper and purges nobody is watching).
select cron.schedule('sourcelens-kick-job-runner', '* * * * *', $$ select public.kick_job_runner(); $$);

-- Daily: expire guest workspaces 7 days after last use, and clear old rate-limit windows.
select cron.schedule(
  'sourcelens-expire-guests',
  '17 3 * * *',
  $$
  insert into public.jobs (kind, owner_id, cursor, idempotency_key)
  select 'purge_account', p.id, '{}'::jsonb, 'purge_account:' || p.id
    from public.profiles p
   where p.is_guest and p.last_seen_at < now() - interval '7 days'
  on conflict (idempotency_key) do nothing;
  $$
);
select cron.schedule(
  'sourcelens-clean-rate-limits',
  '41 3 * * *',
  $$ delete from public.rate_limits where window_start < now() - interval '2 days'; $$
);
