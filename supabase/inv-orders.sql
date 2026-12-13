-- HQ supply chain: branches order from HQ, HQ orders from suppliers (inv_po).
--   inv_orders    a branch's purchase order to HQ (or an outside clinic's order, keyed in by HQ)
--   inv_dos       HQ delivery orders. Dispatch takes stock out of the HQ store (oldest expiry
--                 first); the branch confirms receipt and the same batches land at the branch.
--   inv_invoices  HQ invoices. Branches pay cost; outside clinics pay cost + markup (default 5%).
--   inv_customers outside clinics HQ sells to.
-- Safe to run more than once.

create table if not exists public.inv_customers (
  id         bigserial primary key,
  name       text not null unique,
  reg_no     text,
  phone      text,
  email      text,
  address    text,
  markup_pct numeric(6,2) not null default 5,
  active     boolean not null default true,
  notes      text,
  created_at timestamptz not null default now()
);

create table if not exists public.inv_orders (
  id           bigserial primary key,
  buyer_type   text not null default 'branch',     -- branch | customer
  branch       text,                                -- buying branch (buyer_type = branch)
  customer_id  bigint references public.inv_customers(id) on delete restrict,
  status       text not null default 'submitted', -- submitted | accepted | part_delivered | delivered | cancelled
  lines        jsonb not null default '[]'::jsonb,  -- [{item_id, qty, approved?, delivered?}]
  notes        text,
  hq_note      text,
  requested_by text,
  accepted_by  text,
  accepted_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists inv_orders_status on public.inv_orders (status, created_at desc);

create table if not exists public.inv_dos (
  id            bigserial primary key,
  order_id      bigint not null references public.inv_orders(id) on delete restrict,
  buyer_type    text not null,
  branch        text,
  customer_id   bigint references public.inv_customers(id) on delete restrict,
  status        text not null default 'draft',      -- draft | dispatched | received | cancelled
  lines         jsonb not null default '[]'::jsonb, -- [{item_id, qty, batches:[{batch_no, expiry, qty}]}]
  notes         text,
  created_by    text,
  dispatched_by text,
  dispatched_at timestamptz,
  received_by   text,
  received_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists inv_dos_order on public.inv_dos (order_id);

create table if not exists public.inv_invoices (
  id          bigserial primary key,
  do_id       bigint not null references public.inv_dos(id) on delete restrict,
  buyer_type  text not null,
  branch      text,
  customer_id bigint references public.inv_customers(id) on delete restrict,
  lines       jsonb not null default '[]'::jsonb,  -- [{item_id, name, unit, qty, unit_cost, unit_price}]
  markup_pct  numeric(6,2) not null default 0,
  total       numeric(12,2) not null default 0,
  status      text not null default 'unpaid',       -- unpaid | paid | void
  due_date    date,
  notes       text,
  issued_by   text,
  paid_at     date,
  paid_by     text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists inv_invoices_status on public.inv_invoices (status, created_at desc);
-- One live invoice per delivery order; a voided one can be re-issued.
alter table public.inv_invoices drop constraint if exists inv_invoices_do_id_key;
create unique index if not exists inv_invoices_one_live on public.inv_invoices (do_id) where status <> 'void';

-- Dispatch a delivery order in ONE transaction: take every line from the HQ store
-- (oldest expiry first), remember which batches went, mark it dispatched. If any
-- line is short, nothing moves.
create or replace function public.inv_do_dispatch(p_do bigint, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d record; l jsonb; b record; out_lines jsonb := '[]'::jsonb; took jsonb;
  left_qty numeric; take numeric; kind text; who text;
begin
  select * into d from inv_dos where id = p_do for update;
  if not found then raise exception 'That delivery order no longer exists'; end if;
  if d.status <> 'draft' then raise exception 'This delivery order was already dispatched'; end if;
  kind := case when d.buyer_type = 'branch' then 'transfer_out' else 'sell' end;
  who := 'DO-' || lpad(d.id::text, 4, '0');
  for l in select * from jsonb_array_elements(d.lines) loop
    left_qty := (l->>'qty')::numeric;
    took := '[]'::jsonb;
    for b in
      select id, qty, batch_no, expiry from inv_batches
      where item_id = (l->>'item_id')::bigint and branch = 'HQ' and qty > 0
      order by expiry nulls last, id for update
    loop
      exit when left_qty <= 0;
      take := least(b.qty, left_qty);
      update inv_batches set qty = qty - take, updated_at = now() where id = b.id;
      insert into inv_moves (item_id, branch, batch_id, kind, qty, ref, note, by_name)
      values ((l->>'item_id')::bigint, 'HQ', b.id, kind, -take, who,
              case when d.buyer_type = 'branch' then 'to ' || d.branch else 'sold to outside clinic' end, p_by);
      took := took || jsonb_build_object('batch_no', b.batch_no, 'expiry', b.expiry, 'qty', take);
      left_qty := left_qty - take;
    end loop;
    if left_qty > 0 then
      raise exception 'Not enough stock at HQ for item %: short by %', (select name from inv_items where id = (l->>'item_id')::bigint), left_qty;
    end if;
    out_lines := out_lines || (l || jsonb_build_object('batches', took));
  end loop;
  update inv_dos set lines = out_lines, status = 'dispatched', dispatched_by = p_by, dispatched_at = now(), updated_at = now() where id = p_do;
  return out_lines;
end $$;

-- The branch confirms a dispatched DO arrived: the same batches (number + expiry) are added at the branch.
create or replace function public.inv_do_receive(p_do bigint, p_by text)
returns void language plpgsql security definer set search_path = public as $$
declare d record; l jsonb; bt jsonb; bid bigint; who text;
begin
  select * into d from inv_dos where id = p_do for update;
  if not found then raise exception 'That delivery order no longer exists'; end if;
  if d.status <> 'dispatched' or d.buyer_type <> 'branch' then raise exception 'Only a dispatched delivery to a branch can be received'; end if;
  who := 'DO-' || lpad(d.id::text, 4, '0');
  for l in select * from jsonb_array_elements(d.lines) loop
    for bt in select * from jsonb_array_elements(coalesce(l->'batches', '[]'::jsonb)) loop
      insert into inv_batches (item_id, branch, batch_no, expiry, qty)
      values ((l->>'item_id')::bigint, d.branch, bt->>'batch_no', (bt->>'expiry')::date, (bt->>'qty')::numeric)
      on conflict (item_id, branch, batch_no, expiry) do update set qty = inv_batches.qty + excluded.qty, updated_at = now()
      returning id into bid;
      insert into inv_moves (item_id, branch, batch_id, kind, qty, ref, note, by_name)
      values ((l->>'item_id')::bigint, d.branch, bid, 'transfer_in', (bt->>'qty')::numeric, who, 'from HQ', p_by);
    end loop;
  end loop;
  update inv_dos set status = 'received', received_by = p_by, received_at = now(), updated_at = now() where id = p_do;
end $$;

-- Lock everything down: only the app's server may touch these.
do $$
declare t text;
begin
  foreach t in array array['inv_customers','inv_orders','inv_dos','inv_invoices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
revoke all on function public.inv_do_dispatch(bigint, text) from public, anon, authenticated;
revoke all on function public.inv_do_receive(bigint, text) from public, anon, authenticated;
grant execute on function public.inv_do_dispatch(bigint, text) to service_role;
grant execute on function public.inv_do_receive(bigint, text) to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Company details printed on POs / DOs / invoices (edit them in the app).
insert into public.app_settings (key, value) values ('inv_companies', '{}') on conflict (key) do nothing;

notify pgrst, 'reload schema';
