-- HR panel tables. Run ONCE in Supabase -> SQL Editor when the owner approves go-live.
-- Safe to run more than once. Only the app's server (service role) can read these;
-- the public API cannot (RLS on, no policies).

create table if not exists public.hr_staff (
  id              bigserial primary key,
  source_key      text unique,                 -- set for rows imported from the staff form sheet
  name            text not null,
  branch          text not null default 'HQ',  -- HQ | CHERAS | ECO | SUTERA | PENANG | KL
  employment_type text,
  phone           text,
  email           text,
  position        text,                        -- typed in the app
  start_date      date,                        -- typed in the app; drives leave entitlement
  basic_salary    numeric(12,2),               -- typed in the app
  allowance       numeric(12,2),
  status          text not null default 'active', -- active | resigned
  details         jsonb not null default '{}'::jsonb, -- every column from the form sheet
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.hr_leave (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  leave_type  text not null,                   -- annual | medical | emergency | unpaid
  start_date  date not null,
  end_date    date not null,
  days        numeric(5,1) not null,
  reason      text,
  status      text not null default 'pending', -- pending | approved | rejected
  decided_by  text,
  created_at  timestamptz not null default now()
);

create table if not exists public.hr_payroll (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  month       text not null,                   -- YYYY-MM
  basic       numeric(12,2) not null default 0,
  allowance   numeric(12,2) not null default 0,
  commission  numeric(12,2) not null default 0,
  epf_er      numeric(12,2) not null default 0, -- employer EPF
  socso_er    numeric(12,2) not null default 0, -- employer SOCSO
  eis_er      numeric(12,2) not null default 0, -- employer EIS
  created_at  timestamptz not null default now(),
  unique (staff_id, month)
);

create table if not exists public.hr_documents (
  id           bigserial primary key,
  staff_id     bigint not null references public.hr_staff(id) on delete cascade,
  doc_type     text not null,                  -- APC | Contract | Work permit | Other
  ref_no       text,
  expiry_date  date,
  notes        text,
  created_at   timestamptz not null default now()
);

-- ---- Clock in / out ----
-- Which app login belongs to which staff member (so they can clock themselves in).
alter table public.hr_staff add column if not exists account_id uuid unique references public.staff(id) on delete set null;

-- Each clinic's location + Wi-Fi, set once by a manager standing in the clinic.
create table if not exists public.hr_sites (
  branch     text primary key,
  lat        double precision,
  lng        double precision,
  radius_m   int not null default 150,
  wifi_ips   text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- Weekly roster: one row per person per day they work.
create table if not exists public.hr_roster (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  work_date   date not null,
  start_time  text not null,                   -- HH:MM (Malaysia time)
  end_time    text not null,
  unique (staff_id, work_date)
);

-- Clock-ins. check = how the clock-in was verified: gps | wifi | selfie.
create table if not exists public.hr_attendance (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  work_date   date not null,                   -- Malaysia date of the clock-in
  clock_in    timestamptz not null,
  clock_out   timestamptz,
  in_check    text not null,
  out_check   text,
  in_lat      double precision,
  in_lng      double precision,
  in_distance_m int,
  in_ip       text,
  in_photo    text,                            -- storage path in bucket hr-selfies
  out_photo   text,
  created_at  timestamptz not null default now()
);
create index if not exists hr_attendance_day on public.hr_attendance (work_date);

-- Attendance requests: short hours, incomplete entry (forgot to clock), absent,
-- change shift, off day. Approved ones fix the roster / attendance automatically.
create table if not exists public.hr_requests (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  req_type    text not null,                   -- short_hours | incomplete | absent | change_shift | off_day
  work_date   date not null,
  end_date    date,                            -- absent / off day over several days
  start_time  text,                            -- HH:MM
  end_time    text,
  reason      text,
  status      text not null default 'pending', -- pending | approved | rejected
  requested_by uuid,
  decided_by  text,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists hr_requests_status on public.hr_requests (status, work_date);

-- Gazetted public holidays (per state). Admins can add/delete in HR → Holidays.
create table if not exists public.hr_holidays (
  id          bigserial primary key,
  date        date not null,
  name        text not null,
  states      text[] not null,                 -- SGR | KUL | JHR | PNG
  provisional boolean not null default false,
  unique (date, name)
);
insert into public.hr_holidays (date, name, states, provisional) values
  ('2026-01-01', 'New Year''s Day', '{SGR,KUL,PNG}', false),
  ('2026-02-01', 'Thaipusam', '{SGR,KUL,JHR,PNG}', false),
  ('2026-02-01', 'Federal Territory Day', '{KUL}', false),
  ('2026-02-02', 'Thaipusam (replacement)', '{SGR,KUL,JHR,PNG}', false),
  ('2026-02-17', 'Chinese New Year', '{SGR,KUL,JHR,PNG}', false),
  ('2026-02-18', 'Chinese New Year (2nd day)', '{SGR,KUL,JHR,PNG}', false),
  ('2026-02-19', 'Awal Ramadan', '{JHR}', true),
  ('2026-03-07', 'Nuzul Al-Quran', '{SGR,KUL,PNG}', true),
  ('2026-03-21', 'Hari Raya Aidilfitri', '{SGR,KUL,JHR,PNG}', true),
  ('2026-03-22', 'Hari Raya Aidilfitri (2nd day)', '{SGR,KUL,JHR,PNG}', true),
  ('2026-03-23', 'Hari Raya Aidilfitri (replacement)', '{SGR,KUL,PNG}', true),
  ('2026-03-23', 'Sultan of Johor''s Birthday', '{JHR}', false),
  ('2026-03-24', 'Hari Raya Aidilfitri (replacement)', '{JHR}', true),
  ('2026-05-01', 'Labour Day', '{SGR,KUL,JHR,PNG}', false),
  ('2026-05-27', 'Hari Raya Haji', '{SGR,KUL,JHR,PNG}', true),
  ('2026-05-31', 'Wesak Day', '{SGR,KUL,JHR,PNG}', false),
  ('2026-06-01', 'Agong''s Birthday', '{SGR,KUL,JHR,PNG}', false),
  ('2026-06-02', 'Wesak Day (replacement)', '{SGR,KUL,JHR,PNG}', false),
  ('2026-06-17', 'Awal Muharram', '{SGR,KUL,JHR,PNG}', true),
  ('2026-07-07', 'George Town World Heritage City Day', '{PNG}', false),
  ('2026-07-11', 'Penang Governor''s Birthday', '{PNG}', false),
  ('2026-07-21', 'Hari Hol Almarhum Sultan Iskandar', '{JHR}', false),
  ('2026-08-25', 'Prophet Muhammad''s Birthday', '{SGR,KUL,JHR,PNG}', true),
  ('2026-08-31', 'Merdeka Day', '{SGR,KUL,JHR,PNG}', false),
  ('2026-09-16', 'Malaysia Day', '{SGR,KUL,JHR,PNG}', false),
  ('2026-11-08', 'Deepavali', '{SGR,KUL,JHR,PNG}', false),
  ('2026-11-09', 'Deepavali (replacement)', '{SGR,KUL,JHR,PNG}', false),
  ('2026-12-11', 'Sultan of Selangor''s Birthday', '{SGR}', false),
  ('2026-12-25', 'Christmas Day', '{SGR,KUL,JHR,PNG}', false),
  ('2027-01-01', 'New Year''s Day', '{SGR,KUL,PNG}', false),
  ('2027-01-22', 'Thaipusam', '{SGR,KUL,JHR,PNG}', false),
  ('2027-02-01', 'Federal Territory Day', '{KUL}', false),
  ('2027-02-06', 'Chinese New Year', '{SGR,KUL,JHR,PNG}', false),
  ('2027-02-07', 'Chinese New Year (2nd day)', '{SGR,KUL,JHR,PNG}', false),
  ('2027-02-08', 'Chinese New Year (replacement)', '{SGR,KUL,JHR,PNG}', false),
  ('2027-02-08', 'Awal Ramadan', '{JHR}', true),
  ('2027-02-24', 'Nuzul Al-Quran', '{SGR,KUL,PNG}', true),
  ('2027-03-10', 'Hari Raya Aidilfitri', '{SGR,KUL,JHR,PNG}', true),
  ('2027-03-11', 'Hari Raya Aidilfitri (2nd day)', '{SGR,KUL,JHR,PNG}', true),
  ('2027-03-23', 'Sultan of Johor''s Birthday', '{JHR}', false),
  ('2027-05-01', 'Labour Day', '{SGR,KUL,JHR,PNG}', false),
  ('2027-05-17', 'Hari Raya Haji', '{SGR,KUL,JHR,PNG}', true),
  ('2027-05-20', 'Wesak Day', '{SGR,KUL,JHR,PNG}', false),
  ('2027-06-06', 'Awal Muharram', '{SGR,KUL,JHR,PNG}', true),
  ('2027-06-07', 'Agong''s Birthday', '{SGR,KUL,JHR,PNG}', false),
  ('2027-06-08', 'Awal Muharram (replacement)', '{SGR,KUL,JHR,PNG}', true),
  ('2027-07-07', 'George Town World Heritage City Day', '{PNG}', false),
  ('2027-07-10', 'Penang Governor''s Birthday', '{PNG}', false),
  ('2027-07-11', 'Hari Hol Almarhum Sultan Iskandar', '{JHR}', false),
  ('2027-08-15', 'Prophet Muhammad''s Birthday', '{SGR,KUL,JHR,PNG}', true),
  ('2027-08-16', 'Prophet Muhammad''s Birthday (replacement)', '{SGR,KUL,JHR,PNG}', true),
  ('2027-08-31', 'Merdeka Day', '{SGR,KUL,JHR,PNG}', false),
  ('2027-09-16', 'Malaysia Day', '{SGR,KUL,JHR,PNG}', false),
  ('2027-10-28', 'Deepavali', '{SGR,KUL,JHR,PNG}', false),
  ('2027-12-11', 'Sultan of Selangor''s Birthday', '{SGR}', false),
  ('2027-12-25', 'Christmas Day', '{SGR,KUL,JHR,PNG}', false)
on conflict (date, name) do nothing;

-- Private bucket for clock-in selfies (only the server can read them).
insert into storage.buckets (id, name, public) values ('hr-selfies', 'hr-selfies', false)
on conflict (id) do nothing;

do $$
declare t text;
begin
  foreach t in array array['hr_staff','hr_leave','hr_payroll','hr_documents','hr_sites','hr_roster','hr_attendance','hr_requests','hr_holidays'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
