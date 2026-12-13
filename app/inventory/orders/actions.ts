'use server'

import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { BRANCH_CODES, branchName, effectiveLevel, type Viewer } from '@/lib/access'
import { setSetting } from '@/lib/brief'
import {
  DEFAULT_MARKUP, doNo, invNo, orderNo, round2, unitPrice,
  type Companies, type DoLine, type InvLine, type OrderLine,
} from '@/lib/inv-orders-types'

// HQ supply chain. Every write is re-checked here.
//   Branch staff (Inventory view+)  -> send a purchase order to HQ, cancel it while HQ hasn't
//                                      started, confirm a delivery arrived
//   HQ (Inventory edit + HQ/all branches) -> delivery orders, dispatch, invoices, payments,
//                                      outside clinics, company details
type Res = { ok: boolean; message: string; id?: number }
const NOT_LIVE = 'HQ ordering is not switched on yet. Saving starts after you approve go-live.'
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const n = (v: unknown) => {
  const x = Number(String(v ?? '').replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : NaN
}
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null
const now = () => new Date().toISOString()
const myToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
const plusDays = (d: string, k: number) => new Date(Date.parse(d) + k * 86400_000).toISOString().slice(0, 10)

const done = (message: string, id?: number): Res => {
  revalidatePath('/inventory', 'layout')
  return { ok: true, message, id }
}
const fail = (e: { message: string } | null | undefined, fallback = 'Could not save.'): Res =>
  ({ ok: false, message: (e?.message || fallback).replace(/^.*?Not enough/, 'Not enough') })

const isHq = async (v: Viewer) => v.allBranches || v.branch === 'HQ'

async function ready() {
  const { error } = await supabase.from('inv_orders').select('id').limit(1)
  return !error
}

async function guard(need: 'branch' | 'hq', branch?: string | null) {
  const viewer = await getViewer()
  if (!viewer) return { err: 'Your session has ended. Please log in again.' } as const
  const level = effectiveLevel(viewer, 'inventory')
  if (level === 'hidden') return { err: "Your role can't use Inventory." } as const
  if (need === 'hq' && (level !== 'edit' || !(await isHq(viewer)))) return { err: 'Only HQ inventory staff can do this.' } as const
  if (!(await ready())) return { err: NOT_LIVE } as const
  if (branch != null) {
    if (!BRANCH_CODES.includes(branch) || branch === 'HQ') return { err: 'Pick your branch.' } as const
    if (!canSeeBranch(viewer, branch)) return { err: "That's not your branch." } as const
  }
  return { viewer } as const
}

function cleanLines(lines: { item_id: number | string; qty: number | string }[]): OrderLine[] {
  const byItem = new Map<number, number>()
  for (const l of lines) {
    const id = Number(l.item_id), q = n(l.qty)
    if (id > 0 && q > 0) byItem.set(id, round2((byItem.get(id) ?? 0) + q))
  }
  return Array.from(byItem, ([item_id, qty]) => ({ item_id, qty, delivered: 0 }))
}

// ---------------- Purchase orders to HQ ----------------

export async function submitOrder(f: { branch: string; notes?: string; lines: { item_id: string; qty: string }[] }): Promise<Res> {
  const g = await guard('branch', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const lines = cleanLines(f.lines)
  if (!lines.length) return { ok: false, message: 'Add at least one item with a quantity.' }
  const { data, error } = await supabase.from('inv_orders').insert({
    buyer_type: 'branch', branch: f.branch, lines, notes: text(f.notes, 500), requested_by: g.viewer.name,
  }).select('id').single()
  return error ? fail(error) : done(`✓ ${orderNo({ id: data.id, buyer_type: 'branch' })} sent to HQ`, data.id)
}

// HQ keys in an order from an outside clinic.
export async function createCustomerOrder(f: { customer_id: string; notes?: string; lines: { item_id: string; qty: string }[] }): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const cid = Number(f.customer_id)
  const { data: cu } = await supabase.from('inv_customers').select('id, active').eq('id', cid).maybeSingle()
  if (!cu?.active) return { ok: false, message: 'Pick the clinic.' }
  const lines = cleanLines(f.lines)
  if (!lines.length) return { ok: false, message: 'Add at least one item with a quantity.' }
  const { data, error } = await supabase.from('inv_orders').insert({
    buyer_type: 'customer', customer_id: cid, lines, notes: text(f.notes, 500), requested_by: g.viewer.name,
    status: 'accepted', accepted_by: g.viewer.name, accepted_at: now(),
  }).select('id').single()
  return error ? fail(error) : done(`✓ ${orderNo({ id: data.id, buyer_type: 'customer' })} created`, data.id)
}

export async function cancelOrder(id: number, reason?: string): Promise<Res> {
  const { data: o } = await supabase.from('inv_orders').select('*').eq('id', id).maybeSingle()
  if (!o) return { ok: false, message: 'That order no longer exists.' }
  const viewer = await getViewer()
  const hq = viewer ? await isHq(viewer) : false
  // A branch may cancel its own order until HQ starts on it; HQ may cancel what isn't sent yet.
  const g = hq ? await guard('hq') : await guard('branch', o.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!hq && o.status !== 'submitted') return { ok: false, message: 'HQ has already started on this order — ask HQ to cancel it.' }
  const { count } = await supabase.from('inv_dos').select('id', { count: 'exact', head: true }).eq('order_id', id).neq('status', 'cancelled')
  if (count) {
    // Something was already sent: close the rest instead of cancelling the whole order.
    const lines = (o.lines as OrderLine[]).map(l => ({ ...l, qty: l.delivered ?? 0 }))
    const { error } = await supabase.from('inv_orders').update({ lines, status: 'delivered', hq_note: text(reason, 300) ?? 'Rest of the order closed', updated_at: now() }).eq('id', id)
    return error ? fail(error) : done(`✓ Rest of ${orderNo(o)} closed — nothing more will be sent`)
  }
  if (o.status === 'cancelled' || o.status === 'delivered') return { ok: false, message: 'This order is already closed.' }
  const { error } = await supabase.from('inv_orders').update({ status: 'cancelled', hq_note: text(reason, 300), updated_at: now() }).eq('id', id)
  return error ? fail(error) : done(`✓ ${orderNo(o)} cancelled`)
}

// ---------------- Delivery orders ----------------

// HQ packs (part of) an order: creates a DO in "Packing". Stock moves only on dispatch.
export async function createDo(orderId: number, f: { notes?: string; lines: { item_id: number; qty: string }[] }): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const { data: o } = await supabase.from('inv_orders').select('*').eq('id', orderId).maybeSingle()
  if (!o || ['cancelled', 'delivered'].includes(o.status)) return { ok: false, message: 'This order is closed.' }
  const lines = o.lines as OrderLine[]
  const doLines: DoLine[] = []
  for (const r of f.lines) {
    const q = n(r.qty)
    if (!(q > 0)) continue
    const l = lines.find(x => x.item_id === Number(r.item_id))
    if (!l) continue
    const left = round2(l.qty - (l.delivered ?? 0))
    if (q > left) return { ok: false, message: `Only ${left} still to send for one of the items.` }
    l.delivered = round2((l.delivered ?? 0) + q)
    doLines.push({ item_id: l.item_id, qty: q })
  }
  if (!doLines.length) return { ok: false, message: 'Type how many to send.' }
  const { data, error } = await supabase.from('inv_dos').insert({
    order_id: orderId, buyer_type: o.buyer_type, branch: o.branch, customer_id: o.customer_id, lines: doLines,
    notes: text(f.notes, 500), created_by: g.viewer.name,
  }).select('id').single()
  if (error) return fail(error)
  const full = lines.every(l => (l.delivered ?? 0) >= l.qty)
  await supabase.from('inv_orders').update({
    lines, status: full ? 'delivered' : 'part_delivered', accepted_by: o.accepted_by ?? g.viewer.name, accepted_at: o.accepted_at ?? now(), updated_at: now(),
  }).eq('id', orderId)
  return done(`✓ ${doNo(data.id)} created — tap Dispatch when it leaves HQ`, data.id)
}

