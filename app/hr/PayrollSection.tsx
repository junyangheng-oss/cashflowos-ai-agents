// 💵 Payroll section of the HR tab — Worksy-style: run the month, review payslips,
// confirm, then pay out and submit EPF / SOCSO / EIS / PCB from the totals.
import Link from 'next/link'
import type { Viewer } from '@/lib/access'
import { BRANCHES, branchName } from '@/lib/access'
import { canSeeBranch } from '@/lib/auth'
import { rm } from '@/lib/records'
import { DEFAULT_OPTIONS, computeFor, getPayrollData, payable, type PayslipRow } from '@/lib/payroll-data'
import { PayItemForm, RunPayroll } from './PayrollForms'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`
const shift = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }

export default async function PayrollSection({ viewer, month }: { viewer: Viewer; month: string }) {
  const d = await getPayrollData(month)
  const staff = d.staff.filter(s => canSeeBranch(viewer, s.branch))
  const byId = new Map(staff.map(s => [s.id, s]))
  // Preview: calculate everyone on the fly so you can see real numbers before go-live.
  const slips: PayslipRow[] = d.sample
    ? staff.filter(s => payable(s, month)).map(s => ({ ...computeFor(d, s, DEFAULT_OPTIONS), staff_id: s.id, month, status: 'preview' as const, pay_date: null }))
    : d.payslips.filter(p => byId.has(p.staff_id))
  const drafts = slips.filter(p => p.status === 'draft').length
  const confirmed = slips.filter(p => p.status === 'confirmed').length
  const sum = (rows: PayslipRow[], k: keyof PayslipRow) => rows.reduce((t, p) => t + Number(p[k] ?? 0), 0)
  const cost = (rows: PayslipRow[]) => rows.reduce((t, p) => t + Number(p.gross) - Number(p.deductions) + Number(p.epf_er) + Number(p.socso_er) + Number(p.eis_er), 0)
  const myBranches = BRANCHES.filter(b => canSeeBranch(viewer, b.code))
  const notInRun = staff.filter(s => payable(s, month) && !slips.some(p => p.staff_id === s.id))

  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
        <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={`/hr?s=payroll&m=${shift(month, -1)}`}>← {monthLabel(shift(month, -1))}</Link>
        <b style={{ fontSize: 17 }}>{monthLabel(month)}</b>
        <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={`/hr?s=payroll&m=${shift(month, 1)}`}>{monthLabel(shift(month, 1))} →</Link>
        <span className="cap" style={{ margin: 0 }}>
          {d.sample ? 'Preview: calculated live from the sample people' : `${confirmed} confirmed · ${drafts} draft · ${notInRun.length} not run yet`}
        </span>
      </div>

      {viewer.isAdmin ? (
        <details open={!slips.length || drafts > 0} style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>⚙️ Process payroll · {monthLabel(month)}</summary>
          <p className="cap">
            Builds each payslip from: salary or daily/hourly rate · fixed allowances · overtime from clock times (1.5× after the shift, 2× rest day, 2 days&apos; pay + 3× on public holidays) ·
            Full Attendance / Punctuality rules · unpaid absence · doctor commission from Doctor Partner · one-off items. Then EPF, SOCSO, EIS, SKBBK and PCB (LHDN formula).
            Confirmed payslips are never touched by a re-run.
          </p>
          <RunPayroll month={month} branches={myBranches.map(b => ({ code: b.code, name: b.name }))} drafts={drafts} />
        </details>
      ) : null}

      <div className="grid" style={{ margin: "12px 0" }}>
        <div className="stat"><p className="l">Gross pay</p><p className="v">{rm(sum(slips, 'gross'))}</p></div>
        <div className="stat"><p className="l">Net pay (to bank)</p><p className="v">{rm(sum(slips, 'net'))}</p></div>
        <div className="stat"><p className="l">Employer EPF + SOCSO + EIS</p><p className="v">{rm(sum(slips, 'epf_er') + sum(slips, 'socso_er') + sum(slips, 'eis_er'))}</p></div>
        <div className="stat"><p className="l">Total cost to company</p><p className="v">{rm(cost(slips))}</p></div>
      </div>

      <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>Payslips</h2>
      {slips.length ? (
        <table className="tbl">
          <thead><tr><th>Staff</th><th>Branch</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th>Cost to company</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {slips.sort((a, b) => (byId.get(a.staff_id)?.branch ?? '').localeCompare(byId.get(b.staff_id)?.branch ?? '') || (byId.get(a.staff_id)?.name ?? '').localeCompare(byId.get(b.staff_id)?.name ?? '')).map(p => {
              const s = byId.get(p.staff_id)
              const empDed = Number(p.deductions) + Number(p.epf_ee) + Number(p.socso_ee) + Number(p.eis_ee) + Number(p.skbbk_ee) + Number(p.pcb) + Number(p.zakat)
              return (
                <tr key={p.staff_id}>
                  <td data-label="Staff">{s?.name}{p.calc?.notes?.length ? <span className="pill pending" style={{ marginLeft: 6 }} title={p.calc.notes.join('\n')}>⚠ {p.calc.notes.length}</span> : null}</td>
                  <td data-label="Branch">{branchName(s?.branch)}</td>
                  <td data-label="Gross">{rm(p.gross)}</td>
                  <td data-label="Deductions">{rm(empDed)}</td>
                  <td data-label="Net pay"><b>{rm(p.net)}</b></td>
                  <td data-label="Cost">{rm(cost([p]))}</td>
                  <td data-label="Status"><span className={`pill ${p.status === 'confirmed' ? 'done' : 'pending'}`}>{p.status}</span></td>
                  <td><Link href={`/hr/payslip/${p.staff_id}/${month}`}>Payslip →</Link></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : <div className="empty">No payroll for {monthLabel(month)} yet.{viewer.isAdmin ? ' Open "Process payroll" above and press Generate.' : ''}</div>}

      {slips.length ? (
        <>
          <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>Statutory submissions · {monthLabel(month)}</h2>
          <p className="cap" style={{ marginTop: 0 }}>Totals to pay to KWSP (EPF), PERKESO (SOCSO + EIS) and LHDN (PCB) — usually by the 15th of next month.</p>
          <table className="tbl">
            <thead><tr><th>Branch</th><th>EPF employee</th><th>EPF employer</th><th>SOCSO ee / er</th><th>EIS ee / er</th><th>SKBBK</th><th>PCB</th><th>Zakat</th></tr></thead>
            <tbody>
              {[...myBranches.map(b => ({ code: b.code, name: b.name, rows: slips.filter(p => byId.get(p.staff_id)?.branch === b.code) })), { code: 'ALL', name: 'Total', rows: slips }].filter(x => x.rows.length).map(x => (
                <tr key={x.code} style={x.code === 'ALL' ? { fontWeight: 700 } : undefined}>
                  <td data-label="Branch">{x.name}</td>
                  <td data-label="EPF employee">{rm(sum(x.rows, 'epf_ee'))}</td>
                  <td data-label="EPF employer">{rm(sum(x.rows, 'epf_er'))}</td>
                  <td data-label="SOCSO">{rm(sum(x.rows, 'socso_ee'))} / {rm(sum(x.rows, 'socso_er'))}</td>
                  <td data-label="EIS">{rm(sum(x.rows, 'eis_ee'))} / {rm(sum(x.rows, 'eis_er'))}</td>
                  <td data-label="SKBBK">{rm(sum(x.rows, 'skbbk_ee'))}</td>
                  <td data-label="PCB">{rm(sum(x.rows, 'pcb'))}</td>
                  <td data-label="Zakat">{rm(sum(x.rows, 'zakat'))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {viewer.isAdmin && confirmed ? (
            <p style={{ marginTop: 10 }}><a className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={`/hr/payout/${month}`}>⬇ Download bank payout list (CSV, confirmed payslips)</a></p>
          ) : null}
        </>
      ) : null}

      {viewer.isAdmin ? (
        <details style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '18px 0' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>🧾 Pay items ({d.items.length}) — what counts for EPF / SOCSO / EIS / PCB</summary>
          <table className="tbl" style={{ marginTop: 10 }}>
            <thead><tr><th>Item</th><th>Type</th><th>EPF</th><th>SOCSO</th><th>EIS</th><th>PCB</th></tr></thead>
            <tbody>
              {d.items.map(i => (
                <tr key={i.code}>
                  <td data-label="Item">{i.name} <span className="cap">{i.code}</span></td>
                  <td data-label="Type">{i.kind}</td>
                  <td data-label="EPF">{i.epf ? '✓' : '—'}</td>
                  <td data-label="SOCSO">{i.socso ? '✓' : '—'}</td>
                  <td data-label="EIS">{i.eis ? '✓' : '—'}</td>
                  <td data-label="PCB">{i.pcb === 'none' ? 'not taxed' : i.pcb}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <PayItemForm items={d.items} />
        </details>
      ) : null}
    </>
  )
}
