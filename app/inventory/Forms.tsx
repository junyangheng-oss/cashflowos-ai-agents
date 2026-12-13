'use client'

// Inventory forms. Every save is re-checked on the server (app/inventory/actions.ts).
// In the preview (tables not created yet) each save answers "Saving starts after go-live".
import { newStoreBarcode } from '@/lib/gs1'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BRANCHES } from '@/lib/access'
import { DEFAULT_CATEGORY, INV_CATEGORIES, UNITS } from '@/lib/inv-types'
import {
  addSupplier, createPo, decidePo, markOrdered, markServiced, receivePo, receiveStock, recordUse,
  saveAsset, saveCount, saveItem, setLevel, transferStock,
} from './actions'

type Res = { ok: boolean; message: string }
export type ItemOpt = { id: number; name: string; unit: string; category: string; track_expiry: boolean; cost: number | null; sku?: string | null }
type SupplierOpt = { id: number; name: string }

function useSave() {
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<Res>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      setMsg(r.message)
      if (r.ok) { after?.(); router.refresh() }
    })
  return { msg, pending, run }
}

const Field = ({ label, children, grow }: { label: string; children: React.ReactNode; grow?: boolean }) => (
  <label className="field" style={grow ? { flex: 3 } : undefined}><span>{label}</span>{children}</label>
)
const box: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }
const row: React.CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }
const Msg = ({ msg }: { msg: string }) => (msg ? <p className="rowedit-msg" style={{ marginTop: 8 }}>{msg}</p> : null)

export function Fold({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details style={box} open={open || undefined}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{title}</summary>
      <div style={{ marginTop: 12 }}>{children}</div>
    </details>
  )
}

// Type-to-search picker: only the matches are drawn, so 1,000+ items stay fast.
export function ItemSelect({ items, value, onChange }: { items: ItemOpt[]; value: string; onChange: (v: string) => void }) {
  const cur = items.find(i => String(i.id) === value)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = open ? items.filter(i => words.every(w => i.name.toLowerCase().includes(w) || (i.sku ?? '').toLowerCase().includes(w))).slice(0, 40) : []
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      <input
        className="mini" style={{ width: '100%' }} placeholder="Type to search items…"
        value={open ? q : cur ? `${cur.name} (${cur.unit})` : ''}
        onFocus={() => { setOpen(true); setQ('') }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={e => setQ(e.target.value)}
      />
      {open ? (
        <div style={{ position: 'absolute', zIndex: 30, left: 0, right: 0, top: '100%', maxHeight: 300, overflowY: 'auto', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.14)' }}>
          {hits.length ? hits.map(i => (
            <button type="button" key={i.id} onMouseDown={e => { e.preventDefault(); onChange(String(i.id)); setOpen(false) }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, borderBottom: '1px solid var(--line)', background: String(i.id) === value ? 'var(--line)' : 'none', cursor: 'pointer', fontSize: 14, color: 'inherit' }}>
              {i.name} <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}>{i.sku ? `${i.sku} · ` : ''}{i.unit}</span>
            </button>
          )) : <div style={{ padding: '8px 10px', color: 'var(--ink-soft)', fontSize: 13 }}>No item matches “{q}”.</div>}
        </div>
      ) : null}
    </span>
  )
}
function BranchSelect({ branches, value, onChange }: { branches: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <select className="mini" value={value} onChange={e => onChange(e.target.value)}>
      {BRANCHES.filter(b => branches.includes(b.code)).map(b => <option key={b.code} value={b.code}>{b.code === 'HQ' ? 'HQ store' : b.name}</option>)}
    </select>
  )
}