export async function cancelDo(id: number): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const { data: d } = await supabase.from('inv_dos').select('*').eq('id', id).maybeSingle()
  if (!d || d.status !== 'draft') return { ok: false, message: 'Only a DO still packing can be cancelled.' }
  const { data: o } = await supabase.from('inv_orders').select('*').eq('id', d.order_id).maybeSingle()
  if (o) {
    const lines = (o.lines as OrderLine[]).map(l => {
      const back = (d.lines as DoLine[]).filter(x => x.item_id === l.item_id).reduce((s, x) => s + x.qty, 0)
      return { ...l, delivered: Math.max(0, round2((l.delivered ?? 0) - back)) }
    })
    const anySent = lines.some(l => (l.delivered ?? 0) > 0)
    await supabase.from('inv_orders').update({ lines, status: anySent ? 'part_delivered' : 'accepted', updated_at: now() }).eq('id', o.id)
  }
  const { error } = await supabase.from('inv_dos').update({ status: 'cancelled', updated_at: now() }).eq('id', id)
  return error ? fail(error) : done(`✓ ${doNo(id)} cancelled — the items are back on the order`)
}

// Stock leaves the HQ store (oldest expiry first). All lines or nothing.
export async function dispatchDo(id: number): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.rpc('inv_do_dispatch', { p_do: id, p_by: g.viewer.name })
  return error ? fail(error) : done(`✓ ${doNo(id)} dispatched — stock taken out of HQ`)
}

