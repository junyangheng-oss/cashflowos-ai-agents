// 🧾 One payslip. Admins and HR viewers of that branch see any status; a staff
// member sees their own once it is confirmed.
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { branchName, effectiveLevel } from '@/lib/access'
import { rm } from '@/lib/records'
import { DEFAULT_OPTIONS, computeFor, getPayrollData, type PayslipRow } from '@/lib/payroll-data'
import { AdhocForm, DeleteAdhoc, UnlockPayslip } from '../../../PayrollForms'
import PrintButton from './PrintButton'

export const dynamic = 'force-dynamic'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export default async function PayslipPage({ params }: { params: Promise<{ staffId: string; month: string }> }) {
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  const { staffId, month } = await params
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) notFound()
  const d = await getPayrollData(month)
  const s = d.staff.find(x => x.id === Number(staffId))
  if (!s) notFound()
  const hrViewer = effectiveLevel(viewer, 'hr') !== 'hidden' && canSeeBranch(viewer, s.branch)
  const own = !!s.account_id && s.account_id === viewer.id
  const p: PayslipRow | undefined = d.sample
    ? { ...computeFor(d, s, DEFAULT_OPTIONS), staff_id: s.id, month, status: 'preview', pay_date: null }
    : d.payslips.find(x => x.staff_id === s.id)
  if (!hrViewer && !(own && p?.status === 'confirmed')) notFound()
  if (!p) return <div className="empty">No payslip for {s.name} in {month} yet.</div>

  const earnings = p.lines.filter(l => l.kind === 'earning')
  const dedLines = p.lines.filter(l => l.kind === 'deduction')
  const stat: [string, number][] = ([
    ['EPF (employee)', p.epf_ee], ['SOCSO (employee)', p.socso_ee], ['EIS (employee)', p.eis_ee], ['SKBBK', p.skbbk_ee], ['PCB (income tax)', p.pcb], ['Zakat', p.zakat],
  ] as [string, number][]).filter(([, v]) => Number(v) > 0)
  const totalDed = Number(p.deductions) + stat.reduce((t, [, v]) => t + Number(v), 0)
  const mine = d.adhoc.filter(a => a.staff_id === s.id)
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

  return (
    <>
      <div className="noprint" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {hrViewer ? <Link href={`/hr?s=payroll&m=${month}`}>← Payroll</Link> : <Link href="/clock">← Clock in</Link>}
        <PrintButton />
        {viewer.isAdmin && p.status === 'confirmed' ? <UnlockPayslip staffId={s.id} month={month} /> : null}
        <span className={`pill ${p.status === 'confirmed' ? 'done' : 'pending'}`}>{p.status}</span>
      </div>

      <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 20, maxWidth: 820 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 className="ph" style={{ margin: 0 }}>Payslip · {label}</h1>
            <p className="cap" style={{ margin: '4px 0 0' }}>Smileage Dental · {branchName(s.branch)}</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <b>{s.name}</b><br />
            <span className="cap">{s.position ?? ''}{p.pay_date ? ` · paid ${p.pay_date}` : ''}</span>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, marginTop: 18 }}>
          <div>
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Earnings</h2>
            <table className="tbl"><tbody>
              {earnings.map((l, i) => <tr key={i}><td>{l.name}{l.note ? <div className="cap">{l.note}</div> : null}</td><td style={{ textAlign: 'right' }}>{rm(l.amount)}</td></tr>)}
              <tr style={{ fontWeight: 700 }}><td>Total earnings</td><td style={{ textAlign: 'right' }}>{rm(p.gross)}</td></tr>
            </tbody></table>
          </div>
          <div>
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Deductions</h2>
            <table className="tbl"><tbody>
              {dedLines.map((l, i) => <tr key={i}><td>{l.name}{l.note ? <div className="cap">{l.note}</div> : null}</td><td style={{ textAlign: 'right' }}>{rm(-l.amount)}</td></tr>)}
              {stat.map(([k, v]) => <tr key={k}><td>{k}</td><td style={{ textAlign: 'right' }}>{rm(v)}</td></tr>)}
              <tr style={{ fontWeight: 700 }}><td>Total deductions</td><td style={{ textAlign: 'right' }}>{rm(totalDed)}</td></tr>
            </tbody></table>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', background: 'rgba(80,120,90,.10)', borderRadius: 10, padding: '12px 16px', marginTop: 16, fontSize: 20 }}>
          <b>Net pay</b><b>{rm(p.net)}</b>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, marginTop: 18 }}>
          <div>
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Employer contributions</h2>
            <table className="tbl"><tbody>
              <tr><td>EPF (employer)</td><td style={{ textAlign: 'right' }}>{rm(p.epf_er)}</td></tr>
              <tr><td>SOCSO (employer)</td><td style={{ textAlign: 'right' }}>{rm(p.socso_er)}</td></tr>
              <tr><td>EIS (employer)</td><td style={{ textAlign: 'right' }}>{rm(p.eis_er)}</td></tr>
            </tbody></table>
          </div>
          <div>
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Details</h2>
            <table className="tbl"><tbody>
              <tr><td>EPF / SOCSO / EIS wage</td><td style={{ textAlign: 'right' }}>{rm(p.calc?.bases?.epf ?? 0)} / {rm(p.calc?.bases?.socso ?? 0)} / {rm(p.calc?.bases?.eis ?? 0)}</td></tr>
              <tr><td>Tax base: normal / additional</td><td style={{ textAlign: 'right' }}>{rm(p.calc?.bases?.normal ?? 0)} / {rm(p.calc?.bases?.additional ?? 0)}</td></tr>
              <tr><td>Days worked · hours</td><td style={{ textAlign: 'right' }}>{p.calc?.workedDays ?? 0} · {p.calc?.workedHours ?? 0} h</td></tr>
              <tr><td>Late days · absent · unpaid</td><td style={{ textAlign: 'right' }}>{p.calc?.lateDays ?? 0} · {p.calc?.missedDays ?? 0} · {p.calc?.unpaidDays ?? 0}</td></tr>
            </tbody></table>
          </div>
        </div>
        {p.calc?.notes?.length ? <ul className="cap" style={{ marginTop: 12 }}>{p.calc.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
      </div>

      {viewer.isAdmin && p.status !== 'confirmed' ? (
        <div className="noprint" style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '16px 0', maxWidth: 820 }}>
          <b>One-off items this month</b> <span className="cap">(claims, bonus, advance, adjustments — recalculates the payslip)</span>
          {mine.length ? (
            <table className="tbl" style={{ margin: '8px 0' }}><tbody>
              {mine.map(a => <tr key={a.id}><td>{d.items.find(i => i.code === a.code)?.name ?? a.code}</td><td>{rm(a.amount)}</td><td className="cap">{a.note}</td><td>{d.sample ? null : <DeleteAdhoc id={a.id} />}</td></tr>)}
            </tbody></table>
          ) : null}
          <AdhocForm staffId={s.id} month={month} items={d.items} />
        </div>
      ) : null}
    </>
  )
}
