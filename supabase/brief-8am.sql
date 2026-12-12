-- The 8am Malaysia morning brief, fired from Supabase (cloud, runs with your laptop off).
-- Safe to run more than once. Paste into Supabase -> SQL Editor -> Run.
--
-- How it stays safe without anyone pasting a secret:
--   the database makes its own random token (app_settings.cron_token). Only the app's
--   server (service role) and this scheduled job can read it; the public API cannot.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;   -- no policies = no public access
revoke all on public.app_settings from anon, authenticated;
grant select, insert, update on public.app_settings to service_role;

insert into public.app_settings (key, value)
values ('cron_token', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- Re-create the job cleanly.
select cron.unschedule(jobid) from cron.job where jobname = 'smileage-8am-brief';

-- 00:00 UTC = 08:00 Malaysia, every day.
select cron.schedule(
  'smileage-8am-brief',
  '0 0 * * *',
  $job$
  select net.http_get(
    url := 'https://cashflowos-ai-agents-rho.vercel.app/api/cron-daily',
    headers := jsonb_build_object(
      'authorization', 'Bearer ' || (select value from public.app_settings where key = 'cron_token')
    ),
    timeout_milliseconds := 290000
  );
  $job$
);

select jobid, jobname, schedule, active from cron.job where jobname = 'smileage-8am-brief';
