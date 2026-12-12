-- ============================================================
-- SMILEAGE DENTAL — staff accounts, roles and branches.
-- Paste this WHOLE block into the Supabase SQL Editor and click Run once.
-- Safe to re-run: create-if-not-exists, add-column-if-not-exists, and the
-- seeded roles use ON CONFLICT DO NOTHING (your later edits are kept).
-- Run supabase/schema.sql FIRST (it creates the records table).
-- ============================================================

-- 1) Every record belongs to a branch. Existing rows + anything the Telegram
--    bot files land in 'HQ' (visible to Super Admin + Managers).
alter table records add column if not exists branch text not null default 'HQ';
create index if not exists records_branch_idx on records (branch);

-- 2) Roles. perms = which tabs a role can open:
--    { "<tab>": "hidden" | "view" | "edit" }   (missing tab = hidden)
--    all_branches = sees every branch (else only the person's own branch)
--    can_approve  = may press Approve/Reject on the Approvals tab
--    is_admin     = may open the Admin tab (manage users + roles)
create table if not exists roles (
  key          text primary key,
  label        text not null,
  sort         int  not null default 100,
  all_branches boolean not null default false,
  can_approve  boolean not null default false,
  is_admin     boolean not null default false,
  perms        jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

-- 3) Staff profiles. id = the Supabase Auth user id (login is email + password,
--    handled by Supabase Auth). New sign-ups start INACTIVE with no role until
--    an admin approves them in the Admin tab.
create table if not exists staff (
  id              uuid primary key references auth.users (id) on delete cascade,
  email           text not null unique,
  name            text not null,
  branch          text not null default 'HQ',
  staff_code      text,
  position        text,
  role_key        text references roles (key) on update cascade,
  active          boolean not null default false,
  session_version int not null default 1,     -- bump to sign someone out everywhere
  created_at      timestamptz not null default now(),
  last_login_at   timestamptz
);
create index if not exists staff_role_idx on staff (role_key);

-- Server-only tables: RLS on (no public policies) + explicit grants for the
-- service_role key the app uses. Newer Supabase projects need the grants.
alter table roles enable row level security;
alter table staff enable row level security;
grant all on table roles, staff to service_role;

-- 4) The four starting roles (edit any of them later in the Admin tab).
insert into roles (key, label, sort, all_branches, can_approve, is_admin, perms) values
  ('super_admin', 'Super Admin', 10, true, true, true,
    '{"dashboard":"edit","cash_in":"edit","cash_out":"edit","leads":"edit","customers":"edit","content":"edit","tasks":"edit","approvals":"edit","employees":"edit","vault":"edit"}'),
  ('manager', 'Manager', 20, true, true, false,
    '{"dashboard":"edit","cash_in":"edit","cash_out":"edit","leads":"edit","customers":"edit","content":"edit","tasks":"edit","approvals":"edit","employees":"edit","vault":"edit"}'),
  ('branch_pic', 'Branch PIC', 30, false, false, false,
    '{"dashboard":"view","cash_in":"edit","cash_out":"edit","leads":"edit","customers":"edit","content":"edit","tasks":"edit","vault":"view"}'),
  ('employee', 'Employee', 40, false, false, false,
    '{"content":"edit","tasks":"edit","customers":"view"}')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
