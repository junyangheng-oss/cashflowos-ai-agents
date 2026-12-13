-- Inventory tables. Run ONCE in Supabase -> SQL Editor when the owner approves go-live.
-- Safe to run more than once. Only the app's server (service role) can read these;
-- the public API cannot (RLS on, no policies).
--
-- Stock lives in BATCHES (item x branch x batch no x expiry). "HQ" is the HQ store.
-- Every change goes through inv_apply()/inv_transfer() so stock can never go below
-- zero and every movement is logged in inv_moves.

create table if not exists public.inv_suppliers (
  id         bigserial primary key,
  name       text not null unique,
  phone      text,
  email      text,
  notes      text,
  created_at timestamptz not null default now()
);

create table if not exists public.inv_items (
  id          bigserial primary key,
  name        text not null,
  category    text not null default 'consumable', -- consumable | medicine | equipment | product
  unit        text not null default 'pcs',        -- pcs, box, pack, bottle, tube, ...
  sku         text,
  barcodes    text[] not null default '{}',     -- every code printed on it (box, single unit, GTIN)
  min_qty     numeric(12,2) not null default 0,   -- low-stock level per branch (override in inv_levels)
  track_expiry boolean not null default false,
  cost        numeric(12,2),                      -- last buying price per unit
  price       numeric(12,2),                      -- selling price (products sold to patients)
  supplier_id bigint references public.inv_suppliers(id) on delete set null,
  active      boolean not null default true,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.inv_items add column if not exists barcodes text[] not null default '{}';
create index if not exists inv_items_barcodes on public.inv_items using gin (barcodes);

create table if not exists public.inv_levels (
  item_id bigint not null references public.inv_items(id) on delete cascade,
  branch  text not null,
  min_qty numeric(12,2) not null,
  primary key (item_id, branch)
);

create table if not exists public.inv_batches (
  id        bigserial primary key,
  item_id   bigint not null references public.inv_items(id) on delete cascade,
  branch    text not null,
  batch_no  text,
  expiry    date,
  qty       numeric(12,2) not null default 0 check (qty >= 0),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (item_id, branch, batch_no, expiry)
);
create index if not exists inv_batches_expiry on public.inv_batches (expiry) where qty > 0;

create table if not exists public.inv_moves (
  id         bigserial primary key,
  item_id    bigint not null references public.inv_items(id) on delete cascade,
  branch     text not null,
  batch_id   bigint references public.inv_batches(id) on delete set null,
  kind       text not null,          -- receive | use | sell | transfer_out | transfer_in | count | write_off | adjust
  qty        numeric(12,2) not null, -- + in, - out
  unit_cost  numeric(12,2),
  ref        text,                   -- e.g. PO-0007
  note       text,
  by_name    text,
  created_at timestamptz not null default now()
);
create index if not exists inv_moves_when on public.inv_moves (created_at desc);

create table if not exists public.inv_assets (
  id            bigserial primary key,
  name          text not null,
  branch        text not null default 'HQ',
  serial        text,
  purchased     date,
  cost          numeric(12,2),
  last_service  date,
  next_service  date,
  status        text not null default 'in use', -- in use | repair | retired
  notes         text,
  created_at    timestamptz not null default now()
);

create table if not exists public.inv_po (
  id           bigserial primary key,
  supplier_id  bigint references public.inv_suppliers(id) on delete set null,
  branch       text not null default 'HQ',      -- deliver to
  status       text not null default 'pending', -- pending | approved | ordered | received | cancelled
  lines        jsonb not null default '[]'::jsonb, -- [{item_id, qty, unit_cost, received}]
  total        numeric(12,2) not null default 0,
  notes        text,
  requested_by text,
  approved_by  text,
  approved_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- One stock movement. qty > 0 adds to the (batch_no, expiry) batch; qty < 0 takes from
-- the batches that expire first. Refuses to go below zero.
create or replace function public.inv_apply(
  p_item bigint, p_branch text, p_qty numeric, p_kind text,
  p_batch_no text default null, p_expiry date default null, p_unit_cost numeric default null,
  p_ref text default null, p_note text default null, p_by text default null
) returns numeric language plpgsql security definer set search_path = public as $$
declare
  b record;
  left_qty numeric := -p_qty;
  take numeric;
  bid bigint;
begin
  if p_qty = 0 then return 0; end if;
  if p_qty > 0 then
    insert into inv_batches (item_id, branch, batch_no, expiry, qty)
    values (p_item, p_branch, nullif(trim(p_batch_no), ''), p_expiry, p_qty)
    on conflict (item_id, branch, batch_no, expiry) do update set qty = inv_batches.qty + excluded.qty, updated_at = now()
    returning id into bid;
    insert into inv_moves (item_id, branch, batch_id, kind, qty, unit_cost, ref, note, by_name)
    values (p_item, p_branch, bid, p_kind, p_qty, p_unit_cost, p_ref, p_note, p_by);
    return p_qty;
  end if;
  for b in
    select id, qty from inv_batches
    where item_id = p_item and branch = p_branch and qty > 0
      and (p_batch_no is null or batch_no = p_batch_no)
    order by expiry nulls last, id
    for update
  loop
    exit when left_qty <= 0;
    take := least(b.qty, left_qty);
    update inv_batches set qty = qty - take, updated_at = now() where id = b.id;
    insert into inv_moves (item_id, branch, batch_id, kind, qty, unit_cost, ref, note, by_name)
    values (p_item, p_branch, b.id, p_kind, -take, p_unit_cost, p_ref, p_note, p_by);
    left_qty := left_qty - take;
  end loop;
  if left_qty > 0 then
    raise exception 'Not enough stock: short by %', left_qty;
  end if;
  return p_qty;
end $$;

-- Move stock between branches, keeping each batch's number and expiry.
create or replace function public.inv_transfer(
  p_item bigint, p_from text, p_to text, p_qty numeric, p_note text default null, p_by text default null
) returns numeric language plpgsql security definer set search_path = public as $$
declare
  b record;
  left_qty numeric := p_qty;
  take numeric;
  bid bigint;
begin
  if p_qty <= 0 or p_from = p_to then raise exception 'Pick a quantity and two different branches'; end if;
  for b in
    select id, qty, batch_no, expiry from inv_batches
    where item_id = p_item and branch = p_from and qty > 0
    order by expiry nulls last, id
    for update
  loop
    exit when left_qty <= 0;
    take := least(b.qty, left_qty);
    update inv_batches set qty = qty - take, updated_at = now() where id = b.id;
    insert into inv_moves (item_id, branch, batch_id, kind, qty, note, by_name, ref)
    values (p_item, p_from, b.id, 'transfer_out', -take, p_note, p_by, 'to ' || p_to);
    insert into inv_batches (item_id, branch, batch_no, expiry, qty)
    values (p_item, p_to, b.batch_no, b.expiry, take)
    on conflict (item_id, branch, batch_no, expiry) do update set qty = inv_batches.qty + excluded.qty, updated_at = now()
    returning id into bid;
    insert into inv_moves (item_id, branch, batch_id, kind, qty, note, by_name, ref)
    values (p_item, p_to, bid, 'transfer_in', take, p_note, p_by, 'from ' || p_from);
    left_qty := left_qty - take;
  end loop;
  if left_qty > 0 then
    raise exception 'Not enough stock at %: short by %', p_from, left_qty;
  end if;
  return p_qty;
end $$;

-- Lock everything down: only the app's server may touch inventory.
do $$
declare t text;
begin
  foreach t in array array['inv_suppliers','inv_items','inv_levels','inv_batches','inv_moves','inv_assets','inv_po'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
revoke all on function public.inv_apply(bigint, text, numeric, text, text, date, numeric, text, text, text) from public, anon, authenticated;
revoke all on function public.inv_transfer(bigint, text, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.inv_apply(bigint, text, numeric, text, text, date, numeric, text, text, text) to service_role;
grant execute on function public.inv_transfer(bigint, text, text, numeric, text, text) to service_role;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
