// 👉 This is your Collection tab — money coming IN. Safe to edit the columns/labels.
// It reads the ONE `records` table, filtered to category='cash_in'. Copy this file's
// shape when you add your own money tab.
import { getRecords, rm, m, todayISO } from '@/lib/records'
import Empty from '@/app/_components/Empty'
import Stat from '@/app/_components/Stat'
import RowEdit from '@/app/_components/RowEdit'
import { requireTab, scopeRows } from '@/lib/auth'
import { BRANCHES } from '@/lib/access'
import type { Rec } from '@/lib/records'

const sumOf = (rows: Rec[]) => rows.reduce((s, r) => s + Number(r.amount || 0), 0)
// "2026-11-30" -> "2026-11"; rows without a date go in their own group at the end.
const monthKey = (r: Rec) => (r.due_date || '').slice(0, 7) || 'none'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (k: string) => (k === 'none' ? 'No date' : `${MONTHS[Number(k.slice(5, 7)) - 1] ?? k.slice(5, 7)} ${k.slice(0, 4)}`)

export const dynamic = 'force-dynamic'

// A cash-in row counts as "waiting" (not yet in the bank) if its status is one of
// these. Anything else (paid/received) is money that already landed.
const WAITING = ['waiting', 'unpaid', 'overdue', 'pending']

