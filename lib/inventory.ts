import 'server-only'
import { supabase, supabaseConfigured } from './supabase'
import { EXPIRY_WARN_DAYS, type PoLine } from './inv-types'

// Inventory data: items, stock batches per branch (HQ = HQ store), movements,
// suppliers, purchase orders and equipment. Until supabase/inventory.sql has been
// run every reader falls back to clearly-labelled SAMPLE stock so the screens can
// be previewed without touching the live database.

export type Supplier = { id: number; name: string; phone: string | null; email: string | null; notes: string | null }
export type Item = {
  id: number; name: string; category: string; unit: string; sku: string | null; barcodes: string[]; min_qty: number
  track_expiry: boolean; cost: number | null; price: number | null; supplier_id: number | null; active: boolean; notes: string | null
}
export type Level = { item_id: number; branch: string; min_qty: number }
export type Batch = { id: number; item_id: number; branch: string; batch_no: string | null; expiry: string | null; qty: number }
export type Move = {
  id: number; item_id: number; branch: string; batch_id: number | null; kind: string; qty: number
  unit_cost: number | null; ref: string | null; note: string | null; by_name: string | null; created_at: string
}
export type Asset = {
  id: number; name: string; branch: string; serial: string | null; purchased: string | null; cost: number | null
  last_service: string | null; next_service: string | null; status: string; notes: string | null
}
export type Po = {
  id: number; supplier_id: number | null; branch: string; status: string; lines: PoLine[]; total: number
  notes: string | null; requested_by: string | null; approved_by: string | null; approved_at: string | null; created_at: string
}
export type InvData = {
  sample: boolean
  suppliers: Supplier[]; items: Item[]; levels: Level[]; batches: Batch[]; moves: Move[]; assets: Asset[]; pos: Po[]
}

const num = (v: unknown) => (v == null ? 0 : Number(v))

// Supabase returns at most 1,000 rows per request, so read big tables page by page.
type Page = { data: Record<string, any>[] | null; error: { message: string } | null }
export async function allRows(page: (from: number, to: number) => PromiseLike<Page>): Promise<Page> {
  const out: Record<string, any>[] = []
  for (let from = 0; ; from += 1000) {
    const r = await page(from, from + 999)
    if (r.error) return { data: null, error: r.error }
    out.push(...(r.data ?? []))
    if ((r.data ?? []).length < 1000) return { data: out, error: null }
  }
}

export async function getInv(): Promise<InvData> {
  if (!supabaseConfigured) return sampleInv()
  const since = new Date(Date.now() - 120 * 86400_000).toISOString()
  const [su, it, lv, ba, mo, as, po] = await Promise.all([
    supabase.from('inv_suppliers').select('*').order('name'),
    allRows((a, b) => supabase.from('inv_items').select('*').order('name').order('id').range(a, b)),
    allRows((a, b) => supabase.from('inv_levels').select('*').order('item_id').order('branch').range(a, b)),
    allRows((a, b) => supabase.from('inv_batches').select('id, item_id, branch, batch_no, expiry, qty').gt('qty', 0).order('id').range(a, b)),
    supabase.from('inv_moves').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(1000),
    supabase.from('inv_assets').select('*').order('name'),
    supabase.from('inv_po').select('*').order('created_at', { ascending: false }).limit(300),
  ])
  if (su.error || it.error || lv.error || ba.error || mo.error || as.error || po.error) return sampleInv()
  return {
    sample: false,
    suppliers: (su.data ?? []) as Supplier[],
    items: (it.data ?? []).map(r => ({ ...r, barcodes: r.barcodes ?? [], min_qty: num(r.min_qty), cost: r.cost == null ? null : num(r.cost), price: r.price == null ? null : num(r.price) })) as Item[],
    levels: (lv.data ?? []).map(r => ({ ...r, min_qty: num(r.min_qty) })) as Level[],
    batches: (ba.data ?? []).map(r => ({ ...r, qty: num(r.qty) })) as Batch[],
    moves: (mo.data ?? []).map(r => ({ ...r, qty: num(r.qty), unit_cost: r.unit_cost == null ? null : num(r.unit_cost) })) as Move[],
    assets: (as.data ?? []).map(r => ({ ...r, cost: r.cost == null ? null : num(r.cost) })) as Asset[],
    pos: (po.data ?? []).map(r => ({ ...r, total: num(r.total), lines: (r.lines ?? []) as PoLine[] })) as Po[],
  }
}

export async function invTablesReady(): Promise<boolean> {
  if (!supabaseConfigured) return false
  const { error } = await supabase.from('inv_items').select('id').limit(1)
  return !error
}

// ---- helpers ----
export const myToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
export const daysTo = (d: string | null) => (d ? Math.round((Date.parse(d) - Date.parse(myToday())) / 86400_000) : null)

