'use client'

// HQ supply-chain forms. Every save is re-checked on the server (./actions.ts).
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Fold, ItemSelect, type ItemOpt } from '../Forms'
import { BRANCHES } from '@/lib/access'
import { round2, unitPrice, type Companies, type Customer } from '@/lib/inv-orders-types'
import {
  cancelDo, cancelOrder, createCustomerOrder, createDo, createInvoice, dispatchDo, markInvoicePaid,
  receiveDo, saveCompanies, saveCustomer, submitOrder, voidInvoice,
} from './actions'

type Res = { ok: boolean; message: string; id?: number }
function useSave() {
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<Res>, after?: (r: Res) => void) =>
    start(async () => {
      const r = await fn()
      setMsg(r.message)
      if (r.ok) { after?.(r); router.refresh() }
    })
  return { msg, pending, run }
}
const Field = ({ label, children, grow }: { label: string; children: React.ReactNode; grow?: boolean }) => (
  <label className="field" style={grow ? { flex: 3 } : undefined}><span>{label}</span>{children}</label>
)
const row: React.CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }
const Msg = ({ msg }: { msg: string }) => (msg ? <p className="rowedit-msg" style={{ marginTop: 8 }}>{msg}</p> : null)
const rm = (x: number) => `RM ${x.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

// ---- A purchase order to HQ (branch), or an outside clinic's order (HQ) ----
export function OrderForm({ items, hqStock, branches, branch, customers }: {
  items: ItemOpt[]; hqStock: Record<number, number>; branches?: string[]; branch?: string; customers?: Customer[]
}) {
  const { msg, pending, run } = useSave()
  const forClinic = !!customers
  const blank = { item_id: '', qty: '' }
  const [lines, setLines] = useState([blank])
  const [to, setTo] = useState(branch ?? '')
  const [cust, setCust] = useState(String(customers?.find(c => c.active)?.id ?? ''))
  const [notes, setNotes] = useState('')
  const markup = customers?.find(c => String(c.id) === cust)?.markup_pct ?? 0
  const setLine = (i: number, k: keyof typeof blank, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const est = lines.reduce((s, l) => {
    const it = items.find(x => String(x.id) === l.item_id)
    return s + (Number(l.qty) || 0) * unitPrice(it?.cost ?? 0, forClinic ? 'customer' : 'branch', markup)
  }, 0)
  const noCost = lines.some(l => l.item_id && !(items.find(x => String(x.id) === l.item_id)?.cost))
  const send = () => run(
    () => (forClinic ? createCustomerOrder({ customer_id: cust, notes, lines }) : submitOrder({ branch: to, notes, lines })),
    () => { setLines([blank]); setNotes('') },
  )
  return (
    <Fold title={forClinic ? '🏥 New order for an outside clinic' : '🛒 New purchase order to HQ'} open>
      <div style={row}>
        {forClinic ? (
          <Field label="Clinic">
            <select className="mini" value={cust} onChange={e => setCust(e.target.value)}>
              <option value="">— pick —</option>
              {customers!.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name} (+{c.markup_pct}%)</option>)}
            </select>
          </Field>
        ) : (branches?.length ?? 0) > 1 ? (
          <Field label="For branch">
            <select className="mini" value={to} onChange={e => setTo(e.target.value)}>
              <option value="">— pick —</option>
              {branches!.map(b => <option key={b} value={b}>{BRANCHES.find(x => x.code === b)?.name ?? b}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="Note to HQ" grow><input className="mini" value={notes} onChange={e => setNotes(e.target.value)} placeholder="optional" /></Field>
      </div>
      {lines.map((l, i) => {
        const it = items.find(x => String(x.id) === l.item_id)
        return (
          <div key={i} style={{ ...row, marginTop: 8 }}>
            <Field label={i === 0 ? 'Item' : ''} grow><ItemSelect items={items} value={l.item_id} onChange={v => setLine(i, 'item_id', v)} /></Field>
            <Field label={i === 0 ? 'Qty' : ''}><input className="mini" inputMode="decimal" style={{ width: 80 }} value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)} /></Field>
            <span style={{ fontSize: 12, color: 'var(--ink-soft)', minWidth: 110, paddingBottom: 8 }}>
              {it ? <>HQ has {hqStock[it.id] ?? 0} {it.unit}</> : null}
            </span>
            <button className="btn ghost mini-btn" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blank])}>✕</button>
          </div>
        )
      })}
      <div style={{ ...row, marginTop: 10, justifyContent: 'space-between' }}>
        <button className="btn ghost mini-btn" onClick={() => setLines([...lines, blank])}>＋ Another item</button>
        <span style={{ fontSize: 13 }}>
          About <b>{rm(round2(est))}</b> {forClinic ? `(cost + ${markup}%)` : '(at cost)'}
          {noCost ? <span className="rowedit-msg"> · some items have no cost yet</span> : null}
        </span>
        <button className="btn mini-btn" disabled={pending} onClick={send}>{forClinic ? 'Create order' : 'Send to HQ'}</button>
      </div>
      <Msg msg={msg} />
    </Fold>
  )
}

export function CancelOrder({ id, label }: { id: number; label: string }) {
  const { msg, pending, run } = useSave()
  const [ask, setAsk] = useState(false)
  const [why, setWhy] = useState('')
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {ask ? (
        <>
          <input className="mini" style={{ width: 220 }} placeholder="Reason (optional)" value={why} onChange={e => setWhy(e.target.value)} />
          <button className="btn mini-btn" disabled={pending} onClick={() => run(() => cancelOrder(id, why), () => setAsk(false))}>Yes, {label.toLowerCase()}</button>
          <button className="btn ghost mini-btn" onClick={() => setAsk(false)}>Keep it</button>
        </>
      ) : <button className="btn ghost mini-btn" onClick={() => setAsk(true)}>{label}</button>}
      <Msg msg={msg} />
    </span>
  )
}

// ---- HQ: pack (part of) an order into a delivery order ----
export function DoForm({ orderId, lines }: { orderId: number; lines: { item_id: number; name: string; unit: string; left: number; hq: number }[] }) {
  const { msg, pending, run } = useSave()
  const [qty, setQty] = useState<Record<number, string>>(Object.fromEntries(lines.map(l => [l.item_id, String(Math.max(0, Math.min(l.left, l.hq)) || '')])))
  const [notes, setNotes] = useState('')
  return (
    <div style={{ marginTop: 8 }}>
      {lines.map(l => (
        <div key={l.item_id} style={{ ...row, marginTop: 6 }}>
          <span style={{ flex: 3, fontSize: 13 }}>
            {l.name} <span style={{ color: 'var(--ink-soft)' }}>· still to send {l.left} {l.unit} · HQ has {l.hq}</span>
            {l.hq < l.left ? <span className="pill pending" style={{ marginLeft: 6 }}>short</span> : null}
          </span>
          <Field label="Send now"><input className="mini" inputMode="decimal" style={{ width: 80 }} value={qty[l.item_id] ?? ''} onChange={e => setQty({ ...qty, [l.item_id]: e.target.value })} /></Field>
        </div>
      ))}
      <div style={{ ...row, marginTop: 8 }}>
        <Field label="DO note" grow><input className="mini" value={notes} onChange={e => setNotes(e.target.value)} placeholder="optional, printed on the DO" /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => createDo(orderId, { notes, lines: Object.entries(qty).map(([id, q]) => ({ item_id: Number(id), qty: q })) }))}>
          📦 Create delivery order
        </button>
      </div>
      <Msg msg={msg} />
    </div>
  )
}

export function DoActions({ id, status, hq, mine }: { id: number; status: string; hq: boolean; mine: boolean }) {
  const { msg, pending, run } = useSave()
  const [ask, setAsk] = useState<'' | 'dispatch' | 'receive'>('')
  const sure = (text: string, go: () => void) => (
    <>
      <span style={{ fontSize: 13 }}>{text}</span>
      <button className="btn mini-btn" disabled={pending} onClick={go}>Yes</button>
      <button className="btn ghost mini-btn" onClick={() => setAsk('')}>No</button>
    </>
  )
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {status === 'draft' && hq ? (ask === 'dispatch' ? sure('Dispatch now? The stock is taken out of HQ.', () => run(() => dispatchDo(id), () => setAsk(''))) : (
        <>
          <button className="btn mini-btn" disabled={pending} onClick={() => setAsk('dispatch')}>🚚 Dispatch</button>
          <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => cancelDo(id))}>Cancel DO</button>
        </>
      )) : null}
      {status === 'dispatched' && mine ? (ask === 'receive' ? sure('Everything on this DO arrived? It goes into your stock.', () => run(() => receiveDo(id), () => setAsk(''))) : (
        <button className="btn mini-btn" disabled={pending} onClick={() => setAsk('receive')}>✓ Received</button>
      )) : null}
      <Msg msg={msg} />
    </span>
  )
}

// ---- HQ: bill a dispatched delivery ----
export function InvoiceForm({ doId, buyerType, markup, lines }: {
  doId: number; buyerType: 'branch' | 'customer'; markup: number
  lines: { item_id: number; name: string; unit: string; qty: number; cost: number | null }[]
}) {
  const { msg, pending, run } = useSave()
  const [price, setPrice] = useState<Record<number, string>>(Object.fromEntries(lines.map(l => [l.item_id, l.cost ? String(unitPrice(l.cost, buyerType, markup)) : ''])))
  const [due, setDue] = useState(new Date(Date.now() + (8 * 3600_000) + 30 * 86400_000).toISOString().slice(0, 10))
  const total = lines.reduce((s, l) => s + l.qty * (Number(price[l.item_id]) || 0), 0)
  return (
    <div style={{ marginTop: 8 }}>
      {lines.map(l => (
        <div key={l.item_id} style={{ ...row, marginTop: 6 }}>
          <span style={{ flex: 3, fontSize: 13 }}>
            {l.name} <span style={{ color: 'var(--ink-soft)' }}>· {l.qty} {l.unit} · cost {l.cost ? rm(l.cost) : 'not set'}</span>
          </span>
          <Field label={`Price / unit${buyerType === 'customer' ? ` (cost +${markup}%)` : ' (cost)'}`}>
            <input className="mini" inputMode="decimal" style={{ width: 100 }} value={price[l.item_id] ?? ''} onChange={e => setPrice({ ...price, [l.item_id]: e.target.value })} placeholder="type price" />
          </Field>
        </div>
      ))}
      <div style={{ ...row, marginTop: 8 }}>
        <Field label="Due date"><input className="mini" type="date" value={due} onChange={e => setDue(e.target.value)} /></Field>
        <span style={{ paddingBottom: 8 }}>Total <b>{rm(round2(total))}</b></span>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => createInvoice(doId, { due_date: due, prices: Object.entries(price).map(([id, p]) => ({ item_id: Number(id), unit_price: p })) }))}>
          🧾 Issue invoice
        </button>
      </div>
      <Msg msg={msg} />
    </div>
  )
}

export function InvoiceActions({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  const [date, setDate] = useState(today())
  const [voiding, setVoiding] = useState(false)
  const [why, setWhy] = useState('')
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {voiding ? (
        <>
          <input className="mini" style={{ width: 180 }} placeholder="Why void?" value={why} onChange={e => setWhy(e.target.value)} />
          <button className="btn mini-btn" disabled={pending || !why.trim()} onClick={() => run(() => voidInvoice(id, why), () => setVoiding(false))}>Void it</button>
          <button className="btn ghost mini-btn" onClick={() => setVoiding(false)}>Keep</button>
        </>
      ) : (
        <>
          <input className="mini" type="date" style={{ width: 140 }} value={date} onChange={e => setDate(e.target.value)} aria-label="Paid on" />
          <button className="btn mini-btn" disabled={pending} onClick={() => run(() => markInvoicePaid(id, date))}>✓ Mark paid</button>
          <button className="btn ghost mini-btn" disabled={pending} onClick={() => setVoiding(true)}>Void</button>
        </>
      )}
      <Msg msg={msg} />
    </span>
  )
}

// ---- Outside clinics ----
export function CustomerForm({ c }: { c?: Customer }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({
    name: c?.name ?? '', reg_no: c?.reg_no ?? '', phone: c?.phone ?? '', email: c?.email ?? '', address: c?.address ?? '',
    markup_pct: String(c?.markup_pct ?? 5), active: c?.active ?? true, notes: c?.notes ?? '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const body = (
    <>
      <div style={row}>
        <Field label="Clinic name" grow><input className="mini" value={f.name} onChange={set('name')} /></Field>
        <Field label="Company reg. no."><input className="mini" value={f.reg_no} onChange={set('reg_no')} /></Field>
        <Field label="Markup %"><input className="mini" inputMode="decimal" style={{ width: 70 }} value={f.markup_pct} onChange={set('markup_pct')} /></Field>
      </div>
      <div style={{ ...row, marginTop: 8 }}>
        <Field label="Phone"><input className="mini" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="mini" value={f.email} onChange={set('email')} /></Field>
        <Field label="Address" grow><input className="mini" value={f.address} onChange={set('address')} /></Field>
      </div>
      <div style={{ ...row, marginTop: 8 }}>
        {c ? <label style={{ fontSize: 13 }}><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} /> Still buying from us</label> : null}
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => saveCustomer({ ...f, id: c?.id }), () => { if (!c) setF({ ...f, name: '', reg_no: '', phone: '', email: '', address: '' }) })}>{c ? 'Save' : 'Add clinic'}</button>
      </div>
      <Msg msg={msg} />
    </>
  )
  return c ? body : <Fold title="➕ Add an outside clinic">{body}</Fold>
}

// ---- Company details printed on POs, DOs and invoices ----
export function CompaniesForm({ companies, codes }: { companies: Companies; codes: string[] }) {
  const { msg, pending, run } = useSave()
  const [c, setC] = useState<Companies>(companies)
  const set = (code: string, k: string, v: string) => setC({ ...c, [code]: { ...(c[code] ?? {}), [k]: v } })
  return (
    <Fold title="🏢 Company details on documents">
      {codes.map(code => (
        <div key={code} style={{ borderTop: '1px solid var(--line)', paddingTop: 8, marginTop: 8 }}>
          <b style={{ fontSize: 13 }}>{BRANCHES.find(b => b.code === code)?.name ?? code}</b>
          <div style={{ ...row, marginTop: 4 }}>
            <Field label="Company name" grow><input className="mini" value={c[code]?.name ?? ''} onChange={e => set(code, 'name', e.target.value)} placeholder="e.g. … Sdn Bhd" /></Field>
            <Field label="Reg. no."><input className="mini" value={c[code]?.reg_no ?? ''} onChange={e => set(code, 'reg_no', e.target.value)} /></Field>
            <Field label="Phone"><input className="mini" value={c[code]?.phone ?? ''} onChange={e => set(code, 'phone', e.target.value)} /></Field>
          </div>
          <div style={{ ...row, marginTop: 4 }}>
            <Field label="Address" grow><input className="mini" value={c[code]?.address ?? ''} onChange={e => set(code, 'address', e.target.value)} /></Field>
            <Field label="Email"><input className="mini" value={c[code]?.email ?? ''} onChange={e => set(code, 'email', e.target.value)} /></Field>
            {code === 'HQ' ? <Field label="Bank (on invoices)" grow><input className="mini" value={c[code]?.bank ?? ''} onChange={e => set(code, 'bank', e.target.value)} placeholder="Bank · account name · account no." /></Field> : null}
          </div>
        </div>
      ))}
      <div style={{ ...row, marginTop: 10 }}>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => saveCompanies(c))}>Save details</button>
      </div>
      <Msg msg={msg} />
    </Fold>
  )
}