export default async function CashIn() {
  const { viewer, level } = await requireTab('cash_in')
  const canEdit = level === 'edit'
  const all = scopeRows(viewer, await getRecords())
  const rows = all.filter(r => r.category === 'cash_in')

  const isWaiting = (r: (typeof rows)[number]) => WAITING.includes((r.status || '').toLowerCase())
  // Overdue = still waiting AND the due date is in the past. We flag it, but never
  // change the stored status — the robot only surfaces it, the human decides.
  const isOverdue = (r: (typeof rows)[number]) =>
    isWaiting(r) && !!r.due_date && r.due_date < todayISO()

  const paid = rows.filter(r => !isWaiting(r)).reduce((s, r) => s + Number(r.amount || 0), 0)
  const waiting = rows.filter(isWaiting).reduce((s, r) => s + Number(r.amount || 0), 0)

  // Within a month: money still waiting first (that's what needs chasing), then the
  // biggest amounts. Grouped by branch (usual order), then month (newest first).
  const sorted = [...rows].sort(
    (a, b) => Number(isWaiting(b)) - Number(isWaiting(a)) || Number(b.amount || 0) - Number(a.amount || 0),
  )
  const totals = (list: Rec[]) => {
    const w = sumOf(list.filter(isWaiting))
    return { total: sumOf(list), waiting: w, paid: sumOf(list) - w }
  }
  const groups = BRANCHES.map(b => {
    const list = sorted.filter(r => (r.branch || 'HQ') === b.code)
    const keys = Array.from(new Set(list.map(monthKey))).sort((x, y) =>
      x === 'none' ? 1 : y === 'none' ? -1 : y.localeCompare(x),
    )
    const months = keys.map(k => {
      const mrows = list.filter(r => monthKey(r) === k)
      return { key: k, label: monthLabel(k), rows: mrows, ...totals(mrows) }
    })
    return { code: b.code, name: b.name, list, months, ...totals(list) }
  }).filter(g => g.list.length > 0)
  const many = groups.length > 1
  // Sales by doctor (rows imported from Dr Partner carry meta.doctor): one table per
  // branch, a column per month (newest first), patient collections + panel claims.
  const docTables = groups.map(g => {
    const drows = g.list.filter(r => typeof r.meta?.doctor === 'string')
    const months = Array.from(new Set(drows.map(monthKey))).sort((x, y) => y.localeCompare(x))
    const names = Array.from(new Set(drows.map(r => String(r.meta?.doctor))))
    const cell = (d: string, k: string) => sumOf(drows.filter(r => r.meta?.doctor === d && monthKey(r) === k))
    const docs = names
      .map(d => ({ name: d, byMonth: months.map(k => cell(d, k)), total: sumOf(drows.filter(r => r.meta?.doctor === d)) }))
      .sort((a, b) => b.total - a.total)
    const monthTotals = months.map(k => sumOf(drows.filter(r => monthKey(r) === k)))
    const asOf = drows.map(r => r.meta?.as_of).filter(Boolean).sort().pop() as string | undefined
    return { code: g.code, name: g.name, months, docs, monthTotals, total: sumOf(drows), asOf }
  }).filter(t => t.docs.length > 0)
  const cols = canEdit ? 6 : 5

  return (
    <>
      <h1 className="ph">Collection 💰</h1>
      <p className="cap">Money coming in — paid vs waiting.</p>

      <div className="grid">
        <Stat label="Paid" value={rm(paid)} />
        <Stat label="Waiting" value={rm(waiting)} yes={waiting > 0} />
        <Stat label="Total tracked" value={rm(paid + waiting)} />
      </div>

      {all.length === 0 ? (
        <Empty />
      ) : rows.length === 0 ? (
        <Empty label="money-in" />
      ) : (
        <>
          {many ? (
            <>
              <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>By branch</h2>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Lines</th>
                    <th>Total in</th>
                    <th>Paid</th>
                    <th>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(g => (
                    <tr key={g.code}>
                      <td data-label="Branch"><a href={`#branch-${g.code}`}>{g.name}</a></td>
                      <td data-label="Lines">{g.list.length}</td>
                      <td data-label="Total in"><b>{rm(g.total)}</b></td>
                      <td data-label="Paid">{rm(g.paid)}</td>
                      <td data-label="Waiting">{rm(g.waiting)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}

          {docTables.map(t => (
            <div key={`doc-${t.code}`} style={{ marginTop: 22 }}>
              <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>🦷 Sales by doctor · {t.name}</h2>
              <p className="cap" style={{ margin: '0 0 10px' }}>
                From Dr Partner (payment type by doctor) — patient payments + panel claims{t.asOf ? `, current month up to ${t.asOf}` : ''}.
              </p>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Doctor</th>
                    {t.months.map(k => <th key={k}>{monthLabel(k)}</th>)}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {t.docs.map(d => (
                    <tr key={d.name}>
                      <td data-label="Doctor"><b>{d.name}</b></td>
                      {d.byMonth.map((v, i) => <td key={t.months[i]} data-label={monthLabel(t.months[i])}>{v ? rm(v) : '—'}</td>)}
                      <td data-label="Total"><b>{rm(d.total)}</b></td>
                    </tr>
                  ))}
                  <tr>
                    <td data-label="Doctor"><b>All doctors</b></td>
                    {t.monthTotals.map((v, i) => <td key={t.months[i]} data-label={monthLabel(t.months[i])}><b>{rm(v)}</b></td>)}
                    <td data-label="Total"><b>{rm(t.total)}</b></td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}

          {groups.map(g => (
            <details key={g.code} id={`branch-${g.code}`} open={!many} style={{ marginTop: 18 }}>
              <summary style={{ cursor: 'pointer', padding: '10px 4px', fontSize: 16 }}>
                <b>{g.name}</b>
                <span style={{ color: 'var(--ink-soft)', fontSize: 14, marginLeft: 10 }}>
                  {rm(g.total)} in · {rm(g.paid)} paid · {rm(g.waiting)} waiting
                </span>
              </summary>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>What</th>
                    <th>From</th>
                    <th>Status</th>
                    <th>Due</th>
                    <th>Amount</th>
                    {canEdit ? <th>Edit</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {g.months.map(mo => [
                    <tr key={`${g.code}-${mo.key}`} style={{ background: 'var(--bg, #f4f1ea)' }}>
                      <td colSpan={cols} style={{ fontWeight: 600 }}>
                        📅 {mo.label}
                        <span style={{ color: 'var(--ink-soft)', fontWeight: 400, marginLeft: 10 }}>
                          {rm(mo.total)} in · {rm(mo.paid)} paid · {rm(mo.waiting)} waiting
                        </span>
                      </td>
                    </tr>,
                    ...mo.rows.map(r => {
                      const overdue = isOverdue(r)
                      // An overdue row wears the red "overdue" pill even though its stored
                      // status is still "waiting" — clearer for the human at a glance.
                      const shownStatus = overdue ? 'overdue' : (r.status || '—')
                      return (
                        <tr key={r.id}>
                          <td data-label="What">{r.title}</td>
                          <td data-label="From">{m(r, 'customer') !== '—' ? m(r, 'customer') : m(r, 'category')}</td>
                          <td data-label="Status">
                            <span className={`pill ${shownStatus}`}>{shownStatus}</span>
                          </td>
                          <td data-label="Due">{r.due_date || '—'}</td>
                          <td data-label="Amount">{rm(r.amount)}</td>
                          {canEdit ? (
                            <td data-label="Edit">
                              <RowEdit id={r.id} category="cash_in" status={r.status} branch={r.branch || 'HQ'} canMoveBranch={viewer.allBranches} />
                            </td>
                          ) : null}
                        </tr>
                      )
                    }),
                  ])}
                </tbody>
              </table>
            </details>
          ))}
        </>
      )}
    </>
  )
}
