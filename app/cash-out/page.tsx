// 👉 This is your Cash Out tab — money going OUT, including receipts your robot
// files for you. Safe to edit the columns/labels. It reads the ONE `records`
// table, filtered to category='cash_out'. Rows with meta.auto_filed = the Vault
// agent filed them on autopilot (🟢) — we badge those so you can spot them.
import { getRecords, rm, m, todayISO } from '@/lib/records'
import Empty from '@/app/_components/Empty'
import Stat from '@/app/_components/Stat'
import RowEdit from '@/app/_components/RowEdit'
import { requireTab, scopeRows } from '@/lib/auth'
import { branchName } from '@/lib/access'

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
  const unpaid = rows
    .filter(r => ['unpaid', 'pending', 'overdue'].includes((r.status || '').toLowerCase()))
    .reduce((s, r) => s + Number(r.amount || 0), 0)
  const interco = rows.filter(r => r.meta?.intercompany).reduce((s, r) => s + Number(r.amount || 0), 0)

  // Newest spend first (most recent due_date at the top).
  const sorted = [...rows].sort((a, b) => (b.due_date || '').localeCompare(a.due_date || ''))

  return (
    <>
      <h1 className="ph">Cash Out 🧾</h1>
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
        <table className="tbl">
          <thead>
            <tr>
              <th>What</th>
              <th>Category</th>
              <th>Status</th>
              <th>Date</th>
              <th>Amount</th>
              {viewer.allBranches ? <th>Branch</th> : null}
              {canEdit ? <th>Edit</th> : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map(r => (
              <tr key={r.id}>
                <td data-label="What">
                  {r.title}
                  {r.meta?.auto_filed ? (
                    <span className="pill filed" style={{ marginLeft: 8 }}>🤖 auto-filed</span>
                  ) : null}
                </td>
                <td data-label="Category">{m(r, 'category')}</td>
                <td data-label="Status">
                  <span className={`pill ${r.status || '—'}`}>{r.status || '—'}</span>
                </td>
                <td data-label="Date">{r.due_date || '—'}</td>
                <td data-label="Amount">{rm(r.amount)}</td>
                {viewer.allBranches ? <td data-label="Branch">{branchName(r.branch || 'HQ')}</td> : null}
                {canEdit ? (
                  <td data-label="Edit">
                    <RowEdit id={r.id} category="cash_out" status={r.status} branch={r.branch || 'HQ'} canMoveBranch={viewer.allBranches} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