// The branch confirms the delivery arrived; the same batches land in its stock.
export async function receiveDo(id: number): Promise<Res> {
  const { data: d } = await supabase.from('inv_dos').select('branch, status').eq('id', id).maybeSingle()
  if (!d) return { ok: false, message: 'That delivery order no longer exists.' }
  const g = await guard('branch', d.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.rpc('inv_do_receive', { p_do: id, p_by: g.viewer.name })
  return error ? fail(error) : done(`✓ ${doNo(id)} received — added to ${branchName(d.branch)} stock`)
}

// ---------------- Invoices ----------------

async function buyerName(b: { buyer_type: string; branch: string | null; customer_id: number | null }) {
  if (b.buyer_type === 'branch') return branchName(b.branch)
  const { data } = await supabase.from('inv_customers').select('name').eq('id', b.customer_id ?? -1).maybeSingle()
  return data?.name ?? 'Outside clinic'
}

const recKeys = (id: number) => [`inv-invoice|${id}|in`, `inv-invoice|${id}|out`]

// Book the invoice in Collection (HQ) and, for a branch, Expenditure (that branch), tagged
// inter-company so group totals don't count it twice.
async function postToCash(inv: { id: number; buyer_type: string; branch: string | null; total: number; due_date: string | null }, buyer: string) {
  const internal = inv.buyer_type === 'branch'
  const no = invNo(inv.id)
  const rows: Record<string, unknown>[] = [{
    source_key: recKeys(inv.id)[0], category: 'cash_in', title: `${no} · ${buyer}`, status: 'unpaid', amount: inv.total,
    due_date: inv.due_date, branch: 'HQ',
    meta: { category: internal ? 'Supplies to branch · inter-company' : 'Supplies sold', ref: no, intercompany: internal, source: 'inventory' },
  }]
  if (internal) rows.push({
    source_key: recKeys(inv.id)[1], category: 'cash_out', title: `HQ supplies ${no}`, status: 'unpaid', amount: inv.total,
    due_date: inv.due_date, branch: inv.branch,
    meta: { category: 'HQ supplies · inter-company', ref: no, billed_to: branchName(inv.branch), intercompany: true, source: 'inventory' },
  })
  // records.source_key has a partial unique index, so clear any old copy and insert (no upsert).
  await supabase.from('records').delete().in('source_key', recKeys(inv.id))
  return supabase.from('records').insert(rows)
}

async function setCashStatus(id: number, status: string, paidDate?: string) {
  const { data } = await supabase.from('records').select('id, meta').in('source_key', recKeys(id))
  for (const r of data ?? []) {
    await supabase.from('records').update({ status, meta: { ...(r.meta ?? {}), paid_date: paidDate ?? null } }).eq('id', r.id)
  }
}

export async function createInvoice(doId: number, f: { due_date?: string; notes?: string; prices: { item_id: number; unit_price: string }[] }): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const { data: d } = await supabase.from('inv_dos').select('*').eq('id', doId).maybeSingle()
  if (!d || !['dispatched', 'received'].includes(d.status)) return { ok: false, message: 'Dispatch the delivery order first.' }
  const { data: exists } = await supabase.from('inv_invoices').select('id').eq('do_id', doId).neq('status', 'void').maybeSingle()
  if (exists) return { ok: false, message: `${invNo(exists.id)} already bills this delivery.` }
  let markup = 0
  if (d.buyer_type === 'customer') {
    const { data: cu } = await supabase.from('inv_customers').select('markup_pct').eq('id', d.customer_id).maybeSingle()
    markup = Number(cu?.markup_pct ?? DEFAULT_MARKUP)
  }
  const dl = d.lines as DoLine[]
  const { data: items } = await supabase.from('inv_items').select('id, name, unit, cost').in('id', dl.map(l => l.item_id))
  const lines: InvLine[] = []
  for (const l of dl) {
    const it = items?.find(i => i.id === l.item_id)
    const cost = Number(it?.cost ?? 0)
    const typed = f.prices.find(p => p.item_id === l.item_id)?.unit_price
    const price = typed != null && String(typed).trim() !== '' ? n(typed) : unitPrice(cost, d.buyer_type, markup)
    if (!(price > 0)) return { ok: false, message: `Set a price for ${it?.name ?? 'an item'} (it has no cost yet).` }
    lines.push({ item_id: l.item_id, name: it?.name ?? `Item ${l.item_id}`, unit: it?.unit ?? 'pcs', qty: l.qty, unit_cost: cost, unit_price: price })
  }
  const total = round2(lines.reduce((s, l) => s + l.qty * l.unit_price, 0))
  const due = isDate(f.due_date) ? f.due_date! : plusDays(myToday(), 30)
  const { data, error } = await supabase.from('inv_invoices').insert({
    do_id: doId, buyer_type: d.buyer_type, branch: d.branch, customer_id: d.customer_id, lines, markup_pct: markup, total,
    due_date: due, notes: text(f.notes, 500), issued_by: g.viewer.name,
  }).select('id').single()
  if (error) return fail(error)
  const { error: e2 } = await postToCash({ id: data.id, buyer_type: d.buyer_type, branch: d.branch, total, due_date: due }, await buyerName(d))
  if (e2) return { ok: true, message: `✓ ${invNo(data.id)} issued, but it couldn't be added to Collection/Expenditure: ${e2.message}`, id: data.id }
  return done(`✓ ${invNo(data.id)} issued — RM ${total.toFixed(2)}`, data.id)
}

