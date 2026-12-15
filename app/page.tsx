import Link from 'next/link'
import { getRecords, type Rec } from '@/lib/records'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import { requireTab, scopeRows } from '@/lib/auth'
import { BRANCHES, branchName, effectiveLevel } from '@/lib/access'
import { excuse, getHr, lateness, myToday, payrollTotal } from '@/lib/hr'
import { holidayFor } from '@/lib/holidays'
import { alerts, getInv, invTablesReady } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

// The owner's dashboard: one band per part of the business (Waiting on you,
// Collection, Expenditure, Profit, Branches, People, Clinic stock). Each band
// shows 3–4 headline figures; a figure's colour says how soon it needs a look.
// Bands the viewer's role can't open are left out.

type Tone = 'calm' | 'look' | 'soon' | 'urgent'
type Kpi = { value: string | number; label: string; note?: string; tone?: Tone; href?: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const prevMonth = (ym: string) => { const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7) }
const rm0 = (n: number) => 'RM ' + Math.round(n).toLocaleString('en-MY')

async function proposedCount(): Promise<number> {
  if (!supabaseConfigured) return 0
  const { count, error } = await supabase.from('agent_actions').select('id', { count: 'exact', head: true }).eq('status', 'proposed')
  return error ? 0 : count ?? 0
}

