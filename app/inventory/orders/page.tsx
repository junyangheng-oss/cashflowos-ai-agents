// HQ supply chain: branches order from HQ, HQ delivers (DO) and bills (invoice).
// HQ itself buys from suppliers under Inventory → Purchase orders.
import Link from 'next/link'
import Stat from '@/app/_components/Stat'
import { requireTab } from '@/lib/auth'
import { BRANCHES, branchName } from '@/lib/access'
import { getInv, onHand, type Item } from '@/lib/inventory'
import { getOrders } from '@/lib/inv-orders'
import {
  DEFAULT_MARKUP, DO_STATUS, INV_STATUS, ORDER_STATUS, doNo, invNo, orderNo,
  type Do, type Invoice, type Order,
} from '@/lib/inv-orders-types'
import type { ItemOpt } from '../Forms'
import { CancelOrder, CompaniesForm, CustomerForm, DoActions, DoForm, InvoiceActions, InvoiceForm, OrderForm } from './OrderForms'

export const dynamic = 'force-dynamic'

const HQ_SECTIONS = [
  { key: 'incoming', label: '📥 Orders to pack' },
  { key: 'dos', label: '🚚 Delivery orders' },
  { key: 'invoices', label: '🧾 Invoices' },
  { key: 'clinics', label: '🏥 Outside clinics' },
  { key: 'all', label: '🗂 All orders' },
] as const
const BRANCH_SECTIONS = [
  { key: 'order', label: '🛒 Order from HQ' },
  { key: 'deliveries', label: '🚚 Deliveries' },
  { key: 'invoices', label: '🧾 HQ invoices' },
] as const

