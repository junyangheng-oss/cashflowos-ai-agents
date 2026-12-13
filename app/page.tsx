import { getRecords, getFunnel, rm } from '@/lib/records'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import FunnelBar from '@/app/_components/FunnelBar'
import Stat from '@/app/_components/Stat'
import { requireTab, scopeRows } from '@/lib/auth'
import { branchName, levelOf } from '@/lib/access'

export const dynamic = 'force-dynamic'

// Count of proposals still waiting on a human YES — the 🙋 number. Guarded so an
// unconfigured/placeholder Supabase returns 0 instantly instead of hanging.
async function proposedCount(): Promise<number> {
  if (!supabaseConfigured) return 0
  const { count, error } = await supabase
    .from('agent_actions')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'proposed')
  if (error) return 0
  return count ?? 0
}

export default async function Dashboard() {
  const { viewer } = await requireTab('dashboard')
  const seesApprovals = levelOf(viewer.perms, 'approvals') !== 'hidden'
  const [all, waiting] = await Promise.all([getRecords(), seesApprovals ? proposedCount() : Promise.resolve(0)])
  // Branch-scoped roles see their own branch's numbers only.
  const rows = scopeRows(viewer, all)
  const funnel = getFunnel(rows)

  // ── The Money row ───────────────────────────────────────────────
  // Group-wide views leave out inter-company bills (HQ ↔ clinics), which would
  // count the same money twice. A single branch's view keeps them: they are a
  // real cost to that branch.
  const money = viewer.allBranches ? rows.filter(r => !r.meta?.intercompany) : rows
  const sum = (cat: string, statuses?: string[]) =>
    money
      .filter(r => r.category === cat && (!statuses || statuses.includes((r.status || '').toLowerCase())))
      .reduce((s, r) => s + Number(r.amount || 0), 0)

  const cashIn = sum('cash_in')
  const cashOut = sum('cash_out')
  const net = cashIn - cashOut
  // "Who owes me" = money-in that hasn't landed yet (waiting / overdue / unpaid).
  const owed = sum('cash_in', ['waiting', 'overdue', 'unpaid', 'pending'])
  // Bills still to pay.
  const toPay = sum('cash_out', ['unpaid', 'pending', 'overdue'])

  return (
    <>
      <h1 className="ph">Dashboard</h1>
      <p className="cap">
        The river, the money, and what needs your YES
        {viewer.allBranches ? ' · all branches' : ` · ${branchName(viewer.branch)} branch`}.
      </p>

      {/* Row 1 — the funnel (whole-business river) */}
      <FunnelBar funnel={funnel} />

      {/* Row 2 — the money + the 🙋 count */}
      <p className="rowlabel">The Money</p>
      <div className="grid">
        <Stat label="Collection" value={rm(cashIn)} />
        <Stat label="Expenditure" value={rm(cashOut)} />
        <Stat label="Net" value={rm(net)} />
        <Stat label="Who Owes Me" value={rm(owed)} />
        <Stat label="Bills Unpaid" value={rm(toPay)} href="/cash-out" />
        {seesApprovals ? (
          <Stat label="🙋 Needs your YES" value={waiting} yes={waiting > 0} href="/approvals" />
        ) : null}
      </div>
    </>
  )
}