export async function markInvoicePaid(id: number, date: string): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const paid = isDate(date) ? date : myToday()
  const { data, error } = await supabase.from('inv_invoices').update({ status: 'paid', paid_at: paid, paid_by: g.viewer.name, updated_at: now() })
    .eq('id', id).eq('status', 'unpaid').select('id')
  if (error) return fail(error)
  if (!data?.length) return { ok: false, message: 'Only an unpaid invoice can be marked paid.' }
  await setCashStatus(id, 'paid', paid)
  return done(`✓ ${invNo(id)} marked paid`)
}

export async function voidInvoice(id: number, reason: string): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  if (!text(reason)) return { ok: false, message: 'Say why it is void.' }
  const { data, error } = await supabase.from('inv_invoices').update({ status: 'void', notes: `VOID: ${text(reason, 300)}`, updated_at: now() })
    .eq('id', id).eq('status', 'unpaid').select('id')
  if (error) return fail(error)
  if (!data?.length) return { ok: false, message: 'Only an unpaid invoice can be voided.' }
  await supabase.from('records').delete().in('source_key', recKeys(id))
  return done(`✓ ${invNo(id)} voided and taken out of Collection/Expenditure — you can issue a new one for that delivery`)
}

// ---------------- Outside clinics + company details ----------------

export async function saveCustomer(f: { id?: number; name: string; reg_no?: string; phone?: string; email?: string; address?: string; markup_pct?: string; active?: boolean; notes?: string }): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const name = text(f.name, 160)
  if (!name) return { ok: false, message: 'Type the clinic name.' }
  const m = String(f.markup_pct ?? '').trim() === '' ? DEFAULT_MARKUP : n(f.markup_pct)
  if (!(m >= 0 && m <= 500)) return { ok: false, message: 'Markup must be between 0 and 500%.' }
  const row = { name, reg_no: text(f.reg_no, 60), phone: text(f.phone, 40), email: text(f.email, 120), address: text(f.address, 400), markup_pct: m, active: f.active ?? true, notes: text(f.notes, 500) }
  const { error } = f.id ? await supabase.from('inv_customers').update(row).eq('id', f.id) : await supabase.from('inv_customers').insert(row)
  return error ? fail(error.message.includes('duplicate') ? { message: 'A clinic with that name already exists.' } : error) : done(f.id ? '✓ Clinic saved' : '✓ Clinic added')
}

export async function saveCompanies(c: Companies): Promise<Res> {
  const g = await guard('hq')
  if ('err' in g) return { ok: false, message: g.err! }
  const clean: Companies = {}
  for (const code of BRANCH_CODES) {
    const x = c[code] ?? {}
    const v = { name: text(x.name, 160), reg_no: text(x.reg_no, 60), address: text(x.address, 400), phone: text(x.phone, 40), email: text(x.email, 120), bank: text(x.bank, 200) }
    if (Object.values(v).some(Boolean)) clean[code] = Object.fromEntries(Object.entries(v).filter(([, s]) => s)) as Companies[string]
  }
  await setSetting('inv_companies', JSON.stringify(clean))
  return done('✓ Company details saved')
}