// ---- Record usage / sale / write-off (everyone with Inventory) ----
export function UseForm({ items, branches, branch, canWriteOff }: { items: ItemOpt[]; branches: string[]; branch: string; canWriteOff: boolean }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ item_id: '', branch, qty: '1', kind: 'use', note: '' })
  const unit = items.find(i => String(i.id) === f.item_id)?.unit
  return (
    <div style={box}>
      <b>✋ Record what was taken out</b>
      <div style={{ ...row, marginTop: 10 }}>
        <Field label="Item" grow><ItemSelect items={items} value={f.item_id} onChange={v => setF({ ...f, item_id: v })} /></Field>
        <Field label={`How many${unit ? ` (${unit})` : ''}`}><input className="mini" inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Branch"><BranchSelect branches={branches} value={f.branch} onChange={v => setF({ ...f, branch: v })} /></Field>
        <Field label="What for">
          <select className="mini" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>
            <option value="use">Used in clinic</option>
            <option value="sell">Sold to patient</option>
            {canWriteOff ? <option value="write_off">Expired / damaged (write off)</option> : null}
          </select>
        </Field>
        <Field label="Note (optional)" grow><input className="mini" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. Dr Ong, 3 extractions" /></Field>
        <button className="btn mini-btn" disabled={pending || !f.item_id}
          onClick={() => run(() => recordUse({ ...f, item_id: Number(f.item_id) }), () => setF({ ...f, item_id: '', qty: '1', note: '' }))}>Save</button>
      </div>
      <Msg msg={msg} />
    </div>
  )
}

// ---- Receive stock without a PO ----
export function ReceiveForm({ items, branches, branch }: { items: ItemOpt[]; branches: string[]; branch: string }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ item_id: '', branch, qty: '', batch_no: '', expiry: '', unit_cost: '', note: '' })
  const item = items.find(i => String(i.id) === f.item_id)
  return (
    <Fold title="📦 Receive stock (delivery without a PO, opening stock)">
      <div style={row}>
        <Field label="Item" grow><ItemSelect items={items} value={f.item_id} onChange={v => setF({ ...f, item_id: v, unit_cost: String(items.find(i => String(i.id) === v)?.cost ?? '') })} /></Field>
        <Field label={`Quantity${item ? ` (${item.unit})` : ''}`}><input className="mini" inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Into"><BranchSelect branches={branches} value={f.branch} onChange={v => setF({ ...f, branch: v })} /></Field>
        <Field label="Batch no."><input className="mini" value={f.batch_no} onChange={e => setF({ ...f, batch_no: e.target.value })} /></Field>
        <Field label={`Expiry${item?.track_expiry ? ' *' : ''}`}><input className="mini" type="date" value={f.expiry} onChange={e => setF({ ...f, expiry: e.target.value })} /></Field>
        <Field label="Cost / unit (RM)"><input className="mini" inputMode="decimal" value={f.unit_cost} onChange={e => setF({ ...f, unit_cost: e.target.value })} /></Field>
        <button className="btn mini-btn" disabled={pending || !f.item_id}
          onClick={() => run(() => receiveStock({ ...f, item_id: Number(f.item_id) }), () => setF({ ...f, item_id: '', qty: '', batch_no: '', expiry: '', unit_cost: '' }))}>Add to stock</button>
      </div>
      <Msg msg={msg} />
    </Fold>
  )
}

// ---- Transfer between branches (HQ store -> clinic, or clinic -> clinic) ----
export function TransferForm({ items, branches }: { items: ItemOpt[]; branches: string[] }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ item_id: '', from: branches.includes('HQ') ? 'HQ' : branches[0], to: branches.find(b => b !== 'HQ') ?? branches[0], qty: '', note: '' })
  return (
    <Fold title="🚚 Transfer stock between branches">
      <div style={row}>
        <Field label="Item" grow><ItemSelect items={items} value={f.item_id} onChange={v => setF({ ...f, item_id: v })} /></Field>
        <Field label="Quantity"><input className="mini" inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="From"><BranchSelect branches={branches} value={f.from} onChange={v => setF({ ...f, from: v })} /></Field>
        <Field label="To"><BranchSelect branches={branches} value={f.to} onChange={v => setF({ ...f, to: v })} /></Field>
        <Field label="Note"><input className="mini" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        <button className="btn mini-btn" disabled={pending || !f.item_id}
          onClick={() => run(() => transferStock({ ...f, item_id: Number(f.item_id) }), () => setF({ ...f, item_id: '', qty: '', note: '' }))}>Transfer</button>
      </div>
      <p className="rowedit-msg" style={{ marginTop: 6 }}>Sends the batches that expire first, keeping their batch numbers and expiry dates.</p>
      <Msg msg={msg} />
    </Fold>
  )
}