export function onHand(batches: Batch[], itemId: number, branch: string) {
  return batches.filter(b => b.item_id === itemId && b.branch === branch).reduce((s, b) => s + b.qty, 0)
}
export function minFor(levels: Level[], item: Item, branch: string) {
  return levels.find(l => l.item_id === item.id && l.branch === branch)?.min_qty ?? item.min_qty
}
export function nextExpiry(batches: Batch[], itemId: number, branch: string) {
  return batches.filter(b => b.item_id === itemId && b.branch === branch && b.expiry).map(b => b.expiry!).sort()[0] ?? null
}
// Does this branch carry the item? (has stock, a branch-specific low level, or used it recently)
export function carries(d: Pick<InvData, 'levels' | 'batches' | 'moves'>, itemId: number, branch: string) {
  return d.levels.some(l => l.item_id === itemId && l.branch === branch)
    || d.batches.some(b => b.item_id === itemId && b.branch === branch && b.qty > 0)
    || d.moves.some(m => m.item_id === itemId && m.branch === branch)
}
export type StockState = 'out' | 'low' | 'ok'
export function stockState(qty: number, min: number): StockState {
  return qty <= 0 ? (min > 0 ? 'out' : 'ok') : qty <= min ? 'low' : 'ok'
}

// Branch summary used by the page and the morning brief.
export function alerts(d: Pick<InvData, 'items' | 'levels' | 'batches' | 'moves' | 'pos' | 'assets'>, branches: string[]) {
  const low: { item: Item; branch: string; qty: number; min: number }[] = []
  for (const item of d.items.filter(i => i.active)) {
    for (const br of branches) {
      const min = minFor(d.levels, item, br)
      if (min <= 0 || !carries(d, item.id, br)) continue
      const qty = onHand(d.batches, item.id, br)
      if (qty <= min) low.push({ item, branch: br, qty, min })
    }
  }
  const expiring = d.batches
    .filter(b => branches.includes(b.branch) && b.expiry && (daysTo(b.expiry) ?? 999) <= EXPIRY_WARN_DAYS)
    .sort((a, b) => (a.expiry! < b.expiry! ? -1 : 1))
  const poWaiting = d.pos.filter(p => p.status === 'pending' && branches.includes(p.branch))
  const serviceDue = d.assets.filter(a => a.status !== 'retired' && branches.includes(a.branch) && a.next_service && (daysTo(a.next_service) ?? 999) <= 30)
  return { low, expiring, poWaiting, serviceDue }
}

