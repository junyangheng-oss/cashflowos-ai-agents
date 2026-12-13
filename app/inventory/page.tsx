// 👉 The Inventory tab: stock per branch + HQ store, usage log, stock counts,
// purchase orders, expiry and equipment servicing. Admins always see it; other
// roles only if the Admin tab switches Inventory on, and then only their branch.
import Link from 'next/link'
import Stat from '@/app/_components/Stat'
import { requireTab } from '@/lib/auth'
import { BRANCHES, branchName } from '@/lib/access'
import { rm } from '@/lib/records'
import { alerts, carries, daysTo, getInv, minFor, myToday, nextExpiry, onHand, stockState, type Item } from '@/lib/inventory'
import { internalCode } from '@/lib/gs1'
import { EXPIRY_WARN_DAYS, INV_CATEGORIES, MOVE_LABEL, PO_STATUS, catLabel, poNo } from '@/lib/inv-types'
import { AssetForm, CountForm, Fold, ItemForm, LevelInput, PoActions, PoForm, ReceiveForm, ServicedButton, SupplierForm, TransferForm, UseForm, type ItemOpt } from './Forms'

export const dynamic = 'force-dynamic'

const SECTIONS = [
  { key: 'stock', label: '📦 Stock' },
  { key: 'log', label: '✋ Usage log' },
  { key: 'expiry', label: '⏳ Expiry' },
  { key: 'orders', label: '🛒 Supplier POs' },
  { key: 'count', label: '🧮 Stock count' },
  { key: 'items', label: '🗂 Items & suppliers' },
  { key: 'equipment', label: '🦷 Equipment' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

const shortName = (code: string) => (code === 'HQ' ? 'HQ store' : branchName(code).replace(/ \(.*\)$/, ''))
const statePill = (qty: number, min: number) => {
  const s = stockState(qty, min)
  return s === 'out' ? <span className="pill expired">out</span> : s === 'low' ? <span className="pill pending">low</span> : null
}
const expiryPill = (d: string | null) => {
  const n = daysTo(d)
  if (n == null) return '—'
  if (n < 0) return <span className="pill expired">expired {-n}d ago</span>
  if (n <= 30) return <span className="pill overdue">{d} · {n}d</span>
  if (n <= EXPIRY_WARN_DAYS) return <span className="pill pending">{d} · {n}d</span>
  return <span style={{ color: 'var(--ink-soft)' }}>{d}</span>
}
const when = (iso: string) => new Date(iso).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const fmt = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(2))

export default async function Inventory({ searchParams }: { searchParams: Promise<{ s?: string; b?: string; c?: string; low?: string; q?: string; edit?: string }> }) {
  const { viewer, level } = await requireTab('inventory')
  const canEdit = level === 'edit'
  const canApprove = viewer.isAdmin || viewer.canApprove
  // Only HQ buys from suppliers; branches order from HQ (/inventory/orders).
  const isHqViewer = viewer.allBranches || viewer.branch === 'HQ'
  const sp = await searchParams
  const section: SectionKey = (SECTIONS.find(x => x.key === sp.s)?.key ?? 'stock') as SectionKey

  const data = await getInv()
  const myBranches = viewer.allBranches ? BRANCHES.map(b => b.code as string) : [viewer.branch]
  const pick = sp.b && myBranches.includes(sp.b) ? sp.b : null
  const branch = pick ?? (viewer.allBranches ? null : viewer.branch) // null = all-branch overview
  const workBranch = branch ?? (viewer.allBranches ? 'HQ' : viewer.branch)
  const cat = INV_CATEGORIES.some(c => c.key === sp.c) ? sp.c! : null

  const items = data.items.filter(i => i.active)
  const itemById = new Map(data.items.map(i => [i.id, i]))
  const supplierById = new Map(data.suppliers.map(s => [s.id, s]))
  const itemOpts: ItemOpt[] = items.map(i => ({ id: i.id, name: i.name, unit: i.unit, category: i.category, track_expiry: i.track_expiry, cost: i.cost, sku: i.sku }))
  const scope = branch ? [branch] : myBranches
  const a = alerts(data, scope)
  const expired = a.expiring.filter(b => (daysTo(b.expiry) ?? 0) < 0)
  const stockValue = data.batches.filter(b => scope.includes(b.branch)).reduce((s, b) => s + b.qty * (itemById.get(b.item_id)?.cost ?? 0), 0)
  const moves = data.moves.filter(m => scope.includes(m.branch))
  const pos = data.pos.filter(p => scope.includes(p.branch))
  const assets = data.assets.filter(x => scope.includes(x.branch))
  // Search + a page limit keep the screen light now that there are 1,000+ items.
  const LIMIT = 100
  const qWords = (sp.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (i: Item) => qWords.every(w => i.name.toLowerCase().includes(w) || (i.sku ?? '').toLowerCase().includes(w) || i.barcodes.some(b => b.toLowerCase().includes(w)))
  const shown = items.filter(i => (!cat || i.category === cat) && matches(i))
  const supplierOpts = data.suppliers.map(s => ({ id: s.id, name: s.name }))
  const levelCount = new Map<number, number>()
  for (const l of data.levels) levelCount.set(l.item_id, (levelCount.get(l.item_id) ?? 0) + 1)
  const editItem = canEdit && sp.edit ? data.items.find(i => i.id === Number(sp.edit)) : undefined

  const link = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams()
    const cur: Record<string, string | null> = { s: section, b: pick, c: cat, q: sp.q ?? null, ...patch }
    for (const [k, v] of Object.entries(cur)) if (v) q.set(k, v)
    return `/inventory?${q.toString()}`
  }
  const today = myToday()
  const searchBox = (
    <form method="get" action="/inventory" style={{ display: 'flex', gap: 6, margin: '10px 0', alignItems: 'center' }}>
      <input type="hidden" name="s" value={section} />
      {pick ? <input type="hidden" name="b" value={pick} /> : null}
      {cat ? <input type="hidden" name="c" value={cat} /> : null}
      <input className="mini" name="q" defaultValue={sp.q ?? ''} placeholder="🔍 Search item name or code…" style={{ flex: 1, minWidth: 0 }} />
      <button className="btn mini-btn" type="submit">Search</button>
      {sp.q ? <Link href={link({ q: null })} className="pill" style={{ textDecoration: 'none' }}>Clear</Link> : null}
    </form>
  )
  const moreNote = (n: number) => (n > LIMIT ? <p className="cap" style={{ margin: '8px 0' }}>Showing the first {LIMIT} of {n} items. Search or pick a type to find others.</p> : null)

  const lowHqHere = alerts(data, ['HQ']).low.filter(l => l.branch === 'HQ').map(l => ({ item_id: l.item.id, qty: Math.max(1, Math.ceil(l.min * 2 - l.qty)) }))

  return (
    <>
      <h1 className="ph">Inventory 📦</h1>
      <p className="cap">Clinic consumables, medicines, products and equipment{viewer.allBranches ? ' — all branches + HQ store' : ` — ${branchName(viewer.branch)}`}.</p>

      {data.sample ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview</b> with made-up SAMPLE stock. Nothing is saved until you approve go-live; after that you start with an empty list and add your own items.
        </div>
      ) : null}

      <div className="grid">
        <Stat label="Low / out of stock" value={a.low.length} yes={a.low.length > 0} href={link({ s: 'stock', low: '1' })} />
        <Stat label={`Expiring ≤${EXPIRY_WARN_DAYS} days`} value={a.expiring.length - expired.length} yes={a.expiring.length - expired.length > 0} href={link({ s: 'expiry' })} />
        <Stat label="Expired, still on shelf" value={expired.length} yes={expired.length > 0} href={link({ s: 'expiry' })} />
        <Stat label="POs waiting approval" value={a.poWaiting.length} yes={a.poWaiting.length > 0} href={link({ s: 'orders' })} />
        <Stat label="Stock value (at cost)" value={rm(Math.round(stockValue * 100) / 100)} />
        <Stat label="Equipment service due ≤30d" value={a.serviceDue.length} yes={a.serviceDue.length > 0} href={link({ s: 'equipment' })} />
      </div>

      <Link href={`/inventory/scan${pick ? `?b=${pick}` : ''}`} className="btn" style={{ textDecoration: 'none', display: 'inline-block', marginTop: 4 }}>📷 Scan barcode — stock in / out</Link>{' '}
      <Link href="/inventory/labels" className="btn ghost" style={{ textDecoration: 'none', display: 'inline-block', marginTop: 4 }}>🏷 Print barcode labels</Link>{' '}
      <Link href="/inventory/orders" className="btn ghost" style={{ textDecoration: 'none', display: 'inline-block', marginTop: 4 }}>🏬 {isHqViewer ? 'HQ orders, DOs & invoices' : 'Order from HQ'}</Link>

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '18px 0 6px' }}>
        {SECTIONS.map(x => (
          <Link key={x.key} href={link({ s: x.key, low: null })} className={`btn ${section === x.key ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none' }}>{x.label}</Link>
        ))}
      </nav>

      {viewer.allBranches && section !== 'items' ? (
        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
          {section !== 'count' ? <Link href={link({ b: null })} className={`pill ${!pick ? 'active' : ''}`} style={{ textDecoration: 'none' }}>All branches</Link> : null}
          {myBranches.map(b => (
            <Link key={b} href={link({ b })} className={`pill ${(pick ?? (section === 'count' ? 'HQ' : null)) === b ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{shortName(b)}</Link>
          ))}
        </nav>
      ) : null}

      {/* ---------------- STOCK ---------------- */}
      {section === 'stock' ? (
        <>
          <UseForm items={itemOpts} branches={myBranches} branch={workBranch} canWriteOff={canEdit} />
          {canEdit ? <ReceiveForm items={itemOpts} branches={myBranches} branch={workBranch} /> : null}
          {canEdit && myBranches.length > 1 ? <TransferForm items={itemOpts} branches={myBranches} /> : null}

          <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '14px 0 6px' }}>
            <Link href={link({ c: null })} className={`pill ${!cat ? 'active' : ''}`} style={{ textDecoration: 'none' }}>All types</Link>
            {INV_CATEGORIES.map(c => <Link key={c.key} href={link({ c: c.key })} className={`pill ${cat === c.key ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{c.ico} {c.label}</Link>)}
            <Link href={sp.low ? link({ low: null }) : link({ low: '1' })} className={`pill ${sp.low ? 'pending' : ''}`} style={{ textDecoration: 'none' }}>⚠️ Low only</Link>
          </nav>

          {searchBox}
          {moreNote(shown.length)}
          {shown.length === 0 ? <div className="empty">{qWords.length ? 'No item matches that search.' : 'No items yet. Add them under 🗂 Items & suppliers.'}</div> : branch == null ? (
            // All-branch overview: one row per item, one column per branch.
            <table className="tbl">
              <thead><tr><th>Item</th>{myBranches.map(b => <th key={b}>{shortName(b)}</th>)}<th>Total</th></tr></thead>
              <tbody>
                {shown
                  .filter(i => !sp.low || myBranches.some(b => { const m = minFor(data.levels, i, b); return m > 0 && carries(data, i.id, b) && onHand(data.batches, i.id, b) <= m }))
                  .slice(0, LIMIT)
                  .map(i => (
                    <tr key={i.id}>
                      <td data-label="Item">{i.name} <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}>{i.unit}</span></td>
                      {myBranches.map(b => {
                        const q = onHand(data.batches, i.id, b)
                        const m = minFor(data.levels, i, b)
                        if (!q && !carries(data, i.id, b)) return <td key={b} data-label={shortName(b)} style={{ color: 'var(--ink-soft)' }}>—</td>
                        return <td key={b} data-label={shortName(b)}>{fmt(q)} {statePill(q, m)}</td>
                      })}
                      <td data-label="Total"><b>{fmt(myBranches.reduce((s, b) => s + onHand(data.batches, i.id, b), 0))}</b></td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <table className="tbl">
              <thead><tr><th>Item</th><th>Type</th><th>On hand</th><th>Low at</th><th>Next expiry</th><th>Supplier</th></tr></thead>
              <tbody>
                {shown
                  .map(i => ({ i, q: onHand(data.batches, i.id, branch), m: minFor(data.levels, i, branch) }))
                  .filter(r => !sp.low || (r.m > 0 && r.q <= r.m && carries(data, r.i.id, branch)))
                  .sort((x, y) => Number(stockState(y.q, y.m) !== 'ok') - Number(stockState(x.q, x.m) !== 'ok') || x.i.name.localeCompare(y.i.name))
                  .slice(0, LIMIT)
                  .map(({ i, q, m }) => (
                    <tr key={i.id}>
                      <td data-label="Item">{i.name}</td>
                      <td data-label="Type">{catLabel(i.category)}</td>
                      <td data-label="On hand"><b>{fmt(q)}</b> {i.unit} {q || carries(data, i.id, branch) ? statePill(q, m) : null}</td>
                      <td data-label="Low at">{m || '—'}</td>
                      <td data-label="Next expiry">{i.track_expiry ? expiryPill(nextExpiry(data.batches, i.id, branch)) : '—'}</td>
                      <td data-label="Supplier">{supplierById.get(i.supplier_id ?? -1)?.name ?? '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}

      {/* ---------------- USAGE LOG ---------------- */}
      {section === 'log' ? (
        <>
          <UseForm items={itemOpts} branches={myBranches} branch={workBranch} canWriteOff={canEdit} />
          {(() => {
            const month = today.slice(0, 7)
            const thisMonth = moves.filter(m => m.created_at.slice(0, 7) === month && (m.kind === 'use' || m.kind === 'sell' || m.kind === 'write_off'))
            const byItem = new Map<number, { use: number; sell: number; off: number; cost: number; sales: number }>()
            for (const m of thisMonth) {
              const it = itemById.get(m.item_id)
              const r = byItem.get(m.item_id) ?? { use: 0, sell: 0, off: 0, cost: 0, sales: 0 }
              const q = -m.qty
              if (m.kind === 'use') r.use += q; else if (m.kind === 'sell') { r.sell += q; r.sales += q * (it?.price ?? 0) } else r.off += q
              r.cost += q * (it?.cost ?? 0)
              byItem.set(m.item_id, r)
            }
            const rows = Array.from(byItem.entries()).sort((x, y) => y[1].cost - x[1].cost)
            return rows.length ? (
              <>
                <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>This month so far</h2>
                <table className="tbl">
                  <thead><tr><th>Item</th><th>Used</th><th>Sold</th><th>Written off</th><th>Cost</th><th>Sales</th></tr></thead>
                  <tbody>
                    {rows.map(([id, r]) => (
                      <tr key={id}>
                        <td data-label="Item">{itemById.get(id)?.name}</td>
                        <td data-label="Used">{fmt(r.use) === '0' ? '—' : fmt(r.use)}</td>
                        <td data-label="Sold">{fmt(r.sell) === '0' ? '—' : fmt(r.sell)}</td>
                        <td data-label="Written off">{fmt(r.off) === '0' ? '—' : fmt(r.off)}</td>
                        <td data-label="Cost">{rm(Math.round(r.cost * 100) / 100)}</td>
                        <td data-label="Sales">{r.sales ? rm(Math.round(r.sales * 100) / 100) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null
          })()}
          <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>Every movement (last 4 months)</h2>
          {moves.length === 0 ? <div className="empty">Nothing recorded yet.</div> : (
            <table className="tbl">
              <thead><tr><th>When</th><th>Item</th><th>Branch</th><th>What</th><th>Qty</th><th>By</th><th>Note</th></tr></thead>
              <tbody>
                {moves.slice(0, 300).map(m => (
                  <tr key={m.id}>
                    <td data-label="When">{when(m.created_at)}</td>
                    <td data-label="Item">{itemById.get(m.item_id)?.name ?? '—'}</td>
                    <td data-label="Branch">{shortName(m.branch)}</td>
                    <td data-label="What">{MOVE_LABEL[m.kind] ?? m.kind}{m.ref ? <span style={{ color: 'var(--ink-soft)' }}> · {m.ref}</span> : null}</td>
                    <td data-label="Qty" style={{ color: m.qty < 0 ? 'var(--rust)' : 'var(--sage, #2E5A40)', fontWeight: 600 }}>{m.qty > 0 ? '+' : ''}{fmt(m.qty)}</td>
                    <td data-label="By">{m.by_name ?? '—'}</td>
                    <td data-label="Note">{m.note ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}

      {/* ---------------- EXPIRY ---------------- */}
      {section === 'expiry' ? (
        <>
          <p className="cap">Batches expiring within {EXPIRY_WARN_DAYS} days, soonest first. Use these first, move them to a busier branch, or write them off from 📦 Stock.</p>
          {a.expiring.length === 0 ? <div className="empty">Nothing expiring in the next {EXPIRY_WARN_DAYS} days. 🎉</div> : (
            <table className="tbl">
              <thead><tr><th>Item</th><th>Branch</th><th>Batch</th><th>Qty</th><th>Expiry</th><th>Value</th></tr></thead>
              <tbody>
                {a.expiring.map(b => {
                  const it = itemById.get(b.item_id)
                  return (
                    <tr key={b.id}>
                      <td data-label="Item">{it?.name}</td>
                      <td data-label="Branch">{shortName(b.branch)}</td>
                      <td data-label="Batch">{b.batch_no ?? '—'}</td>
                      <td data-label="Qty">{fmt(b.qty)} {it?.unit}</td>
                      <td data-label="Expiry">{expiryPill(b.expiry)}</td>
                      <td data-label="Value">{rm(Math.round(b.qty * (it?.cost ?? 0) * 100) / 100)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </>
      ) : null}

      {/* ---------------- PURCHASE ORDERS ---------------- */}
      {section === 'orders' ? (
        <>
          {isHqViewer ? (
            <PoForm key="po-HQ" items={itemOpts} suppliers={data.suppliers.map(s => ({ id: s.id, name: s.name }))} branches={['HQ']} branch="HQ" prefill={sp.low ? lowHqHere : undefined} />
          ) : (
            <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }}>
              Branches order supplies from HQ, and HQ buys from suppliers. <Link href="/inventory/orders" className="btn mini-btn" style={{ textDecoration: 'none', marginLeft: 6 }}>🏬 Order from HQ</Link>
            </div>
          )}
          {isHqViewer && !sp.low && lowHqHere.length ? (
            <p className="rowedit-msg">⚠️ {lowHqHere.length} item{lowHqHere.length === 1 ? ' is' : 's are'} low at the HQ store — <Link href={link({ low: '1' })}>start a PO with them filled in</Link>.</p>
          ) : null}
          {pos.length === 0 ? <div className="empty">No purchase orders yet.</div> : pos.map(p => {
            const st = PO_STATUS[p.status] ?? { label: p.status, pill: '' }
            const lines = p.lines.map(l => {
              const it = itemById.get(l.item_id)
              return { item_id: l.item_id, name: it?.name ?? `Item ${l.item_id}`, unit: it?.unit ?? '', qty: l.qty, received: l.received ?? 0, track_expiry: !!it?.track_expiry, unit_cost: l.unit_cost }
            })
            const open = p.status === 'pending' || p.status === 'approved' || p.status === 'ordered'
            return (
              <details key={p.id} open={(open && pos.length < 6) || undefined} style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '10px 0' }}>
                <summary style={{ cursor: 'pointer' }}>
                  <b>{poNo(p.id)}</b> · {supplierById.get(p.supplier_id ?? -1)?.name ?? 'No supplier'} → {shortName(p.branch)} · <b>{rm(p.total)}</b>{' '}
                  <span className={`pill ${st.pill}`}>{st.label}</span>
                  <span style={{ color: 'var(--ink-soft)', fontSize: 13 }}> · by {p.requested_by ?? '—'}, {when(p.created_at)}{p.approved_by ? ` · OK'd by ${p.approved_by}` : ''}</span>
                </summary>
                <table className="tbl" style={{ marginTop: 10 }}>
                  <thead><tr><th>Item</th><th>Qty</th><th>Cost / unit</th><th>Line total</th><th>Received</th></tr></thead>
                  <tbody>
                    {lines.map(l => (
                      <tr key={l.item_id}>
                        <td data-label="Item">{l.name}</td>
                        <td data-label="Qty">{fmt(l.qty)} {l.unit}</td>
                        <td data-label="Cost / unit">{rm(l.unit_cost)}</td>
                        <td data-label="Line total">{rm(Math.round(l.qty * l.unit_cost * 100) / 100)}</td>
                        <td data-label="Received">{l.received ? `${fmt(l.received)} / ${fmt(l.qty)}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {p.notes ? <p className="rowedit-msg">📝 {p.notes}</p> : null}
                {open ? <div style={{ marginTop: 10 }}><PoActions id={p.id} status={p.status} canApprove={canApprove} canEdit={canEdit} lines={lines} /></div> : null}
              </details>
            )
          })}
        </>
      ) : null}

      {/* ---------------- STOCK COUNT ---------------- */}
      {section === 'count' ? (
        <>
          <p className="cap">Monthly shelf count for <b>{shortName(workBranch)}</b>. Type what is physically there; the system is corrected and the difference logged.</p>
          {items.length === 0 ? <div className="empty">No items yet.</div> : (
            <CountForm key={workBranch} branch={workBranch}
              rows={items
                .filter(i => !cat || i.category === cat)
                .map(i => ({ item_id: i.id, name: i.name, unit: i.unit, category: i.category, qty: onHand(data.batches, i.id, workBranch) }))} />
          )}
        </>
      ) : null}

      {/* ---------------- ITEMS & SUPPLIERS ---------------- */}
      {section === 'items' ? (
        <>
          {canEdit ? <ItemForm suppliers={supplierOpts} /> : null}
          {editItem ? (
            <div id="edit" style={{ border: '2px solid var(--line)', borderRadius: 13, padding: 12, margin: '12px 0', background: 'var(--card)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <b>✏️ {editItem.name}</b>
                <Link href={link({ edit: null })}>Close ✕</Link>
              </div>
              <ItemForm key={editItem.id} item={editItem} suppliers={supplierOpts} />
              <div style={{ marginTop: 10, fontSize: 13 }}>
                <b>Low at, per branch</b> <span style={{ color: 'var(--ink-soft)' }}>(blank = default {editItem.min_qty || 0})</span>
                {myBranches.map(b => (
                  <div key={b} style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}>
                    <span style={{ width: 90 }}>{shortName(b)}</span>
                    <LevelInput itemId={editItem.id} branch={b} value={data.levels.find(l => l.item_id === editItem.id && l.branch === b)?.min_qty ?? null} fallback={editItem.min_qty} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '14px 0 6px' }}>
            <Link href={link({ c: null })} className={`pill ${!cat ? 'active' : ''}`} style={{ textDecoration: 'none' }}>All types</Link>
            {INV_CATEGORIES.map(c => <Link key={c.key} href={link({ c: c.key })} className={`pill ${cat === c.key ? 'active' : ''}`} style={{ textDecoration: 'none' }}>{c.ico} {c.label}</Link>)}
          </nav>
          {searchBox}
          {(() => {
            const list = data.items.filter(i => (!cat || i.category === cat) && matches(i))
            const page = list.slice(0, LIMIT)
            return (
              <>
                <p className="cap" style={{ margin: '8px 0' }}>
                  {list.length} item{list.length === 1 ? '' : 's'}{list.length > LIMIT ? ` — showing the first ${LIMIT}. Search or pick a type to find others.` : ''}{canEdit ? ' Tap a name to edit it.' : ''}
                </p>
                {INV_CATEGORIES.map(c => {
                  const rows = page.filter(i => i.category === c.key)
                  if (!rows.length) return null
                  return (
                    <details key={c.key} open style={{ marginTop: 14 }}>
                      <summary style={{ cursor: 'pointer', padding: '8px 4px', fontSize: 16 }}><b>{c.ico} {c.label}</b> <span style={{ color: 'var(--ink-soft)', fontSize: 14 }}>{list.filter(i => i.category === c.key).length}</span></summary>
                      <table className="tbl">
                        <thead><tr><th>Item</th><th>Code</th><th>Unit</th><th>Cost</th><th>Price</th><th>Expiry</th><th>Low at</th></tr></thead>
                        <tbody>
                          {rows.map((i: Item) => (
                            <tr key={i.id} style={i.active ? undefined : { opacity: 0.5 }}>
                              <td data-label="Item">{canEdit ? <Link href={`${link({ edit: String(i.id) })}#edit`}>{i.name}</Link> : i.name}{i.active ? '' : ' (not in use)'}</td>
                              <td data-label="Code"><Link href={`/inventory/labels?ids=${i.id}`} title="Print a label"><code>{i.sku ?? internalCode(i.id)}</code></Link></td>
                              <td data-label="Unit">{i.unit}</td>
                              <td data-label="Cost">{i.cost != null ? rm(i.cost) : '—'}</td>
                              <td data-label="Price">{i.price != null ? rm(i.price) : '—'}</td>
                              <td data-label="Expiry">{i.track_expiry ? '✓' : '—'}</td>
                              <td data-label="Low at">{i.min_qty || '—'}{levelCount.get(i.id) ? <span className="rowedit-msg"> +{levelCount.get(i.id)} branch</span> : null}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  )
                })}
              </>
            )
          })()}
          {data.items.length === 0 ? <div className="empty">No items yet — add your first one above.</div> : null}

          <h2 style={{ margin: '24px 0 10px', fontSize: 17 }}>Suppliers</h2>
          {canEdit ? <SupplierForm /> : null}
          {data.suppliers.length === 0 ? <div className="empty">No suppliers yet.</div> : (
            <table className="tbl">
              <thead><tr><th>Supplier</th><th>Phone</th><th>Email</th><th>Items</th><th>Notes</th></tr></thead>
              <tbody>
                {data.suppliers.map(s => (
                  <tr key={s.id}>
                    <td data-label="Supplier">{s.name}</td>
                    <td data-label="Phone">{s.phone ?? '—'}</td>
                    <td data-label="Email">{s.email ?? '—'}</td>
                    <td data-label="Items">{data.items.filter(i => i.supplier_id === s.id).length}</td>
                    <td data-label="Notes">{s.notes ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}

      {/* ---------------- EQUIPMENT ---------------- */}
      {section === 'equipment' ? (
        <>
          {canEdit ? <AssetForm branches={myBranches} /> : null}
          {assets.length === 0 ? <div className="empty">No equipment recorded yet.</div> : (
            <table className="tbl">
              <thead><tr><th>Equipment</th><th>Branch</th><th>Serial</th><th>Bought</th><th>Cost</th><th>Next service</th><th>Status</th>{canEdit ? <th></th> : null}</tr></thead>
              <tbody>
                {assets
                  .sort((x, y) => (x.next_service ?? '9999') < (y.next_service ?? '9999') ? -1 : 1)
                  .map(x => (
                    <tr key={x.id} style={x.status === 'retired' ? { opacity: 0.5 } : undefined}>
                      <td data-label="Equipment">
                        {canEdit ? (
                          <details>
                            <summary style={{ cursor: 'pointer' }}>{x.name}</summary>
                            <AssetForm asset={x} branches={myBranches} />
                          </details>
                        ) : x.name}
                        {x.notes ? <div className="rowedit-msg">{x.notes}</div> : null}
                      </td>
                      <td data-label="Branch">{shortName(x.branch)}</td>
                      <td data-label="Serial">{x.serial ?? '—'}</td>
                      <td data-label="Bought">{x.purchased ?? '—'}</td>
                      <td data-label="Cost">{x.cost != null ? rm(x.cost) : '—'}</td>
                      <td data-label="Next service">{x.status === 'retired' ? '—' : expiryPill(x.next_service)}</td>
                      <td data-label="Status"><span className={`pill ${x.status === 'in use' ? 'active' : x.status === 'repair' ? 'overdue' : ''}`}>{x.status}</span></td>
                      {canEdit ? <td>{x.status !== 'retired' ? <ServicedButton id={x.id} /> : null}</td> : null}
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}

      {!canEdit ? (
        <Fold title="ℹ️ What can I do here?">
          <p className="rowedit-msg">Your role can record what you take out or sell, do the monthly stock count, and request a purchase order. Receiving deliveries, transfers and item changes are done by managers.</p>
        </Fold>
      ) : null}
    </>
  )
}
