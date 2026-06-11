-- Enable pg_cron extension (run once as superuser / via Supabase dashboard)
create extension if not exists pg_cron;

-- ============================================================
-- Optional audit log — stores each run result for debugging
-- ============================================================
create table if not exists briefing_runs (
  id          bigserial primary key,
  ran_at      timestamptz not null default now(),
  success     boolean     not null,
  follow_up_count integer,
  error_message   text
);

-- ============================================================
-- pg_cron: trigger edge function every day at 9:00 AM IST
-- IST = UTC+5:30, so 9:00 AM IST = 03:30 UTC
-- ============================================================
select cron.schedule(
  'daily-sales-briefing',          -- job name (unique)
  '30 3 * * *',                    -- cron: 03:30 UTC = 09:00 IST
  $$
  select
    net.http_post(
      url     := 'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/daily-sales-briefing',
      headers := '{"Authorization": "Bearer <YOUR_SUPABASE_ANON_KEY>", "Content-Type": "application/json"}'::jsonb,
      body    := '{}'::jsonb
    )
  $$
);

-- To view scheduled jobs:
-- select * from cron.job;

-- To unschedule:
-- select cron.unschedule('daily-sales-briefing');