const rm = (x: number) => `RM ${x.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (iso: string) => new Date(iso).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const shortName = (code: string | null) => branchName(code).replace(/ \(.*\)$/, '')
const pill = (map: Record<string, { label: string; pill: string }>, s: string) => <span className={`pill ${map[s]?.pill ?? ''}`}>{map[s]?.label ?? s}</span>
const myToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

export default async function HqOrders({ searchParams }: { searchParams: Promise<{ s?: string; b?: string }> }) {
  const { viewer, level } = await requireTab('inventory')
  const hq = level === 'edit' && (viewer.allBranches || viewer.branch === 'HQ')
  const sp = await searchParams
  const sections = hq ? HQ_SECTIONS : BRANCH_SECTIONS
  const section = (sections.find(x => x.key === sp.s) ?? sections[0]).key as string

  const [inv, od] = await Promise.all([getInv(), getOrders()])
  const itemById = new Map(inv.items.map(i => [i.id, i]))
  const hqStock: Record<number, number> = {}
  for (const b of inv.batches) if (b.branch === 'HQ') hqStock[b.item_id] = (hqStock[b.item_id] ?? 0) + b.qty
  const itemOpts: ItemOpt[] = inv.items.filter(i => i.active).map(i => ({ id: i.id, name: i.name, unit: i.unit, category: i.category, track_expiry: i.track_expiry, cost: i.cost, sku: i.sku }))
  const custById = new Map(od.customers.map(c => [c.id, c]))
  const myBranches = viewer.allBranches ? BRANCHES.map(b => b.code as string).filter(b => b !== 'HQ') : [viewer.branch]
  const pick = sp.b && myBranches.includes(sp.b) ? sp.b : null
  const mineB = (b: string | null) => !!b && (pick ? b === pick : myBranches.includes(b))
  // HQ sees everything; a branch sees only its own paperwork.
  const orders = od.orders.filter(o => (hq && !pick) || (o.buyer_type === 'branch' && mineB(o.branch)))
  const dos = od.dos.filter(d => (hq && !pick) || (d.buyer_type === 'branch' && mineB(d.branch)))
  const invoices = od.invoices.filter(x => (hq && !pick) || (x.buyer_type === 'branch' && mineB(x.branch)))
  const invByDo = new Map(od.invoices.filter(x => x.status !== 'void').map(x => [x.do_id, x]))
  const buyer = (x: { buyer_type: string; branch: string | null; customer_id: number | null }) =>
    x.buyer_type === 'branch' ? shortName(x.branch) : custById.get(x.customer_id ?? -1)?.name ?? 'Outside clinic'
  const name = (id: number) => itemById.get(id)?.name ?? `Item ${id}`
  const unit = (id: number) => itemById.get(id)?.unit ?? ''
  const link = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries({ s: section, b: pick, ...patch })) if (v) q.set(k, v)
    return `/inventory/orders?${q.toString()}`
  }
  const printLink = (k: string, id: number) => <Link href={`/inventory/orders/print?k=${k}&id=${id}`} target="_blank">🖨 Print</Link>

  const open = orders.filter(o => ['submitted', 'accepted', 'part_delivered'].includes(o.status))
  const packing = dos.filter(d => d.status === 'draft')
  const toBill = dos.filter(d => ['dispatched', 'received'].includes(d.status) && !invByDo.has(d.id))
  const unpaid = invoices.filter(x => x.status === 'unpaid')
  const overdue = unpaid.filter(x => x.due_date && x.due_date < myToday())
  const onTheWay = dos.filter(d => d.status === 'dispatched' && d.buyer_type === 'branch')

  const orderCard = (o: Order, withPack: boolean) => {
    const left = o.lines.map(l => ({ ...l, left: Math.max(0, l.qty - (l.delivered ?? 0)) }))
    return (
      <div key={o.id} style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 12, margin: '10px 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span><b>{orderNo(o)}</b> · {buyer(o)} {pill(ORDER_STATUS, o.status)}</span>
          <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{when(o.created_at)} · by {o.requested_by ?? '—'} · {printLink('order', o.id)}</span>
        </div>
        {o.notes ? <p style={{ fontSize: 13, margin: '4px 0' }}>📝 {o.notes}</p> : null}
        {o.hq_note ? <p style={{ fontSize: 13, margin: '4px 0' }}>HQ: {o.hq_note}</p> : null}
        {withPack ? (
          <DoForm key={`${o.id}-${left.map(l => l.left).join('-')}`} orderId={o.id} lines={left.filter(l => l.left > 0).map(l => ({ item_id: l.item_id, name: name(l.item_id), unit: unit(l.item_id), left: l.left, hq: hqStock[l.item_id] ?? 0 }))} />
        ) : (
          <table className="tbl" style={{ marginTop: 6 }}>
            <thead><tr><th>Item</th><th>Ordered</th><th>Sent</th></tr></thead>
            <tbody>{o.lines.map(l => <tr key={l.item_id}><td data-label="Item">{name(l.item_id)}</td><td data-label="Ordered">{l.qty} {unit(l.item_id)}</td><td data-label="Sent">{l.delivered ?? 0}</td></tr>)}</tbody>
          </table>
        )}
        {['submitted', 'accepted', 'part_delivered'].includes(o.status) && (hq || o.status === 'submitted') ? (
          <div style={{ marginTop: 6 }}><CancelOrder id={o.id} label={o.status === 'part_delivered' ? 'Close the rest' : 'Cancel order'} /></div>
        ) : null}
      </div>
    )
  }

  const doTable = (list: Do[], showBill: boolean) => list.length === 0 ? <div className="empty">Nothing here.</div> : (
    <>
      {list.map(d => {
        const bill = invByDo.get(d.id)
        const cust = custById.get(d.customer_id ?? -1)
        return (
          <div key={d.id} style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 12, margin: '10px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span><b>{doNo(d.id)}</b> · {buyer(d)} · for {orderNo({ id: d.order_id, buyer_type: d.buyer_type })} {pill(DO_STATUS, d.status)}{bill ? <> · <b>{invNo(bill.id)}</b> {pill(INV_STATUS, bill.status)}</> : null}</span>
              <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>
                {d.dispatched_at ? `sent ${when(d.dispatched_at)}` : `made ${when(d.created_at)}`}{d.received_at ? ` · received ${when(d.received_at)} by ${d.received_by}` : ''} · {printLink('do', d.id)}
              </span>
            </div>
            <table className="tbl" style={{ marginTop: 6 }}>
              <thead><tr><th>Item</th><th>Qty</th><th>Batch / expiry</th></tr></thead>
              <tbody>
                {d.lines.map(l => (
                  <tr key={l.item_id}>
                    <td data-label="Item">{name(l.item_id)}</td>
                    <td data-label="Qty">{l.qty} {unit(l.item_id)}</td>
                    <td data-label="Batch / expiry" style={{ fontSize: 12 }}>{(l.batches ?? []).map(b => `${b.batch_no ?? '—'}${b.expiry ? ` (exp ${b.expiry})` : ''} × ${b.qty}`).join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 6 }}><DoActions id={d.id} status={d.status} hq={hq} mine={d.buyer_type === 'branch' && myBranches.includes(d.branch ?? '')} /></div>
            {showBill && hq && !bill && ['dispatched', 'received'].includes(d.status) ? (
              <details open style={{ marginTop: 8 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>🧾 Bill this delivery</summary>
                <InvoiceForm doId={d.id} buyerType={d.buyer_type} markup={cust?.markup_pct ?? DEFAULT_MARKUP}
                  lines={d.lines.map(l => ({ item_id: l.item_id, name: name(l.item_id), unit: unit(l.item_id), qty: l.qty, cost: (itemById.get(l.item_id) as Item | undefined)?.cost ?? null }))} />
              </details>
            ) : null}
          </div>
        )
      })}
    </>
  )

  const invTable = (list: Invoice[]) => list.length === 0 ? <div className="empty">No invoices yet.</div> : (
    <table className="tbl">
      <thead><tr><th>Invoice</th><th>To</th><th>Issued</th><th>Due</th><th>Total</th><th>Status</th><th></th></tr></thead>
      <tbody>
        {list.map(x => (
          <tr key={x.id}>
            <td data-label="Invoice"><b>{invNo(x.id)}</b> <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{doNo(x.do_id)}</span></td>
            <td data-label="To">{buyer(x)}{x.buyer_type === 'customer' ? <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}> · +{x.markup_pct}%</span> : null}</td>
            <td data-label="Issued">{when(x.created_at)}</td>
            <td data-label="Due">{x.due_date ?? '—'}{x.status === 'unpaid' && x.due_date && x.due_date < myToday() ? <span className="pill overdue" style={{ marginLeft: 4 }}>overdue</span> : null}</td>
            <td data-label="Total"><b>{rm(x.total)}</b></td>
            <td data-label="Status">{pill(INV_STATUS, x.status)}{x.paid_at ? <span style={{ fontSize: 12 }}> {x.paid_at}</span> : null}</td>
            <td data-label="">{printLink('inv', x.id)} {hq && x.status === 'unpaid' ? <InvoiceActions id={x.id} /> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  return (
    <>
      <p className="cap"><Link href="/inventory">← Inventory</Link></p>
      <h1 className="ph">HQ orders 🏬</h1>
      <p className="cap">
        {hq
          ? 'Branches order from HQ. Pack each order into a delivery order (DO), dispatch it, then bill it. Branches pay cost; outside clinics pay cost + their markup. HQ buys from suppliers under Inventory → Supplier POs.'
          : `Order supplies from HQ for ${shortName(viewer.branch)}. HQ sends a delivery order; tap Received when it arrives and it goes into your stock.`}
      </p>

      {!od.ready ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview.</b> HQ ordering isn&apos;t switched on yet, so nothing can be saved here until go-live.
        </div>
      ) : null}

      <div className="grid">
        {hq ? (
          <>
            <Stat label="Orders to pack" value={open.length} yes={open.length > 0} href={link({ s: 'incoming' })} />
            <Stat label="DOs packing (not sent)" value={packing.length} yes={packing.length > 0} href={link({ s: 'dos' })} />
            <Stat label="Sent, not billed" value={toBill.length} yes={toBill.length > 0} href={link({ s: 'dos' })} />
            <Stat label="Unpaid invoices" value={rm(unpaid.reduce((s, x) => s + x.total, 0))} yes={unpaid.length > 0} href={link({ s: 'invoices' })} />
            <Stat label="Overdue" value={overdue.length} yes={overdue.length > 0} href={link({ s: 'invoices' })} />
          </>
        ) : (
          <>
            <Stat label="My orders open" value={open.length} yes={open.length > 0} href={link({ s: 'order' })} />
            <Stat label="On the way" value={onTheWay.length} yes={onTheWay.length > 0} href={link({ s: 'deliveries' })} />
            <Stat label="To pay HQ" value={rm(unpaid.reduce((s, x) => s + x.total, 0))} yes={unpaid.length > 0} href={link({ s: 'invoices' })} />
          </>
        )}
      </div>

      <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '14px 0 6px' }}>
        {sections.map(x => <Link key={x.key} href={link({ s: x.key })} className={`pill ${section === x.key ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{x.label}</Link>)}
      </nav>
      {hq || myBranches.length > 1 ? (
        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
          <Link href={link({ b: null })} className={`pill ${!pick ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{hq ? 'Everyone' : 'All my branches'}</Link>
          {myBranches.map(b => <Link key={b} href={link({ b })} className={`pill ${pick === b ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{shortName(b)}</Link>)}
        </nav>
      ) : null}

      {/* ---------- HQ ---------- */}
      {hq && section === 'incoming' ? (
        <>
          {open.length === 0 ? <div className="empty">No orders waiting. 🎉</div> : open.slice().reverse().map(o => orderCard(o, true))}
          {myBranches.length ? (
            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>➕ Place an order on behalf of a branch</summary>
              <OrderForm items={itemOpts} hqStock={hqStock} branches={myBranches} branch={pick ?? ''} />
            </details>
          ) : null}
        </>
      ) : null}
      {hq && section === 'dos' ? (
        <>
          <h2 style={{ margin: '14px 0 6px', fontSize: 17 }}>Packing — dispatch when it leaves HQ</h2>
          {doTable(packing, false)}
          <h2 style={{ margin: '18px 0 6px', fontSize: 17 }}>Sent — ready to bill</h2>
          {doTable(toBill, true)}
          <h2 style={{ margin: '18px 0 6px', fontSize: 17 }}>Earlier delivery orders</h2>
          {doTable(dos.filter(d => !packing.includes(d) && !toBill.includes(d)).slice(0, 50), false)}
        </>
      ) : null}
      {section === 'invoices' ? (
        <>
          <h2 style={{ margin: '14px 0 6px', fontSize: 17 }}>Unpaid</h2>
          {invTable(unpaid)}
          <h2 style={{ margin: '18px 0 6px', fontSize: 17 }}>Paid / void</h2>
          {invTable(invoices.filter(x => x.status !== 'unpaid').slice(0, 100))}
          <p className="cap" style={{ marginTop: 8 }}>
            Each invoice is also booked in Collection (HQ){hq ? ' and, for a branch, in that branch’s Expenditure' : ' and in your Expenditure'}, marked inter-company so group totals don’t count it twice.
          </p>
        </>
      ) : null}
      {hq && section === 'clinics' ? (
        <>
          <OrderForm items={itemOpts} hqStock={hqStock} customers={od.customers} />
          <CustomerForm />
          {od.customers.length === 0 ? <div className="empty">No outside clinics yet — add one above.</div> : (
            <table className="tbl">
              <thead><tr><th>Clinic</th><th>Markup</th><th>Contact</th><th>Unpaid</th></tr></thead>
              <tbody>
                {od.customers.map(c => (
                  <tr key={c.id} style={c.active ? undefined : { opacity: 0.5 }}>
                    <td data-label="Clinic">
                      <details><summary style={{ cursor: 'pointer' }}>{c.name}{c.active ? '' : ' (stopped)'}</summary><CustomerForm c={c} /></details>
                    </td>
                    <td data-label="Markup">+{c.markup_pct}%</td>
                    <td data-label="Contact" style={{ fontSize: 13 }}>{[c.phone, c.email].filter(Boolean).join(' · ') || '—'}</td>
                    <td data-label="Unpaid">{rm(od.invoices.filter(x => x.customer_id === c.id && x.status === 'unpaid').reduce((s, x) => s + x.total, 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <CompaniesForm companies={od.companies} codes={BRANCHES.map(b => b.code as string)} />
        </>
      ) : null}
      {hq && section === 'all' ? (orders.length === 0 ? <div className="empty">No orders yet.</div> : orders.slice(0, 100).map(o => orderCard(o, false))) : null}

      {/* ---------- Branch ---------- */}
      {!hq && section === 'order' ? (
        <>
          <OrderForm items={itemOpts} hqStock={hqStock} branches={myBranches} branch={pick ?? (myBranches.length === 1 ? myBranches[0] : '')} />
          <h2 style={{ margin: '18px 0 6px', fontSize: 17 }}>My orders</h2>
          {orders.length === 0 ? <div className="empty">No orders yet.</div> : orders.slice(0, 50).map(o => orderCard(o, false))}
        </>
      ) : null}
      {!hq && section === 'deliveries' ? doTable(dos.filter(d => d.status !== 'cancelled' && d.status !== 'draft').slice(0, 60), false) : null}
    </>
  )
}