// ---- SAMPLE stock (made up; shown only in the preview) ----
function sampleInv(): InvData {
  const iso = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10)
  const ts = (days: number) => new Date(Date.now() + days * 86400_000).toISOString()
  const suppliers: Supplier[] = [
    { id: 1, name: 'SAMPLE Dental Supply Sdn Bhd', phone: '03-1234 5678', email: 'orders@example.com', notes: null },
    { id: 2, name: 'SAMPLE Pharma Distributor', phone: '03-8765 4321', email: null, notes: '30-day terms' },
  ]
  const it = (id: number, name: string, category: string, unit: string, min_qty: number, cost: number, extra: Partial<Item> = {}): Item =>
    ({ id, name, category, unit, sku: null, barcodes: [], min_qty, track_expiry: false, cost, price: null, supplier_id: 1, active: true, notes: null, ...extra })
  const items: Item[] = [
    it(1, 'Nitrile gloves (M)', 'fmcg_disposable', 'box', 10, 18, { barcodes: ['9555000000017'] }),
    it(2, 'Face masks 3-ply', 'fmcg_disposable', 'box', 8, 9.5, { barcodes: ['9555000000024'] }),
    it(3, 'Lidocaine 2% w/ adrenaline', 'fmcg_material', 'cartridge', 50, 2.2, { track_expiry: true, supplier_id: 2, barcodes: ['09555000000031'] }),
    it(4, 'Composite resin A2', 'filling', 'syringe', 6, 85, { track_expiry: true }),
    it(5, 'Amoxicillin 500mg', 'medicine', 'pack', 10, 12, { track_expiry: true, supplier_id: 2, price: 25 }),
    it(6, 'Cotton rolls', 'fmcg_general', 'pack', 5, 6),
    it(7, 'Electric toothbrush', 'product', 'pcs', 3, 65, { price: 129 }),
    it(8, 'Whitening kit (home)', 'whitening', 'kit', 2, 120, { price: 350, track_expiry: true }),
    it(9, 'Handpiece O-rings', 'instruments', 'set', 2, 40),
  ]
  let bid = 0
  const b = (item_id: number, branch: string, qty: number, expiry: string | null = null, batch_no: string | null = null): Batch =>
    ({ id: ++bid, item_id, branch, batch_no, expiry, qty })
  const batches: Batch[] = [
    b(1, 'HQ', 40), b(1, 'CHERAS', 6), b(1, 'SUTERA', 14), b(1, 'ECO', 12), b(1, 'KL', 9), b(1, 'PENANG', 11),
    b(2, 'HQ', 30), b(2, 'CHERAS', 9), b(2, 'SUTERA', 3), b(2, 'ECO', 10), b(2, 'KL', 8), b(2, 'PENANG', 9),
    b(3, 'HQ', 200, iso(400), 'LD2291'), b(3, 'CHERAS', 40, iso(25), 'LD1980'), b(3, 'CHERAS', 50, iso(300), 'LD2291'), b(3, 'SUTERA', 120, iso(300), 'LD2291'),
    b(3, 'ECO', 30, iso(70), 'LD2010'), b(3, 'KL', 60, iso(300), 'LD2291'), b(3, 'PENANG', 45, iso(300), 'LD2291'),
    b(4, 'CHERAS', 4, iso(160), 'CR-88'), b(4, 'SUTERA', 9, iso(-5), 'CR-71'), b(4, 'SUTERA', 6, iso(200), 'CR-88'), b(4, 'ECO', 7, iso(200), 'CR-88'),
    b(5, 'CHERAS', 12, iso(200), 'AMX-5'), b(5, 'SUTERA', 8, iso(45), 'AMX-4'),
    b(6, 'HQ', 25), b(6, 'CHERAS', 7), b(6, 'SUTERA', 2), b(6, 'ECO', 9),
    b(7, 'SUTERA', 5), b(7, 'CHERAS', 1), b(8, 'SUTERA', 3, iso(240)),
    b(9, 'HQ', 4),
  ]
  const levels: Level[] = [{ item_id: 1, branch: 'SUTERA', min_qty: 15 }, { item_id: 1, branch: 'HQ', min_qty: 20 }]
  const mv = (id: number, item_id: number, branch: string, kind: string, qty: number, days: number, by: string, note: string | null = null, ref: string | null = null): Move =>
    ({ id, item_id, branch, batch_id: null, kind, qty, unit_cost: null, ref, note, by_name: by, created_at: ts(days) })
  const moves: Move[] = [
    mv(1, 1, 'CHERAS', 'use', -2, -0.1, 'SAMPLE Aisyah'),
    mv(2, 3, 'CHERAS', 'use', -6, -0.2, 'SAMPLE Aisyah', 'Extractions x3'),
    mv(3, 7, 'SUTERA', 'sell', -1, -0.5, 'SAMPLE Mei Ling', 'Patient purchase'),
    mv(4, 1, 'HQ', 'transfer_out', -10, -1, 'HENG JUN YANG', null, 'to ECO'),
    mv(5, 1, 'ECO', 'transfer_in', 10, -1, 'HENG JUN YANG', null, 'from HQ'),
    mv(6, 3, 'HQ', 'receive', 200, -3, 'HENG JUN YANG', null, 'PO-0002'),
    mv(7, 4, 'SUTERA', 'count', -1, -4, 'SAMPLE Siti', 'Monthly count'),
  ]
  const assets: Asset[] = [
    { id: 1, name: 'Dental chair (Sirona)', branch: 'CHERAS', serial: 'SC-001', purchased: '2023-03-01', cost: 45000, last_service: iso(-170), next_service: iso(12), status: 'in use', notes: null },
    { id: 2, name: 'Intraoral scanner', branch: 'SUTERA', serial: 'IOS-77', purchased: '2024-08-15', cost: 68000, last_service: iso(-90), next_service: iso(90), status: 'in use', notes: null },
    { id: 3, name: 'Autoclave', branch: 'ECO', serial: 'AC-12', purchased: '2022-01-10', cost: 12000, last_service: iso(-200), next_service: iso(-20), status: 'repair', notes: 'Door seal leaking' },
  ]
  const pos: Po[] = [
    { id: 3, supplier_id: 1, branch: 'HQ', status: 'pending', lines: [{ item_id: 1, qty: 50, unit_cost: 18 }, { item_id: 2, qty: 40, unit_cost: 9.5 }], total: 1280, notes: null, requested_by: 'SAMPLE Siti', approved_by: null, approved_at: null, created_at: ts(-0.3) },
    { id: 2, supplier_id: 2, branch: 'HQ', status: 'received', lines: [{ item_id: 3, qty: 200, unit_cost: 2.2, received: 200 }], total: 440, notes: null, requested_by: 'SAMPLE Siti', approved_by: 'HENG JUN YANG', approved_at: ts(-5), created_at: ts(-6) },
    { id: 1, supplier_id: 1, branch: 'SUTERA', status: 'ordered', lines: [{ item_id: 4, qty: 10, unit_cost: 85 }], total: 850, notes: 'Urgent', requested_by: 'SAMPLE Hafiz', approved_by: 'HENG JUN YANG', approved_at: ts(-2), created_at: ts(-2.5) },
  ]
  return { sample: true, suppliers, items, levels, batches, moves, assets, pos }
}
