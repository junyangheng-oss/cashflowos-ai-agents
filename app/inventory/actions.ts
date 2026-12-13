'use server'

import { newStoreBarcode } from '@/lib/gs1'
import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { BRANCH_CODES, effectiveLevel, type Viewer } from '@/lib/access'
import { allRows, invTablesReady } from '@/lib/inventory'
import { DEFAULT_CATEGORY, INV_CATEGORIES, UNITS, poNo, type PoLine } from '@/lib/inv-types'

// Every inventory write is re-checked here.
//   View only  -> record usage / sales, stock count, request a purchase order
//   View+Edit  -> also receive, transfer, write off, items, suppliers, equipment
//   Approver   -> approve or cancel purchase orders (roles with "can approve", admins)
type Res = { ok: boolean; message: string }
const NOT_LIVE = 'This is the preview. Saving starts after you approve go-live.'
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const n = (v: unknown) => {
  const x = Number(String(v ?? '').replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : NaN
}
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null

async function guard(need: 'view' | 'edit' | 'approve', branch?: string | string[]) {
  const viewer = await getViewer()
  if (!viewer) return { err: 'Your session has ended. Please log in again.' } as const
  const level = effectiveLevel(viewer, 'inventory')
  if (level === 'hidden') return { err: "Your role can't use Inventory." } as const
  if (need === 'edit' && level !== 'edit') return { err: "Your role can record usage and counts, but not change stock levels or items." } as const
  if (need === 'approve' && !(viewer.isAdmin || viewer.canApprove)) return { err: "Your role can't approve purchase orders." } as const
  if (!(await invTablesReady())) return { err: NOT_LIVE } as const
  for (const b of branch == null ? [] : Array.isArray(branch) ? branch : [branch]) {
    if (!BRANCH_CODES.includes(b)) return { err: 'Pick a branch.' } as const
    if (!canSeeBranch(viewer, b)) return { err: "That's not your branch." } as const
  }
  return { viewer } as const
}
const done = (message: string): Res => {
  revalidatePath('/inventory', 'layout')
  return { ok: true, message }
}
const fail = (e: { message: string } | null | undefined, fallback = 'Could not save.') =>
  ({ ok: false, message: (e?.message || fallback).replace(/^.*?Not enough/, 'Not enough') })

async function apply(v: Viewer, p: { item: number; branch: string; qty: number; kind: string; batch_no?: string | null; expiry?: string | null; unit_cost?: number | null; ref?: string | null; note?: string | null }) {
  return supabase.rpc('inv_apply', {
    p_item: p.item, p_branch: p.branch, p_qty: p.qty, p_kind: p.kind,
    p_batch_no: p.batch_no ?? null, p_expiry: p.expiry ?? null, p_unit_cost: p.unit_cost ?? null,
    p_ref: p.ref ?? null, p_note: p.note ?? null, p_by: v.name,
  })
}

// ---- Day to day (View only is enough) ----

export async function recordUse(f: { item_id: number; branch: string; qty: string; kind: string; note?: string }): Promise<Res> {
  const kind = ['use', 'sell', 'write_off'].includes(f.kind) ? f.kind : 'use'
  const g = await guard(kind === 'write_off' ? 'edit' : 'view', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const qty = n(f.qty)
  if (!(qty > 0)) return { ok: false, message: 'Type how many.' }
  const { error } = await apply(g.viewer, { item: Number(f.item_id), branch: f.branch, qty: -qty, kind, note: text(f.note) })
  return error ? fail(error) : done(kind === 'sell' ? '✓ Sale recorded' : kind === 'write_off' ? '✓ Written off' : '✓ Usage recorded')
}

export async function saveCount(branch: string, counts: { item_id: number; counted: string }[], note?: string): Promise<Res> {
  const g = await guard('view', branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const filled = counts.filter(c => String(c.counted).trim() !== '')
  if (!filled.length) return { ok: false, message: 'Type at least one count.' }
  const { data: rows } = await supabase.from('inv_batches').select('item_id, qty').eq('branch', branch).in('item_id', filled.map(c => c.item_id))
  let changed = 0
  for (const c of filled) {
    const counted = n(c.counted)
    if (!(counted >= 0)) return { ok: false, message: 'Counts must be 0 or more.' }
    const have = (rows ?? []).filter(r => r.item_id === c.item_id).reduce((s, r) => s + Number(r.qty), 0)
    const diff = Math.round((counted - have) * 100) / 100
    if (diff === 0) continue
    const { error } = await apply(g.viewer, { item: c.item_id, branch, qty: diff, kind: 'count', note: text(note) || 'Stock count' })
    if (error) return fail(error)
    changed++
  }
  return done(changed ? `✓ Count saved · ${changed} item(s) corrected` : '✓ Count saved · everything matched')
}

export async function createPo(f: { supplier_id: string; branch: string; notes?: string; lines: { item_id: string; qty: string; unit_cost: string }[] }): Promise<Res> {
  const g = await guard('view', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  // Only HQ buys from suppliers; branches order from HQ (HQ orders page).
  if (f.branch !== 'HQ' || !(g.viewer.allBranches || g.viewer.branch === 'HQ')) return { ok: false, message: 'Only HQ orders from suppliers. Branches: use 🏬 Order from HQ.' }
  const lines: PoLine[] = f.lines
    .map(l => ({ item_id: Number(l.item_id), qty: n(l.qty), unit_cost: n(l.unit_cost) || 0 }))
    .filter(l => l.item_id > 0 && l.qty > 0)
  if (!lines.length) return { ok: false, message: 'Add at least one item with a quantity.' }
  const total = Math.round(lines.reduce((s, l) => s + l.qty * l.unit_cost, 0) * 100) / 100
  const { data, error } = await supabase.from('inv_po').insert({
    supplier_id: Number(f.supplier_id) || null, branch: f.branch, lines, total, notes: text(f.notes, 500), requested_by: g.viewer.name,
  }).select('id').single()
  return error ? fail(error) : done(`✓ ${poNo(data.id)} sent for approval`)
}

// ---- Barcode scanning ----

// Remember a barcode on an item (so the next scan finds it).
export async function linkBarcode(itemId: number, code: string): Promise<Res> {
  const g = await guard('edit')
  if ('err' in g) return { ok: false, message: g.err! }
  const c = String(code ?? '').trim().slice(0, 80)
  if (c.length < 3) return { ok: false, message: 'That code is too short.' }
  const { data: taken } = await supabase.from('inv_items').select('id, name').contains('barcodes', [c]).neq('id', itemId).limit(1)
  if (taken?.length) return { ok: false, message: `That barcode is already on "${taken[0].name}".` }
  const { data: item } = await supabase.from('inv_items').select('barcodes').eq('id', itemId).maybeSingle()
  if (!item) return { ok: false, message: 'That item no longer exists.' }
  const barcodes = Array.from(new Set([...(item.barcodes ?? []), c])).slice(0, 20)
  const { error } = await supabase.from('inv_items').update({ barcodes, updated_at: new Date().toISOString() }).eq('id', itemId)
  return error ? fail(error) : done('✓ Barcode saved on the item')
}

// Save a scanned basket in one go. mode: in = stock received, use / sell = taken out.
export async function scanCommit(f: { mode: string; branch: string; note?: string; lines: { item_id: number; qty: number; batch_no?: string; expiry?: string }[] }): Promise<Res & { saved?: number }> {
  const mode = ['in', 'use', 'sell'].includes(f.mode) ? f.mode : 'use'
  const g = await guard(mode === 'in' ? 'edit' : 'view', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const lines = (f.lines ?? []).filter(l => Number(l.item_id) > 0 && Number(l.qty) > 0).slice(0, 200)
  if (!lines.length) return { ok: false, message: 'Scan something first.' }
  if (mode === 'in') {
    const { data: need } = await supabase.from('inv_items').select('id, name, track_expiry').in('id', lines.map(l => l.item_id))
    const missing = (need ?? []).find(it => it.track_expiry && lines.some(l => l.item_id === it.id && !isDate(l.expiry)))
    if (missing) return { ok: false, message: `Add the expiry date for "${missing.name}".` }
  }
  let saved = 0
  for (const l of lines) {
    const qty = Math.round(Number(l.qty) * 100) / 100
    const { error } = await apply(g.viewer, {
      item: Number(l.item_id), branch: f.branch, qty: mode === 'in' ? qty : -qty, kind: mode === 'in' ? 'receive' : mode,
      batch_no: mode === 'in' ? text(l.batch_no, 60) : null, expiry: mode === 'in' && isDate(l.expiry) ? l.expiry : null,
      note: text(f.note) || 'Scanned',
    })
    if (error) return { ok: false, saved, message: `${saved ? `Saved ${saved} line(s) (removed from the list), then stopped: ` : ''}${fail(error).message}` }
    saved++
  }
  return done(`✓ ${saved} line(s) saved — ${mode === 'in' ? 'added to stock' : mode === 'sell' ? 'recorded as sold' : 'recorded as used'}`)
}

// ---- Approvals ----

export async function decidePo(id: number, decision: 'approved' | 'cancelled'): Promise<Res> {
  const { data: po } = await supabase.from('inv_po').select('branch, status').eq('id', id).maybeSingle()
  const g = await guard('approve', po?.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!po) return { ok: false, message: 'That order no longer exists.' }
  if (decision === 'approved' && po.status !== 'pending') return { ok: false, message: 'Only orders waiting approval can be approved.' }
  if (decision === 'cancelled' && !['pending', 'approved', 'ordered'].includes(po.status)) return { ok: false, message: "This order can't be cancelled now." }
  const up: Record<string, unknown> = { status: decision, updated_at: new Date().toISOString() }
  if (decision === 'approved') Object.assign(up, { approved_by: g.viewer.name, approved_at: new Date().toISOString() })
  const { error } = await supabase.from('inv_po').update(up).eq('id', id)
  return error ? fail(error) : done(decision === 'approved' ? `✓ ${poNo(id)} approved` : `✓ ${poNo(id)} cancelled`)
}

// ---- Stock control (View + Edit) ----

export async function markOrdered(id: number): Promise<Res> {
  const { data: po } = await supabase.from('inv_po').select('branch, status').eq('id', id).maybeSingle()
  const g = await guard('edit', po?.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  if (po?.status !== 'approved') return { ok: false, message: 'Approve the order first.' }
  const { error } = await supabase.from('inv_po').update({ status: 'ordered', updated_at: new Date().toISOString() }).eq('id', id)
  return error ? fail(error) : done(`✓ ${poNo(id)} marked as ordered`)
}

export async function receivePo(id: number, got: { item_id: number; qty: string; batch_no?: string; expiry?: string }[]): Promise<Res> {
  const { data: po } = await supabase.from('inv_po').select('*').eq('id', id).maybeSingle()
  const g = await guard('edit', po?.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!po || !['approved', 'ordered'].includes(po.status)) return { ok: false, message: 'Only approved or ordered POs can be received.' }
  const lines = (po.lines ?? []) as PoLine[]
  let any = false
  for (const r of got) {
    const qty = n(r.qty)
    if (!(qty > 0)) continue
    const line = lines.find(l => l.item_id === r.item_id)
    if (!line) continue
    const { error } = await apply(g.viewer, {
      item: r.item_id, branch: po.branch, qty, kind: 'receive', batch_no: text(r.batch_no, 60),
      expiry: isDate(r.expiry) ? r.expiry : null, unit_cost: line.unit_cost, ref: poNo(id),
    })
    if (error) return fail(error)
    line.received = Math.round(((line.received ?? 0) + qty) * 100) / 100
    if (line.unit_cost > 0) await supabase.from('inv_items').update({ cost: line.unit_cost, updated_at: new Date().toISOString() }).eq('id', r.item_id)
    any = true
  }
  if (!any) return { ok: false, message: 'Type the quantity received.' }
  const complete = lines.every(l => (l.received ?? 0) >= l.qty)
  const { error } = await supabase.from('inv_po').update({ lines, status: complete ? 'received' : po.status, updated_at: new Date().toISOString() }).eq('id', id)
  return error ? fail(error) : done(complete ? `✓ ${poNo(id)} fully received into stock` : '✓ Received into stock (part delivery — the rest stays open)')
}

export async function receiveStock(f: { item_id: number; branch: string; qty: string; batch_no?: string; expiry?: string; unit_cost?: string; note?: string }): Promise<Res> {
  const g = await guard('edit', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const qty = n(f.qty)
  if (!(qty > 0)) return { ok: false, message: 'Type how many arrived.' }
  const cost = n(f.unit_cost)
  const { data: item } = await supabase.from('inv_items').select('track_expiry').eq('id', f.item_id).maybeSingle()
  if (item?.track_expiry && !isDate(f.expiry)) return { ok: false, message: 'This item needs an expiry date.' }
  const { error } = await apply(g.viewer, {
    item: Number(f.item_id), branch: f.branch, qty, kind: 'receive', batch_no: text(f.batch_no, 60),
    expiry: isDate(f.expiry) ? f.expiry : null, unit_cost: cost > 0 ? cost : null, note: text(f.note),
  })
  if (!error && cost > 0) await supabase.from('inv_items').update({ cost, updated_at: new Date().toISOString() }).eq('id', f.item_id)
  return error ? fail(error) : done('✓ Added to stock')
}

export async function transferStock(f: { item_id: number; from: string; to: string; qty: string; note?: string }): Promise<Res> {
  const g = await guard('edit', [f.from, f.to])
  if ('err' in g) return { ok: false, message: g.err! }
  const qty = n(f.qty)
  if (!(qty > 0)) return { ok: false, message: 'Type how many to send.' }
  if (f.from === f.to) return { ok: false, message: 'Pick two different branches.' }
  const { error } = await supabase.rpc('inv_transfer', { p_item: Number(f.item_id), p_from: f.from, p_to: f.to, p_qty: qty, p_note: text(f.note), p_by: g.viewer.name })
  return error ? fail(error) : done('✓ Transferred')
}

export async function saveItem(f: {
  id?: number; name: string; category: string; unit: string; sku?: string; barcodes?: string; min_qty: string; track_expiry: boolean
  cost?: string; price?: string; supplier_id?: string; active?: boolean; notes?: string
}): Promise<Res> {
  const g = await guard('edit')
  if ('err' in g) return { ok: false, message: g.err! }
  const name = text(f.name, 120)
  if (!name) return { ok: false, message: 'Type the item name.' }
  const row = {
    name,
    category: INV_CATEGORIES.some(c => c.key === f.category) ? f.category : DEFAULT_CATEGORY,
    unit: (UNITS as readonly string[]).includes(f.unit) ? f.unit : text(f.unit, 20) || 'pcs',
    sku: text(f.sku, 60),
    barcodes: Array.from(new Set(String(f.barcodes ?? '').split(/[\s,;]+/).map(c => c.trim()).filter(c => c.length >= 3 && c.length <= 80))).slice(0, 20),
    min_qty: Math.max(0, n(f.min_qty) || 0),
    track_expiry: !!f.track_expiry,
    cost: n(f.cost) >= 0 ? n(f.cost) : null,
    price: n(f.price) >= 0 ? n(f.price) : null,
    supplier_id: Number(f.supplier_id) || null,
    active: f.active ?? true,
    notes: text(f.notes, 500),
    updated_at: new Date().toISOString(),
  }
  // A barcode can belong to one item only, or scanning would be ambiguous.
  if (row.barcodes.length) {
    let q = supabase.from('inv_items').select('name, barcodes').overlaps('barcodes', row.barcodes).limit(1)
    if (f.id) q = q.neq('id', f.id)
    const { data: clash } = await q
    if (clash?.length) {
      const code = row.barcodes.find(c => (clash[0].barcodes ?? []).includes(c))
      return { ok: false, message: `Barcode ${code} is already on "${clash[0].name}".` }
    }
  }
  const { error } = f.id
    ? await supabase.from('inv_items').update(row).eq('id', f.id)
    : await supabase.from('inv_items').insert(row)
  return error ? fail(error) : done(f.id ? '✓ Item saved' : '✓ Item added')
}

// Give every active item that has no barcode its own EAN-13 (in-store range "20…").
// Existing barcodes are never changed. Optionally only for the items picked.
export async function generateBarcodes(ids?: number[]): Promise<Res & { made?: number }> {
  const g = await guard('edit')
  if ('err' in g) return { ok: false, message: g.err! }
  const { data: items, error } = await allRows((a, b) => supabase.from('inv_items').select('id, barcodes, active').order('id').range(a, b))
  if (error) return fail(error)
  const taken = new Set((items ?? []).flatMap(i => i.barcodes ?? []))
  const todo = (items ?? []).filter(i => i.active && !(i.barcodes ?? []).length && (!ids?.length || ids.includes(i.id)))
  if (!todo.length) return { ok: true, message: 'Every item already has a barcode.', made: 0 }
  for (const it of todo) {
    const code = newStoreBarcode(taken)
    taken.add(code)
    const { error: e } = await supabase.from('inv_items').update({ barcodes: [code], updated_at: new Date().toISOString() }).eq('id', it.id).eq('barcodes', '{}')
    if (e) return fail(e)
  }
  return { ...done(`✓ Made ${todo.length} new barcode(s)`), made: todo.length }
}

export async function setLevel(itemId: number, branch: string, min: string): Promise<Res> {
  const g = await guard('edit', branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const v = String(min).trim()
  const { error } = v === ''
    ? await supabase.from('inv_levels').delete().eq('item_id', itemId).eq('branch', branch)
    : await supabase.from('inv_levels').upsert({ item_id: itemId, branch, min_qty: Math.max(0, n(v) || 0) })
  return error ? fail(error) : done('✓ Minimum saved')
}

export async function addSupplier(f: { name: string; phone?: string; email?: string; notes?: string }): Promise<Res> {
  const g = await guard('edit')
  if ('err' in g) return { ok: false, message: g.err! }
  const name = text(f.name, 120)
  if (!name) return { ok: false, message: 'Type the supplier name.' }
  const { error } = await supabase.from('inv_suppliers').insert({ name, phone: text(f.phone, 40), email: text(f.email, 120), notes: text(f.notes, 500) })
  return error ? fail(error, 'Could not add the supplier.') : done('✓ Supplier added')
}

export async function saveAsset(f: { id?: number; name: string; branch: string; serial?: string; purchased?: string; cost?: string; last_service?: string; next_service?: string; status?: string; notes?: string }): Promise<Res> {
  const g = await guard('edit', f.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const name = text(f.name, 120)
  if (!name) return { ok: false, message: 'Type the equipment name.' }
  const row = {
    name, branch: f.branch, serial: text(f.serial, 80),
    purchased: isDate(f.purchased) ? f.purchased : null,
    cost: n(f.cost) >= 0 ? n(f.cost) : null,
    last_service: isDate(f.last_service) ? f.last_service : null,
    next_service: isDate(f.next_service) ? f.next_service : null,
    status: ['in use', 'repair', 'retired'].includes(f.status ?? '') ? f.status : 'in use',
    notes: text(f.notes, 500),
  }
  const { error } = f.id ? await supabase.from('inv_assets').update(row).eq('id', f.id) : await supabase.from('inv_assets').insert(row)
  return error ? fail(error) : done(f.id ? '✓ Equipment saved' : '✓ Equipment added')
}

export async function markServiced(id: number, next: string): Promise<Res> {
  const { data: a } = await supabase.from('inv_assets').select('branch').eq('id', id).maybeSingle()
  const g = await guard('edit', a?.branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  const { error } = await supabase.from('inv_assets').update({ last_service: today, next_service: isDate(next) ? next : null }).eq('id', id)
  return error ? fail(error) : done('✓ Service recorded')
}
