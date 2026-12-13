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

-- Private bucket for clock-in selfies (only the server can read them).
insert into storage.buckets (id, name, public) values ('hr-selfies', 'hr-selfies', false)
on conflict (id) do nothing;

do $$
declare t text;
begin
  foreach t in array array['hr_staff','hr_leave','hr_payroll','hr_documents','hr_sites','hr_roster','hr_attendance'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
