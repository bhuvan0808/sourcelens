-- Guest expiry must not be lost (invariant 14, never-cut list). The init cron inserted the
-- purge_account job with `on conflict do nothing`, so a guest whose purge once ended failed or
-- cancelled was never queued again. This replaces the schedule (same name, same time) so such a job
-- is re-queued. purgeAccount itself revokes access and resumes from its cursor; a job that is still
-- queued or running is left alone.
select cron.unschedule('sourcelens-expire-guests');
select cron.schedule(
  'sourcelens-expire-guests',
  '17 3 * * *',
  $$
  insert into public.jobs (kind, owner_id, cursor, idempotency_key)
  select 'purge_account', p.id, '{}'::jsonb, 'purge_account:' || p.id
    from public.profiles p
   where p.is_guest and p.last_seen_at < now() - interval '7 days'
  on conflict (idempotency_key) do update
     set state = 'queued',
         attempts = 0,
         slices = 0,
         run_after = now(),
         lease_until = null,
         lease_token = null,
         last_error_code = null,
         finished_at = null,
         updated_at = now()
   where public.jobs.state in ('failed', 'cancelled');
  $$
);
