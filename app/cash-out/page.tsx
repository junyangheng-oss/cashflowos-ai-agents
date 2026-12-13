// 👉 This is your Expenditure tab — money going OUT, including receipts your robot
// files for you. Safe to edit the columns/labels. It reads the ONE `records`
// table, filtered to category='cash_out'. Rows with meta.auto_filed = the Vault
// agent filed them on autopilot (🟢) — we badge those so you can spot them.
import { getRecords, rm, m, todayISO } from '@/lib/records'
import Empty from '@/app/_components/Empty'
import Stat from '@/app/_components/Stat'
import RowEdit from '@/app/_components/RowEdit'
import { requireTab, scopeRows } from '@/lib/auth'
import { BRANCHES } from '@/lib/access'
import type { Rec } from '@/lib/records'

const sumOf = (rows: Rec[]) => rows.reduce((s, r) => s + Number(r.amount || 0), 0)
// "2026-11-13" -> "2026-11"; rows without a date go in their own group at the end.
const monthKey = (r: Rec) => (r.due_date || '').slice(0, 7) || 'none'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (k: string) => (k === 'none' ? 'No date' : `${MONTHS[Number(k.slice(5, 7)) - 1] ?? k.slice(5, 7)} ${k.slice(0, 4)}`)
// Newest month first; each month's bills newest first (rows arrive already sorted).
function byMonth(list: Rec[]) {
  const keys = Array.from(new Set(list.map(monthKey))).sort((a, b) =>
    a === 'none' ? 1 : b === 'none' ? -1 : b.localeCompare(a),
  )
  return keys.map(k => {
    const rows = list.filter(r => monthKey(r) === k)
    return { key: k, label: monthLabel(k), rows, total: sumOf(rows), unpaid: sumOf(rows.filter(isUnpaid)) }
  })
}
const isUnpaid = (r: Rec) => ['unpaid', 'pending', 'overdue'].includes((r.status || '').toLowerCase())

export const dynamic = 'force-dynamic'

export default async function CashOut() {
  const { viewer, level } = await requireTab('cash_out')
  const canEdit = level === 'edit'
  const all = scopeRows(viewer, await getRecords())
  const rows = all.filter(r => r.category === 'cash_out')

  const total = rows.reduce((s, r) => s + Number(r.amount || 0), 0)
  // Spend so far this calendar month (by due_date, the date the money moved).
  const monthPrefix = todayISO().slice(0, 7) // YYYY-MM
  const thisMonth = rows
    .filter(r => (r.due_date || '').slice(0, 7) === monthPrefix)
    .reduce((s, r) => s + Number(r.amount || 0), 0)
  // Bills not paid yet (the "chase" list), and inter-company totals (HQ ↔ clinics).
  const unpaid = sumOf(rows.filter(isUnpaid))
  const interco = rows.filter(r => r.meta?.intercompany).reduce((s, r) => s + Number(r.amount || 0), 0)

  // Newest spend first (most recent due_date at the top), then grouped by branch
  // in the usual branch order. Branches with no bills are left out.
  const sorted = [...rows].sort((a, b) => (b.due_date || '').localeCompare(a.due_date || ''))
  const groups = BRANCHES.map(b => {
    const list = sorted.filter(r => (r.branch || 'HQ') === b.code)
    const unpaidB = sumOf(list.filter(isUnpaid))
    const totalB = sumOf(list)
    return {
      code: b.code,
      name: b.name,
      list,
      total: totalB,
      unpaid: unpaidB,
      paid: totalB - unpaidB,
      interco: sumOf(list.filter(r => r.meta?.intercompany)),
    }
  }).filter(g => g.list.length > 0)
  const many = groups.length > 1

  return (
    <>
      <h1 className="ph">Expenditure 🧾</h1>
      <p className="cap">Money going out — including receipts your robot files for you.</p>

      <div className="grid">
        <Stat label="Total out" value={rm(total)} />
        <Stat label="This month" value={rm(thisMonth)} />
        <Stat label="Unpaid bills" value={rm(unpaid)} yes={unpaid > 0} />
        <Stat label="Of which inter-company" value={rm(interco)} />
      </div>

      {all.length === 0 ? (
        <Empty />
      ) : rows.length === 0 ? (
        <Empty label="money-out" />
      ) : (
        <>
          {many ? (
            <>
              <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>By branch</h2>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Bills</th>
                    <th>Total out</th>
                    <th>Paid</th>
                    <th>Unpaid</th>
                    <th>Of which inter-company</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(g => (
                    <tr key={g.code}>
                      <td data-label="Branch"><a href={`#branch-${g.code}`}>{g.name}</a></td>
                      <td data-label="Bills">{g.list.length}</td>
                      <td data-label="Total out"><b>{rm(g.total)}</b></td>
                      <td data-label="Paid">{rm(g.paid)}</td>
                      <td data-label="Unpaid">{rm(g.unpaid)}</td>
                      <td data-label="Of which inter-company">{rm(g.interco)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}

          {groups.map(g => (
            <details key={g.code} id={`branch-${g.code}`} open={!many} style={{ marginTop: 18 }}>
              <summary style={{ cursor: 'pointer', padding: '10px 4px', fontSize: 16 }}>
                <b>{g.name}</b>
                <span style={{ color: 'var(--ink-soft)', fontSize: 14, marginLeft: 10 }}>
                  {g.list.length} bills · {rm(g.total)} out · {rm(g.unpaid)} unpaid
                </span>
              </summary>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>What</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Date</th>
                    <th>Amount</th>
                    {canEdit ? <th>Edit</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {byMonth(g.list).map(mo => [
                    <tr key={`${g.code}-${mo.key}`} style={{ background: 'var(--bg, #f4f1ea)' }}>
                      <td colSpan={canEdit ? 6 : 5} style={{ fontWeight: 600 }}>
                        📅 {mo.label}
                        <span style={{ color: 'var(--ink-soft)', fontWeight: 400, marginLeft: 10 }}>
                          {mo.rows.length} bills · {rm(mo.total)} out · {rm(mo.unpaid)} unpaid
                        </span>
                      </td>
                    </tr>,
                    ...mo.rows.map(r => (
                    <tr key={r.id}>
                      <td data-label="What">
                        {r.title}
                        {r.meta?.auto_filed ? (
                          <span className="pill filed" style={{ marginLeft: 8 }}>🤖 auto-filed</span>
                        ) : null}
                        {r.meta?.intercompany ? (
                          <span className="pill" style={{ marginLeft: 8 }}>inter-company</span>
                        ) : null}
                      </td>
                      <td data-label="Category">{m(r, 'category')}</td>
                      <td data-label="Status">
                        <span className={`pill ${r.status || '—'}`}>{r.status || '—'}</span>
                      </td>
                      <td data-label="Date">{r.due_date || '—'}</td>
                      <td data-label="Amount">{rm(r.amount)}</td>
                      {canEdit ? (
                        <td data-label="Edit">
                          <RowEdit id={r.id} category="cash_out" status={r.status} branch={r.branch || 'HQ'} canMoveBranch={viewer.allBranches} />
                        </td>
                      ) : null}
                    </tr>
                    )),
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
