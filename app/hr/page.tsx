// 👉 The HR tab: staff directory (synced from the staff-form sheet), leave,
// payroll cost and documents. Admins always see it; other roles only if the
// Admin tab switches HR on for them, and then only their own branch.
import Link from 'next/link'
import Stat from '@/app/_components/Stat'
import { requireTab, scopeRows } from '@/lib/auth'
import { BRANCHES, branchName } from '@/lib/access'
import { rm } from '@/lib/records'
import { daysUntil, entitlement, getHr, payrollTotal, usedThisYear, type Staff } from '@/lib/hr'
import { AddDocForm, AddLeaveForm, AddStaffForm, DecideLeave, DeleteDoc, PayrollForm } from './Forms'

export const dynamic = 'force-dynamic'

const SECTIONS = [
  { key: 'staff', label: '👥 Staff' },
  { key: 'leave', label: '🌴 Leave' },
  { key: 'payroll', label: '💵 Payroll' },
  { key: 'docs', label: '📄 Documents' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1] ?? k.slice(5, 7)} ${k.slice(0, 4)}`
const expiryPill = (d: number | null) =>
  d == null ? <span className="pill">no date</span>
  : d < 0 ? <span className="pill expired">expired {-d}d ago</span>
  : d <= 30 ? <span className="pill overdue">{d} days left</span>
  : d <= 60 ? <span className="pill pending">{d} days left</span>
  : <span className="pill done">{d} days left</span>

export default async function HR({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const { viewer, level } = await requireTab('hr')
  const canEdit = level === 'edit'
  const sp = await searchParams
  const section: SectionKey = (SECTIONS.find(x => x.key === sp.s)?.key ?? 'staff') as SectionKey

  const data = await getHr()
  const staff = scopeRows(viewer, data.staff)
  const ids = new Set(staff.map(s => s.id))
  const leave = data.leave.filter(l => ids.has(l.staff_id))
  const payroll = data.payroll.filter(p => ids.has(p.staff_id))
  const docs = data.docs.filter(d => ids.has(d.staff_id))
  const byId = new Map(staff.map(s => [s.id, s]))
  const active = staff.filter(s => s.status !== 'resigned')
  const opts = active.map(s => ({ id: s.id, name: s.name }))
  const myBranches = viewer.allBranches ? BRANCHES.map(b => b.code) : [viewer.branch]

  const today = new Date().toISOString().slice(0, 10)
  const onLeaveToday = leave.filter(l => l.status === 'approved' && l.start_date <= today && l.end_date >= today).length
  const pendingLeave = leave.filter(l => l.status === 'pending')
  const months = Array.from(new Set(payroll.map(p => p.month))).sort().reverse()
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : months[0] ?? today.slice(0, 7)
  const monthPay = payroll.filter(p => p.month === month)
  const payTotal = monthPay.reduce((s, p) => s + payrollTotal(p), 0)
  const expiring = docs.filter(d => { const n = daysUntil(d.expiry_date); return n != null && n <= 60 })

  // Staff grouped by branch (usual order), active first.
  const groups = BRANCHES.map(b => ({
    code: b.code, name: b.name,
    list: staff.filter(s => (s.branch || 'HQ') === b.code).sort((a, c) => Number(a.status === 'resigned') - Number(c.status === 'resigned') || a.name.localeCompare(c.name)),
  })).filter(g => g.list.length > 0)

  const tabLink = (k: string) => `/hr?s=${k}${k === 'payroll' ? `&m=${month}` : ''}`

  return (
    <>
      <h1 className="ph">HR 👥</h1>
      <p className="cap">Staff, leave, payroll cost and documents{viewer.allBranches ? ' — all branches' : ` — ${branchName(viewer.branch)}`}.</p>

      {data.sample ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview</b> with made-up SAMPLE people. Your real staff (from the Employee Personal Details Form sheet) load
          after you approve go-live; until then nothing is saved.
        </div>
      ) : null}

      <div className="grid">
        <Stat label="Active staff" value={active.length} href="/hr?s=staff" />
        <Stat label="On leave today" value={onLeaveToday} href="/hr?s=leave" />
        <Stat label="Leave waiting for OK" value={pendingLeave.length} yes={pendingLeave.length > 0} href="/hr?s=leave" />
        <Stat label={`Payroll cost · ${monthLabel(month)}`} value={rm(payTotal)} href={`/hr?s=payroll&m=${month}`} />
        <Stat label="Documents expiring ≤60 days" value={expiring.length} yes={expiring.length > 0} href="/hr?s=docs" />
      </div>

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '18px 0 6px' }}>
        {SECTIONS.map(x => (
          <Link key={x.key} href={tabLink(x.key)} className={`btn ${section === x.key ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none' }}>{x.label}</Link>
        ))}
      </nav>

      {section === 'staff' ? (
        <>
          {canEdit ? <AddStaffForm branches={myBranches} /> : null}
          {groups.length === 0 ? <div className="empty">No staff yet.</div> : null}
          {groups.map(g => (
            <details key={g.code} open={groups.length === 1 || undefined} style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', padding: '8px 4px', fontSize: 16 }}>
                <b>{g.name}</b>
                <span style={{ color: 'var(--ink-soft)', fontSize: 14, marginLeft: 10 }}>
                  {g.list.filter(s => s.status !== 'resigned').length} active{g.list.some(s => s.status === 'resigned') ? ` · ${g.list.filter(s => s.status === 'resigned').length} resigned` : ''}
                </span>
              </summary>
              <table className="tbl">
                <thead><tr><th>Name</th><th>Position</th><th>Type</th><th>Started</th><th>Phone</th><th>Status</th></tr></thead>
                <tbody>
                  {g.list.map(s => (
                    <tr key={s.id}>
                      <td data-label="Name"><Link href={`/hr/staff/${s.id}`}>{s.name}</Link></td>
                      <td data-label="Position">{s.position || <span style={{ color: 'var(--ink-soft)' }}>add</span>}</td>
                      <td data-label="Type">{s.employment_type || '—'}</td>
                      <td data-label="Started">{s.start_date || '—'}</td>
                      <td data-label="Phone">{s.phone || '—'}</td>
                      <td data-label="Status"><span className={`pill ${s.status === 'resigned' ? 'lost' : 'active'}`}>{s.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </>
      ) : null}

      {section === 'leave' ? (
        <>
          {canEdit && opts.length ? <AddLeaveForm staff={opts} /> : null}
          {pendingLeave.length ? (
            <>
              <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>🙋 Waiting for your OK</h2>
              <table className="tbl">
                <thead><tr><th>Staff</th><th>Branch</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th>{canEdit ? <th>Decide</th> : null}</tr></thead>
                <tbody>
                  {pendingLeave.map(l => {
                    const s = byId.get(l.staff_id)
                    return (
                      <tr key={l.id}>
                        <td data-label="Staff">{s?.name}</td>
                        <td data-label="Branch">{branchName(s?.branch)}</td>
                        <td data-label="Type">{l.leave_type}</td>
                        <td data-label="Dates">{l.start_date}{l.end_date !== l.start_date ? ` → ${l.end_date}` : ''}</td>
                        <td data-label="Days">{l.days}</td>
                        <td data-label="Reason">{l.reason || '—'}</td>
                        {canEdit ? <td data-label="Decide"><DecideLeave id={l.id} /></td> : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </>
          ) : null}

          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>Balances {new Date().getUTCFullYear()}</h2>
          <p className="cap" style={{ marginTop: -4 }}>Malaysian minimum: annual 8 / 12 / 16 days and medical 14 / 18 / 22 days for under 2 / 2–5 / 5+ years.</p>
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Branch</th><th>Annual left</th><th>Medical left</th><th>Emergency used</th></tr></thead>
            <tbody>
              {active.map(s => {
                const e = entitlement(s.start_date)
                const aUsed = usedThisYear(leave, s.id, 'annual'), mUsed = usedThisYear(leave, s.id, 'medical')
                return (
                  <tr key={s.id}>
                    <td data-label="Staff"><Link href={`/hr/staff/${s.id}`}>{s.name}</Link>{e.known ? null : <span className="pill pending" style={{ marginLeft: 8 }}>set start date</span>}</td>
                    <td data-label="Branch">{branchName(s.branch)}</td>
                    <td data-label="Annual left"><b>{e.annual - aUsed}</b> / {e.annual}</td>
                    <td data-label="Medical left"><b>{e.medical - mUsed}</b> / {e.medical}</td>
                    <td data-label="Emergency used">{usedThisYear(leave, s.id, 'emergency')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>History</h2>
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th>By</th></tr></thead>
            <tbody>
              {leave.filter(l => l.status !== 'pending').slice(0, 50).map(l => (
                <tr key={l.id}>
                  <td data-label="Staff">{byId.get(l.staff_id)?.name}</td>
                  <td data-label="Type">{l.leave_type}</td>
                  <td data-label="Dates">{l.start_date}{l.end_date !== l.start_date ? ` → ${l.end_date}` : ''}</td>
                  <td data-label="Days">{l.days}</td>
                  <td data-label="Status"><span className={`pill ${l.status}`}>{l.status}</span></td>
                  <td data-label="By">{l.decided_by || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {section === 'payroll' ? (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
            <span className="cap" style={{ margin: 0 }}>Month:</span>
            {(months.length ? months : [month]).slice(0, 12).map(m => (
              <Link key={m} href={`/hr?s=payroll&m=${m}`} className={`btn ${m === month ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none' }}>{monthLabel(m)}</Link>
            ))}
          </div>
          {canEdit && opts.length ? (
            <PayrollForm staff={opts} month={month} defaults={Object.fromEntries(active.map(s => [s.id, { basic: Number(s.basic_salary || 0), allowance: Number(s.allowance || 0) }]))} />
          ) : null}
          <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>By branch · {monthLabel(month)}</h2>
          <table className="tbl">
            <thead><tr><th>Branch</th><th>People</th><th>Basic</th><th>Allowance</th><th>Commission</th><th>EPF+SOCSO+EIS (employer)</th><th>Total cost</th></tr></thead>
            <tbody>
              {BRANCHES.map(b => {
                const rows = monthPay.filter(p => (byId.get(p.staff_id)?.branch || 'HQ') === b.code)
                if (!rows.length) return null
                const sum = (k: 'basic' | 'allowance' | 'commission') => rows.reduce((s, p) => s + Number(p[k]), 0)
                const stat = rows.reduce((s, p) => s + Number(p.epf_er) + Number(p.socso_er) + Number(p.eis_er), 0)
                return (
                  <tr key={b.code}>
                    <td data-label="Branch">{b.name}</td>
                    <td data-label="People">{rows.length}</td>
                    <td data-label="Basic">{rm(sum('basic'))}</td>
                    <td data-label="Allowance">{rm(sum('allowance'))}</td>
                    <td data-label="Commission">{rm(sum('commission'))}</td>
                    <td data-label="Statutory">{rm(stat)}</td>
                    <td data-label="Total cost"><b>{rm(rows.reduce((s, p) => s + payrollTotal(p), 0))}</b></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>Per person</h2>
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Branch</th><th>Basic</th><th>Allowance</th><th>Commission</th><th>EPF</th><th>SOCSO</th><th>EIS</th><th>Total</th></tr></thead>
            <tbody>
              {monthPay.map(p => {
                const s = byId.get(p.staff_id) as Staff | undefined
                return (
                  <tr key={p.id}>
                    <td data-label="Staff">{s?.name}</td>
                    <td data-label="Branch">{branchName(s?.branch)}</td>
                    <td data-label="Basic">{rm(p.basic)}</td>
                    <td data-label="Allowance">{rm(p.allowance)}</td>
                    <td data-label="Commission">{rm(p.commission)}</td>
                    <td data-label="EPF">{rm(p.epf_er)}</td>
                    <td data-label="SOCSO">{rm(p.socso_er)}</td>
                    <td data-label="EIS">{rm(p.eis_er)}</td>
                    <td data-label="Total"><b>{rm(payrollTotal(p))}</b></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {monthPay.length === 0 ? <div className="empty">No payroll lines for {monthLabel(month)} yet.</div> : null}
        </>
      ) : null}

      {section === 'docs' ? (
        <>
          {canEdit && opts.length ? <AddDocForm staff={opts} /> : null}
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Branch</th><th>Document</th><th>Ref</th><th>Expires</th><th>Status</th><th>Notes</th>{canEdit ? <th></th> : null}</tr></thead>
            <tbody>
              {[...docs].sort((a, b) => (a.expiry_date || '9999').localeCompare(b.expiry_date || '9999')).map(d => {
                const s = byId.get(d.staff_id)
                return (
                  <tr key={d.id}>
                    <td data-label="Staff"><Link href={`/hr/staff/${d.staff_id}`}>{s?.name}</Link></td>
                    <td data-label="Branch">{branchName(s?.branch)}</td>
                    <td data-label="Document">{d.doc_type}</td>
                    <td data-label="Ref">{d.ref_no || '—'}</td>
                    <td data-label="Expires">{d.expiry_date || '—'}</td>
                    <td data-label="Status">{expiryPill(daysUntil(d.expiry_date))}</td>
                    <td data-label="Notes">{d.notes || '—'}</td>
                    {canEdit ? <td data-label=""><DeleteDoc id={d.id} /></td> : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {docs.length === 0 ? <div className="empty">No documents yet.</div> : null}
        </>
      ) : null}
    </>
  )
}