function Band({ title, href, kpis, children }: { title: string; href?: string; kpis?: Kpi[]; children?: React.ReactNode }) {
  return (
    <section className="dband">
      <header className="dband-h">
        <span className="dband-sq" aria-hidden="true" />
        <h2>{title}</h2>
        {href ? <Link href={href} className="dband-open">Open ›</Link> : null}
      </header>
      {kpis ? (
        <div className="dkpis" style={{ ['--cols' as string]: kpis.length }}>
          {kpis.map(k => {
            const body = (
              <>
                <p className={`dkpi-v tone-${k.tone ?? 'calm'}`}>{k.value}</p>
                <p className="dkpi-l">{k.label}</p>
                {k.note ? <p className="dkpi-n">{k.note}</p> : null}
              </>
            )
            return k.href
              ? <Link key={k.label} href={k.href} className="dkpi">{body}</Link>
              : <div key={k.label} className="dkpi">{body}</div>
          })}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export default async function Dashboard() {
  const { viewer } = await requireTab('dashboard')
  const sees = (k: Parameters<typeof effectiveLevel>[1]) => effectiveLevel(viewer, k) !== 'hidden'
  const seesIn = sees('cash_in'), seesOut = sees('cash_out'), seesHr = sees('hr'), seesInv = sees('inventory'), seesAppr = sees('approvals')
  const myBranches = viewer.allBranches ? BRANCHES.map(b => b.code) : [viewer.branch]

  const [all, waiting, hr, invReady] = await Promise.all([
    getRecords(),
    seesAppr ? proposedCount() : Promise.resolve(0),
    seesHr ? getHr() : Promise.resolve(null),
    seesInv ? invTablesReady() : Promise.resolve(false),
  ])
  const inv = seesInv && invReady ? alerts(await getInv(), myBranches) : null

  // ── Money ── group-wide views leave out HQ ↔ clinic bills (they'd count twice).
  const rows = scopeRows(viewer, all)
  const money = viewer.allBranches ? rows.filter(r => !r.meta?.intercompany) : rows
  const today = myToday()
  const ym = today.slice(0, 7), lastYm = prevMonth(ym)
  const inMonth = (r: Rec, m: string) => (r.meta?.month ? r.meta.month === m : (r.due_date || '').startsWith(m))
  const total = (list: Rec[]) => list.reduce((s, r) => s + Number(r.amount || 0), 0)
  const cin = money.filter(r => r.category === 'cash_in'), cout = money.filter(r => r.category === 'cash_out')
  const inNow = total(cin.filter(r => inMonth(r, ym))), inLast = total(cin.filter(r => inMonth(r, lastYm)))
  const outNow = total(cout.filter(r => inMonth(r, ym))), outLast = total(cout.filter(r => inMonth(r, lastYm)))
  const st = (r: Rec) => (r.status || '').toLowerCase()
  const owedRows = cin.filter(r => ['waiting', 'overdue', 'unpaid', 'pending'].includes(st(r)))
  const unpaidRows = cout.filter(r => ['unpaid', 'pending', 'overdue'].includes(st(r)))
  const overdueBills = unpaidRows.filter(r => r.meta?.due && r.meta.due < today)
  const asOf = cin.filter(r => inMonth(r, ym)).map(r => r.meta?.as_of as string | undefined).filter(Boolean).sort().pop()
  const short = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`

  // Top doctor and biggest spending category this month.
  const byKey = (list: Rec[], key: (r: Rec) => string | undefined) => {
    const m = new Map<string, number>()
    for (const r of list) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + Number(r.amount || 0)) }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  const topDoc = byKey(cin.filter(r => inMonth(r, ym)), r => r.meta?.doctor)[0]
  const topCat = byKey(cout.filter(r => inMonth(r, ym)), r => r.meta?.category || 'Other')[0]

  // Per branch, this month.
  const branchRows = BRANCHES.filter(b => myBranches.includes(b.code)).map(b => {
    const i = total(cin.filter(r => r.branch === b.code && inMonth(r, ym)))
    const o = total(cout.filter(r => r.branch === b.code && inMonth(r, ym)))
    return { code: b.code, name: b.name, i, o, net: i - o }
  }).filter(b => b.i || b.o)
  const branchMax = Math.max(1, ...branchRows.map(b => Math.max(b.i, b.o)))

  // ── People, today ──
  let people: Kpi[] | null = null, hrWaiting = 0
  if (hr) {
    const ids = new Set(scopeRows(viewer, hr.staff).map(s => s.id))
    const active = hr.staff.filter(s => ids.has(s.id) && s.status !== 'resigned')
    const att = hr.attendance.filter(a => ids.has(a.staff_id) && a.work_date === today)
    const reqs = hr.requests.filter(r => ids.has(r.staff_id))
    const my = new Date(Date.now() + 8 * 3600_000).toISOString()
    const nowMin = Number(my.slice(11, 13)) * 60 + Number(my.slice(14, 16))
    let late = 0, missed = 0
    for (const s of active) {
      const shift = hr.roster.find(r => r.staff_id === s.id && r.work_date === today)
      const punch = att.find(a => a.staff_id === s.id)
      if (excuse(reqs, s.id, today) || holidayFor(hr.holidays, s.branch, today)) continue
      if (punch && lateness(punch, shift).lateMin) late++
      else if (!punch && shift && nowMin > Number(shift.start_time.slice(0, 2)) * 60 + Number(shift.start_time.slice(3, 5)) + 5) missed++
    }
    const leaveToday = hr.leave.filter(l => ids.has(l.staff_id) && l.status === 'approved' && l.start_date <= today && l.end_date >= today)
    hrWaiting = hr.leave.filter(l => ids.has(l.staff_id) && l.status === 'pending').length + reqs.filter(r => r.status === 'pending').length
    const pay = hr.payroll.filter(p => ids.has(p.staff_id))
    const payMonth = pay.map(p => p.month).sort().pop()
    const payCost = pay.filter(p => p.month === payMonth).reduce((t, p) => t + payrollTotal(p), 0)
    const who = leaveToday.map(l => hr.staff.find(s => s.id === l.staff_id)?.name.split(' ').slice(0, 2).join(' ')).filter(Boolean)
    people = [
      { value: `${new Set(att.map(a => a.staff_id)).size} / ${active.length}`, label: 'Clocked in today', note: 'In today · active staff', href: '/hr?s=attendance' },
      { value: late + missed, label: 'Late / no clock-in', note: late + missed ? `${late} late · ${missed} not in yet` : 'Everyone on time', tone: missed ? 'soon' : late ? 'look' : 'calm', href: '/hr?s=attendance' },
      { value: leaveToday.length, label: 'On leave today', note: who.length ? who.slice(0, 2).join(', ') + (who.length > 2 ? ` +${who.length - 2}` : '') : 'Full team', href: '/hr?s=leave' },
      { value: payMonth ? rm0(payCost) : '—', label: payMonth ? `Payroll cost · ${monthName(payMonth)}` : 'Payroll cost', note: 'Salaries + employer EPF, SOCSO, EIS', href: '/hr?s=payroll' },
    ]
  }

  const waitingKpis: Kpi[] = [
    ...(seesAppr ? [{ value: waiting, label: 'Approvals', note: 'AI proposals waiting for a YES', tone: (waiting ? 'soon' : 'calm') as Tone, href: '/approvals' }] : []),
    ...(hr ? [{ value: hrWaiting, label: 'Leave & staff requests', note: hrWaiting ? 'Waiting for your OK' : 'Nothing waiting', tone: (hrWaiting ? 'soon' : 'calm') as Tone, href: '/hr?s=requests' }] : []),
    ...(seesOut ? [{ value: overdueBills.length, label: 'Overdue bills', note: overdueBills.length ? `${rm0(total(overdueBills))} past due date` : 'Nothing past due', tone: (overdueBills.length ? 'urgent' : 'calm') as Tone, href: '/cash-out' }] : []),
    ...(inv ? [{ value: inv.poWaiting.length, label: 'Purchase orders', note: inv.poWaiting.length ? 'Waiting to be approved' : 'None waiting', tone: (inv.poWaiting.length ? 'look' : 'calm') as Tone, href: '/inventory' }] : []),
  ]
  const hour = Number(new Date(Date.now() + 8 * 3600_000).toISOString().slice(11, 13))
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const dateLine = new Date(today + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const mon = MONTHS[Number(ym.slice(5, 7)) - 1]

  return (
    <div className="dash">
      <h1 className="ph">Dashboard</h1>
      <p className="cap" style={{ marginBottom: 10 }}>
        {greet} · {dateLine} · {viewer.allBranches ? 'All branches' : branchName(viewer.branch)}
      </p>
      <div className="dlegend">
        <span><i className="dot-look" /> Worth a look</span>
        <span><i className="dot-soon" /> Act soon</span>
        <span><i className="dot-urgent" /> Urgent</span>
      </div>

      {waitingKpis.length ? <Band title="Waiting on you" kpis={waitingKpis} /> : null}

      {seesIn ? (
        <Band title="Collection" href="/cash-in" kpis={[
          { value: rm0(inNow), label: `${mon} so far`, note: asOf ? `Dr Partner figures up to ${short(asOf)}` : 'This month', href: '/cash-in' },
          { value: rm0(inLast), label: monthName(lastYm), note: inLast ? `${mon} is at ${Math.round((inNow / inLast) * 100)}% of last month` : 'Last month' },
          { value: topDoc ? topDoc[0] : '—', label: 'Top doctor this month', note: topDoc ? rm0(topDoc[1]) : 'No doctor figures yet' },
          { value: rm0(total(owedRows)), label: 'Still to collect', note: owedRows.length ? `${owedRows.length} items · panel claims & unpaid` : 'All collected', tone: owedRows.length ? 'look' : 'calm', href: '/cash-in' },
        ]} />
      ) : null}

      {seesOut ? (
        <Band title="Expenditure" href="/cash-out" kpis={[
          { value: rm0(outNow), label: `Spent in ${mon} so far`, note: `${monthName(lastYm)}: ${rm0(outLast)}`, href: '/cash-out' },
          { value: rm0(total(unpaidRows)), label: 'Bills unpaid', note: `${unpaidRows.length} bills`, tone: unpaidRows.length ? 'look' : 'calm', href: '/cash-out' },
          { value: topCat ? topCat[0] : '—', label: 'Biggest cost this month', note: topCat ? rm0(topCat[1]) : 'No bills yet' },
        ]} />
      ) : null}

      {seesIn && seesOut ? (
        <Band title="Profit" kpis={[
          { value: rm0(inNow - outNow), label: `Net · ${monthName(ym)}`, note: 'Collection − expenditure so far', tone: inNow - outNow < 0 ? 'urgent' : 'calm' },
          { value: inNow ? `${Math.round(((inNow - outNow) / inNow) * 100)}%` : '—', label: 'Margin this month', note: inLast ? `${monthName(lastYm)}: ${Math.round(((inLast - outLast) / inLast) * 100)}%` : undefined },
          { value: rm0(inLast - outLast), label: `Net · ${monthName(lastYm)}`, note: 'Full month', tone: inLast - outLast < 0 ? 'urgent' : 'calm' },
        ]} />
      ) : null}

      {seesIn && branchRows.length > 1 ? (
        <Band title={`Branches · ${monthName(ym)}`} href="/cash-in">
          <table className="dtable">
            <thead><tr><th>Branch</th><th>Collection</th><th>Expenditure</th><th className="r">Net</th></tr></thead>
            <tbody>
              {branchRows.map(b => (
                <tr key={b.code}>
                  <td data-label="Branch"><b>{b.name}</b></td>
                  <td data-label="Collection"><span className="dbar"><i style={{ width: `${(100 * b.i) / branchMax}%` }} /></span>{rm0(b.i)}</td>
                  <td data-label="Expenditure">{seesOut ? <><span className="dbar out"><i style={{ width: `${(100 * b.o) / branchMax}%` }} /></span>{rm0(b.o)}</> : '—'}</td>
                  <td data-label="Net" className={`r${b.net < 0 ? ' tone-urgent' : ''}`}><b>{seesOut ? rm0(b.net) : '—'}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Band>
      ) : null}

      {people ? <Band title="People · today" href="/hr" kpis={people} /> : null}

      {inv ? (
        <Band title="Clinic stock" href="/inventory" kpis={[
          { value: inv.low.length, label: 'Low or out of stock', note: inv.low.length ? inv.low.slice(0, 2).map(l => l.item.name).join(', ') + (inv.low.length > 2 ? ` +${inv.low.length - 2}` : '') : 'All above minimum', tone: inv.low.some(l => l.qty <= 0) ? 'urgent' : inv.low.length ? 'soon' : 'calm', href: '/inventory' },
          { value: inv.expiring.length, label: 'Batches expiring soon', note: 'Use first or return', tone: inv.expiring.length ? 'look' : 'calm', href: '/inventory' },
          { value: inv.serviceDue.length, label: 'Equipment service due', note: 'Within 30 days', tone: inv.serviceDue.length ? 'look' : 'calm', href: '/inventory' },
        ]} />
      ) : null}
    </div>
  )
}