// ---- Stock count ----
export function CountForm({ branch, rows }: { branch: string; rows: { item_id: number; name: string; unit: string; qty: number; category: string }[] }) {
  const { msg, pending, run } = useSave()
  const [counts, setCounts] = useState<Record<number, string>>({})
  const [note, setNote] = useState('')
  const filled = Object.values(counts).filter(v => v.trim() !== '').length
  return (
    <div>
      <table className="tbl">
        <thead><tr><th>Item</th><th>System says</th><th>Counted on shelf</th><th>Difference</th></tr></thead>
        <tbody>
          {rows.map(r => {
            const v = counts[r.item_id] ?? ''
            const diff = v.trim() === '' ? null : Math.round((Number(v) - r.qty) * 100) / 100
            return (
              <tr key={r.item_id}>
                <td data-label="Item">{r.name}</td>
                <td data-label="System says">{r.qty} {r.unit}</td>
                <td data-label="Counted"><input className="mini" inputMode="decimal" style={{ width: 90 }} value={v} onChange={e => setCounts({ ...counts, [r.item_id]: e.target.value })} /></td>
                <td data-label="Difference">{diff == null || Number.isNaN(diff) ? '—' : diff === 0 ? <span className="pill done">matches</span> : <span className={`pill ${diff < 0 ? 'overdue' : 'open'}`}>{diff > 0 ? '+' : ''}{diff}</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div style={{ ...row, marginTop: 10 }}>
        <Field label="Note" grow><input className="mini" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. December count" /></Field>
        <button className="btn mini-btn" disabled={pending || !filled}
          onClick={() => run(() => saveCount(branch, Object.entries(counts).map(([id, c]) => ({ item_id: Number(id), counted: c })), note), () => setCounts({}))}>
          Save count ({filled} item{filled === 1 ? '' : 's'})
        </button>
      </div>
      <p className="rowedit-msg" style={{ marginTop: 6 }}>Leave an item blank to skip it. Saving corrects the system to what you counted, and logs the difference.</p>
      <Msg msg={msg} />
    </div>
  )
}

// ---- Purchase orders ----
export function PoForm({ items, suppliers, branches, branch, prefill }: { items: ItemOpt[]; suppliers: SupplierOpt[]; branches: string[]; branch: string; prefill?: { item_id: number; qty: number }[] }) {
  const { msg, pending, run } = useSave()
  const blank = { item_id: '', qty: '', unit_cost: '' }
  const start = prefill?.length
    ? prefill.map(p => ({ item_id: String(p.item_id), qty: String(p.qty), unit_cost: String(items.find(i => i.id === p.item_id)?.cost ?? '') }))
    : [blank]
  const [f, setF] = useState({ supplier_id: String(suppliers[0]?.id ?? ''), branch, notes: '' })
  const [lines, setLines] = useState(start)
  const setLine = (i: number, k: keyof typeof blank, v: string) => setLines(lines.map((l, j) => {
    if (j !== i) return l
    if (k === 'item_id') return { ...l, item_id: v, unit_cost: String(items.find(x => String(x.id) === v)?.cost ?? '') }
    return { ...l, [k]: v }
  }))
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0)
  return (
    <Fold title={prefill?.length ? `🛒 New purchase order (${prefill.length} low-stock item${prefill.length === 1 ? '' : 's'} filled in)` : '🛒 New purchase order'} open={!!prefill?.length}>
      <div style={row}>
        <Field label="Supplier">
          <select className="mini" value={f.supplier_id} onChange={e => setF({ ...f, supplier_id: e.target.value })}>
            <option value="">— none yet —</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Deliver to"><BranchSelect branches={branches} value={f.branch} onChange={v => setF({ ...f, branch: v })} /></Field>
        <Field label="Notes" grow><input className="mini" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      {lines.map((l, i) => (
        <div key={i} style={{ ...row, marginTop: 8 }}>
          <Field label={i === 0 ? 'Item' : ''} grow><ItemSelect items={items} value={l.item_id} onChange={v => setLine(i, 'item_id', v)} /></Field>
          <Field label={i === 0 ? 'Qty' : ''}><input className="mini" inputMode="decimal" value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)} /></Field>
          <Field label={i === 0 ? 'Cost / unit (RM)' : ''}><input className="mini" inputMode="decimal" value={l.unit_cost} onChange={e => setLine(i, 'unit_cost', e.target.value)} /></Field>
          <button className="btn ghost mini-btn" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blank])}>✕</button>
        </div>
      ))}
      <div style={{ ...row, marginTop: 10, justifyContent: 'space-between' }}>
        <button className="btn ghost mini-btn" onClick={() => setLines([...lines, blank])}>＋ Another item</button>
        <span><b>Total RM {total.toFixed(2)}</b></span>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => createPo({ ...f, lines }), () => { setLines([blank]); setF({ ...f, notes: '' }) })}>Send for approval</button>
      </div>
      <Msg msg={msg} />
    </Fold>
  )
}

