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

-- ---- Payroll (modelled on Worksy: pay items, fixed + one-off transactions, monthly run) ----
-- Each person's pay settings (pay type, rates, tax category, children, zakat, YTD take-on …).
alter table public.hr_staff add column if not exists pay jsonb not null default '{}'::jsonb;

-- Pay item catalogue and how each counts for EPF / SOCSO / EIS / PCB.
create table if not exists public.hr_pay_items (
  code   text primary key,
  name   text not null,
  kind   text not null,                        -- earning | deduction
  epf    boolean not null default true,
  socso  boolean not null default true,
  eis    boolean not null default true,
  pcb    text not null default 'normal',        -- normal | additional | none
  sort   int not null default 100
);
insert into public.hr_pay_items (code, name, kind, epf, socso, eis, pcb, sort) values
  ('SALARY', 'Salary', 'earning', true, true, true, 'normal', 10),
  ('DAILY', 'Daily wages', 'earning', true, true, true, 'normal', 11),
  ('HOURLY', 'Hourly wages', 'earning', true, true, true, 'normal', 12),
  ('CLEANING', 'Cleaning Allowance', 'earning', true, true, true, 'none', 20),
  ('TIER', 'Tier Allowance', 'earning', true, true, true, 'normal', 21),
  ('FULL_ATT', 'Full Attendance Allowance', 'earning', true, true, true, 'none', 22),
  ('PUNCTUAL', 'Punctuality Allowance', 'earning', true, true, true, 'none', 23),
  ('OT15', 'Workday Overtime 1.5', 'earning', false, false, false, 'additional', 30),
  ('OT20', 'Rest Day Overtime 2.0', 'earning', false, false, false, 'additional', 31),
  ('PH_WORK', 'Public Holiday Work 2.0', 'earning', false, false, false, 'additional', 32),
  ('OT30', 'Public Holiday Overtime 3.0', 'earning', false, false, false, 'additional', 33),
  ('COMMISSION', 'Commission', 'earning', true, true, true, 'additional', 40),
  ('BONUS', 'Bonus', 'earning', true, false, false, 'additional', 41),
  ('CLAIM', 'Claim reimbursement', 'earning', false, false, false, 'none', 50),
  ('OTHER_ALLOW', 'Other Allowance', 'earning', true, true, true, 'normal', 60),
  ('UNPAID', 'Unpaid leave / absence', 'deduction', true, true, true, 'normal', 80),
  ('ADVANCE', 'Salary advance', 'deduction', false, false, false, 'none', 81),
  ('OTHER_DED', 'Other deduction', 'deduction', false, false, false, 'none', 82)
on conflict (code) do nothing;

-- Fixed (recurring) items per person, e.g. Cleaning Allowance RM450 from 2026-08 onwards.
create table if not exists public.hr_fixed_items (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  code        text not null references public.hr_pay_items(code) on update cascade,
  amount      numeric(12,2) not null,
  start_month text not null,                   -- YYYY-MM
  end_month   text,                            -- YYYY-MM, null = no end
  created_at  timestamptz not null default now()
);

-- One-off items for a single month (claims, bonus, advance, adjustments).
create table if not exists public.hr_adhoc_items (
  id          bigserial primary key,
  staff_id    bigint not null references public.hr_staff(id) on delete cascade,
  month       text not null,
  code        text not null references public.hr_pay_items(code) on update cascade,
  amount      numeric(12,2) not null,
  note        text,
  created_at  timestamptz not null default now()
);

-- Payslip detail on the monthly payroll row.
alter table public.hr_payroll
  add column if not exists lines     jsonb not null default '[]'::jsonb,
  add column if not exists gross     numeric(12,2) not null default 0,
  add column if not exists deductions numeric(12,2) not null default 0,
  add column if not exists epf_ee    numeric(12,2) not null default 0,
  add column if not exists socso_ee  numeric(12,2) not null default 0,
  add column if not exists eis_ee    numeric(12,2) not null default 0,
  add column if not exists skbbk_ee  numeric(12,2) not null default 0,
  add column if not exists pcb       numeric(12,2) not null default 0,
  add column if not exists zakat     numeric(12,2) not null default 0,
  add column if not exists net       numeric(12,2) not null default 0,
  add column if not exists status    text not null default 'draft',   -- draft | confirmed
  add column if not exists pay_date  date,
  add column if not exists calc      jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

-- Private bucket for clock-in selfies (only the server can read them).
insert into storage.buckets (id, name, public) values ('hr-selfies', 'hr-selfies', false)
on conflict (id) do nothing;

do $$
declare t text;
begin
  foreach t in array array['hr_staff','hr_leave','hr_payroll','hr_documents','hr_sites','hr_roster','hr_attendance','hr_requests','hr_holidays','hr_pay_items','hr_fixed_items','hr_adhoc_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
