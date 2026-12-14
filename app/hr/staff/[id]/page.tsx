// One staff member: work details (editable), every answer from their staff form
// (IC, bank, EPF/SOCSO/tax numbers, date of birth and medical answers are masked
// for anyone who isn't an admin), their leave, payroll and documents.
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireTab, canSeeBranch } from '@/lib/auth'
import { branchName } from '@/lib/access'
import { rm } from '@/lib/records'
import { LEAVE_LABEL, daysUntil, getHr, leaveAllowance, isSensitive, mask, payrollTotal, usedThisYear, yearsOfService } from '@/lib/hr'
import { AddDocForm, AddLeaveForm, DecideLeave, LinkAccount, StaffEditForm } from '../../Forms'
import { supabase } from '@/lib/supabase'
import PaySection from './PaySection'

export const dynamic = 'force-dynamic'

export default async function StaffPage({ params }: { params: Promise<{ id: string }> }) {
  const { viewer, level } = await requireTab('hr')
  const canEdit = level === 'edit'
  const { id } = await params
  const data = await getHr()
  const s = data.staff.find(x => x.id === Number(id))
  if (!s || !canSeeBranch(viewer, s.branch)) notFound()

  const leave = data.leave.filter(l => l.staff_id === s.id)
  const pay = data.payroll.filter(p => p.staff_id === s.id)
  const docs = data.docs.filter(d => d.staff_id === s.id)
  const la = leaveAllowance(s, 'annual'), lm = leaveAllowance(s, 'medical'), lh = leaveAllowance(s, 'hospitalisation')
  const yrs = yearsOfService(s.start_date)
  const me = [{ id: s.id, name: s.name }]

  // App logins that could belong to this person (their branch, or all for all-branch roles).
  let accounts: { id: string; label: string }[] = []
  if (canEdit) {
    const { data: acc } = await supabase.from('staff').select('id, name, email, branch').eq('active', true).order('name')
    accounts = (acc ?? []).filter(a => viewer.allBranches || a.branch === viewer.branch).map(a => ({ id: a.id, label: `${a.name} (${a.email})` }))
  }

  return (
    <>
      <p className="cap"><Link href="/hr">← HR</Link></p>
      <h1 className="ph">{s.name}</h1>
      <p className="cap">
        {s.position || 'Position not set'} · {branchName(s.branch)} · {s.employment_type || '—'}
        {yrs != null ? ` · ${yrs.toFixed(1)} years` : ''} · <span className={`pill ${s.status === 'resigned' ? 'lost' : 'active'}`}>{s.status}</span>
      </p>
      {data.sample ? <p className="cap">🧪 Preview with sample data — saving starts after go-live.</p> : null}

      <h2 style={{ margin: '18px 0 6px', fontSize: 17 }}>Work details</h2>
      {canEdit ? (
        <StaffEditForm s={s} canMove={viewer.allBranches} showPay />
      ) : (
        <table className="tbl"><tbody>
          <tr><td>Start date</td><td>{s.start_date || '—'}</td></tr>
          <tr><td>Phone</td><td>{s.phone || '—'}</td></tr>
          <tr><td>Basic salary</td><td>{s.basic_salary != null ? rm(s.basic_salary) : '—'}</td></tr>
          <tr><td>Allowance</td><td>{s.allowance != null ? rm(s.allowance) : '—'}</td></tr>
        </tbody></table>
      )}

      {viewer.isAdmin ? <PaySection s={s} /> : null}

      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>App login (for clocking in)</h2>
      {canEdit ? (
        <p className="cap" style={{ marginTop: 0 }}>Link this person to their app account so the ⏱ Clock in page knows who they are. <LinkAccount staffId={s.id} current={s.account_id ?? null} accounts={accounts} /></p>
      ) : <p className="cap" style={{ marginTop: 0 }}>{s.account_id ? 'Linked' : 'Not linked'}</p>}

      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>Leave {new Date().getUTCFullYear()}</h2>
      <p className="cap" style={{ marginTop: 0 }}>
        Annual <b>{la.total - usedThisYear(leave, s.id, 'annual')}</b> of {la.total} left · Medical <b>{lm.total - usedThisYear(leave, s.id, 'medical')}</b> of {lm.total} left · Hospitalisation <b>{lh.total - usedThisYear(leave, s.id, 'hospitalisation')}</b> of {lh.total} left
        {la.known ? '' : ' · set a start date for the correct entitlement'}
      </p>
      {canEdit && s.status !== 'resigned' ? <AddLeaveForm staff={me} fixedStaff={s.id} /> : null}
      {leave.length ? (
        <table className="tbl">
          <thead><tr><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th></tr></thead>
          <tbody>
            {leave.map(l => (
              <tr key={l.id}>
                <td data-label="Type">{LEAVE_LABEL[l.leave_type] ?? l.leave_type}</td>
                <td data-label="Dates">{l.start_date}{l.end_date !== l.start_date ? ` → ${l.end_date}` : ''}</td>
                <td data-label="Days">{l.days}</td>
                <td data-label="Reason">{l.reason || '—'}</td>
                <td data-label="Status">{l.status === 'pending' && canEdit ? <DecideLeave id={l.id} /> : <span className={`pill ${l.status}`}>{l.status}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>Payroll</h2>
      {pay.length ? (
        <table className="tbl">
          <thead><tr><th>Month</th><th>Basic</th><th>Allowance</th><th>Commission</th><th>EPF+SOCSO+EIS</th><th>Total cost</th></tr></thead>
          <tbody>
            {pay.map(p => (
              <tr key={p.id}>
                <td data-label="Month">{p.month}</td>
                <td data-label="Basic">{rm(p.basic)}</td>
                <td data-label="Allowance">{rm(p.allowance)}</td>
                <td data-label="Commission">{rm(p.commission)}</td>
                <td data-label="Statutory">{rm(Number(p.epf_er) + Number(p.socso_er) + Number(p.eis_er))}</td>
                <td data-label="Total cost"><b>{rm(payrollTotal(p))}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="cap">No payroll lines yet — add them on the HR → Payroll tab.</p>}

      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>Documents</h2>
      {canEdit ? <AddDocForm staff={me} fixedStaff={s.id} /> : null}
      {docs.length ? (
        <table className="tbl">
          <thead><tr><th>Document</th><th>Ref</th><th>Expires</th><th>Days left</th><th>Notes</th></tr></thead>
          <tbody>
            {docs.map(d => {
              const n = daysUntil(d.expiry_date)
              return (
                <tr key={d.id}>
                  <td data-label="Document">{d.doc_type}</td>
                  <td data-label="Ref">{d.ref_no || '—'}</td>
                  <td data-label="Expires">{d.expiry_date || '—'}</td>
                  <td data-label="Days left">{n == null ? '—' : <span className={`pill ${n < 0 ? 'expired' : n <= 30 ? 'overdue' : n <= 60 ? 'pending' : 'done'}`}>{n < 0 ? `expired ${-n}d ago` : `${n} days`}</span>}</td>
                  <td data-label="Notes">{d.notes || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}

      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>Staff form answers</h2>
      <p className="cap" style={{ marginTop: 0 }}>
        From the Employee Personal Details Form sheet.{viewer.isAdmin ? ' You are an admin, so sensitive answers are shown in full.' : ' IC, bank, EPF/SOCSO/tax numbers, date of birth and medical answers are hidden (admins only).'}
      </p>
      <table className="tbl">
        <tbody>
          {Object.entries(s.details).filter(([k]) => k && k.toLowerCase() !== 'timestamp').map(([k, v]) => (
            <tr key={k}>
              <td data-label="Question" style={{ width: '40%', color: 'var(--ink-soft)' }}>{k}</td>
              <td data-label="Answer">{isSensitive(k) && !viewer.isAdmin ? mask(String(v)) : String(v || '—')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