export function PoActions({ id, status, canApprove, canEdit, lines }: {
  id: number; status: string; canApprove: boolean; canEdit: boolean
  lines: { item_id: number; name: string; unit: string; qty: number; received: number; track_expiry: boolean }[]
}) {
  const { msg, pending, run } = useSave()
  const [got, setGot] = useState<Record<number, { qty: string; batch_no: string; expiry: string }>>(
    Object.fromEntries(lines.map(l => [l.item_id, { qty: String(Math.max(0, l.qty - l.received) || ''), batch_no: '', expiry: '' }])),
  )
  const set = (id: number, k: 'qty' | 'batch_no' | 'expiry', v: string) => setGot({ ...got, [id]: { ...got[id], [k]: v } })
  return (
    <div>
      <div style={{ ...row, gap: 6 }}>
        {status === 'pending' && canApprove ? <button className="btn mini-btn" disabled={pending} onClick={() => run(() => decidePo(id, 'approved'))}>✓ Approve</button> : null}
        {status === 'approved' && canEdit ? <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => markOrdered(id))}>Mark as ordered</button> : null}
        {['pending', 'approved', 'ordered'].includes(status) && canApprove ? <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => decidePo(id, 'cancelled'))}>Cancel</button> : null}
      </div>
      {['approved', 'ordered'].includes(status) && canEdit ? (
        <div style={{ marginTop: 10 }}>
          <b style={{ fontSize: 13 }}>📦 Receive delivery</b>
          {lines.map(l => (
            <div key={l.item_id} style={{ ...row, marginTop: 6 }}>
              <span style={{ flex: 3, fontSize: 13 }}>{l.name} <span style={{ color: 'var(--ink-soft)' }}>· ordered {l.qty}, got {l.received} {l.unit}</span></span>
              <Field label="Qty now"><input className="mini" inputMode="decimal" style={{ width: 70 }} value={got[l.item_id]?.qty ?? ''} onChange={e => set(l.item_id, 'qty', e.target.value)} /></Field>
              <Field label="Batch no."><input className="mini" style={{ width: 90 }} value={got[l.item_id]?.batch_no ?? ''} onChange={e => set(l.item_id, 'batch_no', e.target.value)} /></Field>
              <Field label={`Expiry${l.track_expiry ? ' *' : ''}`}><input className="mini" type="date" value={got[l.item_id]?.expiry ?? ''} onChange={e => set(l.item_id, 'expiry', e.target.value)} /></Field>
            </div>
          ))}
          <button className="btn mini-btn" style={{ marginTop: 8 }} disabled={pending}
            onClick={() => run(() => receivePo(id, lines.map(l => ({ item_id: l.item_id, ...got[l.item_id] }))))}>Receive into stock</button>
        </div>
      ) : null}
      <Msg msg={msg} />
    </div>
  )
}

