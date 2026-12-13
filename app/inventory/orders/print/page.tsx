// Printable purchase order (to HQ), delivery order and invoice. A4, prints only the document.
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireTab } from '@/lib/auth'
import { branchName } from '@/lib/access'
import { getInv } from '@/lib/inventory'
import { getOrders } from '@/lib/inv-orders'
import { doNo, invNo, orderNo, type Company } from '@/lib/inv-orders-types'
import PrintButton from './PrintButton'

export const dynamic = 'force-dynamic'

const rm = (x: number) => x.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' }) : '—')

export default async function PrintDoc({ searchParams }: { searchParams: Promise<{ k?: string; id?: string }> }) {
  const { viewer, level } = await requireTab('inventory')
  const hq = level === 'edit' && (viewer.allBranches || viewer.branch === 'HQ')
  const sp = await searchParams
  const id = Number(sp.id)
  const [inv, od] = await Promise.all([getInv(), getOrders()])
  const item = (i: number) => inv.items.find(x => x.id === i)

  const doc =
    sp.k === 'order' ? od.orders.find(o => o.id === id) :
    sp.k === 'do' ? od.dos.find(d => d.id === id) :
    sp.k === 'inv' ? od.invoices.find(x => x.id === id) : undefined
  if (!doc) notFound()
  // Branch staff may only print their own branch's paperwork.
  const allowed = hq || (doc.buyer_type === 'branch' && (viewer.allBranches || doc.branch === viewer.branch))
  if (!allowed) notFound()

  const hqCo: Company = { name: 'Smileage Dental (HQ)', ...(od.companies.HQ ?? {}) }
  const cust = od.customers.find(c => c.id === doc.customer_id)
  const buyerCo: Company = doc.buyer_type === 'branch'
    ? { name: branchName(doc.branch), ...(od.companies[doc.branch ?? ''] ?? {}) }
    : { name: cust?.name, reg_no: cust?.reg_no ?? undefined, address: cust?.address ?? undefined, phone: cust?.phone ?? undefined, email: cust?.email ?? undefined }
  const party = (c: Company) => (
    <div style={{ fontSize: 12, lineHeight: 1.5 }}>
      <b style={{ fontSize: 13 }}>{c.name || '—'}</b>{c.reg_no ? <> ({c.reg_no})</> : null}
      {c.address ? <div>{c.address}</div> : null}
      {c.phone || c.email ? <div>{[c.phone, c.email].filter(Boolean).join(' · ')}</div> : null}
    </div>
  )

  let title = '', no = '', from: Company = hqCo, to: Company = buyerCo, dateLabel = 'Date', date = doc.created_at
  let head: string[] = [], rows: (string | number)[][] = [], total: number | null = null
  const extra: [string, string][] = []
  if (sp.k === 'order') {
    const o = od.orders.find(x => x.id === id)!
    title = 'PURCHASE ORDER'; no = orderNo(o); from = buyerCo; to = hqCo
    head = ['#', 'Item', 'Code', 'Qty', 'Unit']
    rows = o.lines.map((l, i) => [i + 1, item(l.item_id)?.name ?? '', item(l.item_id)?.sku ?? '', l.qty, item(l.item_id)?.unit ?? ''])
    extra.push(['Requested by', o.requested_by ?? '—'])
    if (o.notes) extra.push(['Note', o.notes])
  } else if (sp.k === 'do') {
    const d = od.dos.find(x => x.id === id)!
    title = 'DELIVERY ORDER'; no = doNo(d.id); date = d.dispatched_at ?? d.created_at; dateLabel = d.dispatched_at ? 'Dispatched' : 'Date'
    head = ['#', 'Item', 'Code', 'Qty', 'Unit', 'Batch / expiry']
    rows = d.lines.map((l, i) => [i + 1, item(l.item_id)?.name ?? '', item(l.item_id)?.sku ?? '', l.qty, item(l.item_id)?.unit ?? '',
      (l.batches ?? []).map(b => `${b.batch_no ?? '—'}${b.expiry ? ` exp ${b.expiry}` : ''} ×${b.qty}`).join(', ')])
    extra.push(['For order', orderNo({ id: d.order_id, buyer_type: d.buyer_type })])
    if (d.notes) extra.push(['Note', d.notes])
  } else {
    const x = od.invoices.find(v => v.id === id)!
    title = 'INVOICE'; no = invNo(x.id)
    head = ['#', 'Item', 'Qty', 'Unit', 'Unit price (RM)', 'Amount (RM)']
    rows = x.lines.map((l, i) => [i + 1, l.name, l.qty, l.unit, rm(l.unit_price), rm(l.qty * l.unit_price)])
    total = x.total
    extra.push(['Delivery order', doNo(x.do_id)], ['Due date', day(x.due_date)])
    if (x.status !== 'unpaid') extra.push(['Status', x.status === 'paid' ? `PAID ${x.paid_at ?? ''}` : 'VOID'])
    if (x.notes) extra.push(['Note', x.notes])
  }

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          body * { visibility: hidden; }
          .doc, .doc * { visibility: visible; }
          .doc { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: 0 !important; }
          .noprint { display: none !important; }
        }
        .doc table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .doc th, .doc td { border-bottom: 1px solid #ccc; padding: 5px 6px; text-align: left; vertical-align: top; }
        .doc th { background: #f3f3f3; }
      `}</style>
      <p className="cap noprint"><Link href="/inventory/orders">← HQ orders</Link></p>
      <div className="noprint" style={{ margin: '8px 0' }}><PrintButton /></div>
      <div className="doc" style={{ background: '#fff', color: '#111', maxWidth: 800, padding: 28, border: '1px solid var(--line)', borderRadius: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 20 }}>
          {party(from)}
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: 1 }}>{title}</div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{no}</div>
            <div style={{ fontSize: 12 }}>{dateLabel}: {day(date)}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 30, margin: '18px 0 12px' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, color: '#666', textTransform: 'uppercase' }}>{sp.k === 'order' ? 'To (supplier)' : sp.k === 'do' ? 'Deliver to' : 'Bill to'}</div>
            {party(to)}
          </div>
          <div style={{ flex: 1, fontSize: 12 }}>
            {extra.map(([k, v]) => <div key={k}><span style={{ color: '#666' }}>{k}:</span> {v}</div>)}
          </div>
        </div>
        <table>
          <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
        {total != null ? <div style={{ textAlign: 'right', fontSize: 15, fontWeight: 700, marginTop: 10 }}>Total: RM {rm(total)}</div> : null}
        {sp.k === 'inv' && hqCo.bank ? <div style={{ fontSize: 12, marginTop: 14 }}><b>Payment to:</b> {hqCo.bank}</div> : null}
        {sp.k === 'do' ? (
          <div style={{ display: 'flex', gap: 40, marginTop: 50, fontSize: 12 }}>
            <div style={{ flex: 1, borderTop: '1px solid #333', paddingTop: 4 }}>Issued by (HQ)</div>
            <div style={{ flex: 1, borderTop: '1px solid #333', paddingTop: 4 }}>Received by — name, date &amp; chop</div>
          </div>
        ) : null}
        {sp.k === 'inv' ? <div style={{ fontSize: 11, color: '#666', marginTop: 24 }}>This is a computer-generated invoice.</div> : null}
      </div>
    </>
  )
}