// ---- Items, suppliers, minimum levels ----
export function ItemForm({ item, suppliers }: {
  item?: { id: number; name: string; category: string; unit: string; sku: string | null; barcodes: string[]; min_qty: number; track_expiry: boolean; cost: number | null; price: number | null; supplier_id: number | null; active: boolean; notes: string | null }
  suppliers: SupplierOpt[]
}) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({
    name: item?.name ?? '', category: item?.category ?? DEFAULT_CATEGORY, unit: item?.unit ?? 'pcs', sku: item?.sku ?? '', barcodes: (item?.barcodes ?? []).join(', '),
    min_qty: String(item?.min_qty ?? ''), track_expiry: item?.track_expiry ?? false, cost: item?.cost != null ? String(item.cost) : '',
    price: item?.price != null ? String(item.price) : '', supplier_id: String(item?.supplier_id ?? ''), active: item?.active ?? true, notes: item?.notes ?? '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const body = (
    <>
      <div style={row}>
        <Field label="Name" grow><input className="mini" value={f.name} onChange={set('name')} placeholder="e.g. Nitrile gloves (M)" /></Field>
        <Field label="Type">
          <select className="mini" value={f.category} onChange={set('category')}>
            {INV_CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.ico} {c.label}</option>)}
          </select>
        </Field>
        <Field label="Unit">
          <select className="mini" value={f.unit} onChange={set('unit')}>
            {UNITS.map(u => <option key={u}>{u}</option>)}
          </select>
        </Field>
        <Field label="Low-stock level"><input className="mini" inputMode="decimal" value={f.min_qty} onChange={set('min_qty')} placeholder="per branch" /></Field>
      </div>
      <div style={{ ...row, marginTop: 8 }}>
        <Field label="Supplier">
          <select className="mini" value={f.supplier_id} onChange={set('supplier_id')}>
            <option value="">—</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Cost / unit (RM)"><input className="mini" inputMode="decimal" value={f.cost} onChange={set('cost')} /></Field>
        <Field label="Selling price (RM)"><input className="mini" inputMode="decimal" value={f.price} onChange={set('price')} /></Field>
        <Field label="Code / SKU"><input className="mini" value={f.sku} onChange={set('sku')} /></Field>
        <Field label="Barcode(s)" grow>
          <span style={{ display: 'flex', gap: 4 }}>
            <input className="mini" style={{ flex: 1 }} value={f.barcodes} onChange={set('barcodes')} placeholder="scan, type, or ⚡ make one" />
            <button type="button" className="btn ghost mini-btn" title="Make a new barcode for this item (EAN-13, starts with 20)"
              onClick={() => setF({ ...f, barcodes: [f.barcodes.trim(), newStoreBarcode()].filter(Boolean).join(', ') })}>⚡ Generate</button>
          </span>
        </Field>
        <label className="tick" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={f.track_expiry} onChange={e => setF({ ...f, track_expiry: e.target.checked })} /> Has expiry dates
        </label>
        {item ? (
          <label className="tick" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} /> In use
          </label>
        ) : null}
        <button className="btn mini-btn" disabled={pending}
          onClick={() => run(() => saveItem({ ...f, id: item?.id }), item ? undefined : () => setF({ ...f, name: '', sku: '', barcodes: '', cost: '', price: '' }))}>{item ? 'Save' : 'Add item'}</button>
      </div>
      <Msg msg={msg} />
    </>
  )
  return item ? <div style={{ marginTop: 6 }}>{body}</div> : <Fold title="➕ Add an item">{body}</Fold>
}

export function LevelInput({ itemId, branch, value, fallback }: { itemId: number; branch: string; value: number | null; fallback: number }) {
  const { msg, pending, run } = useSave()
  const [v, setV] = useState(value != null ? String(value) : '')
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
      <input className="mini" inputMode="decimal" style={{ width: 56 }} value={v} placeholder={String(fallback)} onChange={e => setV(e.target.value)} />
      {v !== (value != null ? String(value) : '') ? <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => setLevel(itemId, branch, v))}>Save</button> : null}
      {msg && !msg.startsWith('✓') ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

export function SupplierForm() {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ name: '', phone: '', email: '', notes: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Fold title="➕ Add a supplier">
      <div style={row}>
        <Field label="Name" grow><input className="mini" value={f.name} onChange={set('name')} /></Field>
        <Field label="Phone"><input className="mini" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="mini" value={f.email} onChange={set('email')} /></Field>
        <Field label="Notes" grow><input className="mini" value={f.notes} onChange={set('notes')} placeholder="e.g. 30-day terms" /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => addSupplier(f), () => setF({ name: '', phone: '', email: '', notes: '' }))}>Add</button>
      </div>
      <Msg msg={msg} />
    </Fold>
  )
}

// ---- Equipment / assets ----
export function AssetForm({ asset, branches }: {
  asset?: { id: number; name: string; branch: string; serial: string | null; purchased: string | null; cost: number | null; last_service: string | null; next_service: string | null; status: string; notes: string | null }
  branches: string[]
}) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({
    name: asset?.name ?? '', branch: asset?.branch ?? branches[0], serial: asset?.serial ?? '', purchased: asset?.purchased ?? '',
    cost: asset?.cost != null ? String(asset.cost) : '', last_service: asset?.last_service ?? '', next_service: asset?.next_service ?? '',
    status: asset?.status ?? 'in use', notes: asset?.notes ?? '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const body = (
    <>
      <div style={row}>
        <Field label="Equipment" grow><input className="mini" value={f.name} onChange={set('name')} placeholder="e.g. Dental chair" /></Field>
        <Field label="Branch"><BranchSelect branches={branches} value={f.branch} onChange={v => setF({ ...f, branch: v })} /></Field>
        <Field label="Serial no."><input className="mini" value={f.serial} onChange={set('serial')} /></Field>
        <Field label="Bought on"><input className="mini" type="date" value={f.purchased} onChange={set('purchased')} /></Field>
        <Field label="Cost (RM)"><input className="mini" inputMode="decimal" value={f.cost} onChange={set('cost')} /></Field>
      </div>
      <div style={{ ...row, marginTop: 8 }}>
        <Field label="Last service"><input className="mini" type="date" value={f.last_service} onChange={set('last_service')} /></Field>
        <Field label="Next service due"><input className="mini" type="date" value={f.next_service} onChange={set('next_service')} /></Field>
        <Field label="Status">
          <select className="mini" value={f.status} onChange={set('status')}>
            <option>in use</option><option>repair</option><option>retired</option>
          </select>
        </Field>
        <Field label="Notes" grow><input className="mini" value={f.notes} onChange={set('notes')} /></Field>
        <button className="btn mini-btn" disabled={pending}
          onClick={() => run(() => saveAsset({ ...f, id: asset?.id }), asset ? undefined : () => setF({ ...f, name: '', serial: '', cost: '', notes: '' }))}>{asset ? 'Save' : 'Add'}</button>
      </div>
      <Msg msg={msg} />
    </>
  )
  return asset ? <div style={{ marginTop: 6 }}>{body}</div> : <Fold title="➕ Add equipment">{body}</Fold>
}

export function ServicedButton({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  const [next, setNext] = useState(() => new Date(Date.now() + 182 * 86400_000).toISOString().slice(0, 10))
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="rowedit-msg">next:</span>
      <input className="mini" type="date" value={next} onChange={e => setNext(e.target.value)} />
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => markServiced(id, next))}>Serviced today</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}
