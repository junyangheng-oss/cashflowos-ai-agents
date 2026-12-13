'use client'

// HR forms. Every save is re-checked on the server (app/hr/actions.ts). In the
// preview (tables not created yet) each save answers "Saving starts after go-live".
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BRANCHES } from '@/lib/access'
import { addHoliday, addRequest, decideRequest, deleteHoliday } from './actions'
import { submitRequest } from '../clock/actions'
import { REQ_TYPES } from '@/lib/hr-req-types'
import { addDoc, addLeave, addSiteWifi, addStaff, clearSiteWifi, decideLeave, deleteDoc, linkAccount, saveRoster, saveSiteLocation, savePayroll, updateStaff } from './actions'

type Opt = { id: number; name: string }
type Res = { ok: boolean; message: string }

function useSave() {
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<Res>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      setMsg(r.message)
      if (r.ok) {
        after?.()
        router.refresh()
      }
    })
  return { msg, pending, run }
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
)
const box: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }
const row: React.CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details style={box}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{title}</summary>
      <div style={{ marginTop: 12 }}>{children}</div>
    </details>
  )
}

export function AddStaffForm({ branches }: { branches: string[] }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ name: '', branch: branches[0] || 'HQ', position: '', employment_type: 'Full time', phone: '', start_date: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Fold title="➕ Add a staff member (not in the form sheet)">
      <div style={row}>
        <Field label="Name"><input className="mini" value={f.name} onChange={set('name')} /></Field>
        <Field label="Branch">
          <select className="mini" value={f.branch} onChange={set('branch')}>
            {BRANCHES.filter(b => branches.includes(b.code)).map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="Position"><input className="mini" value={f.position} onChange={set('position')} placeholder="e.g. DSA" /></Field>
        <Field label="Type">
          <select className="mini" value={f.employment_type} onChange={set('employment_type')}>
            <option>Full time</option><option>Part time</option><option>Locum</option><option>Intern</option>
          </select>
        </Field>
        <Field label="Phone"><input className="mini" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Start date"><input className="mini" type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => addStaff(f), () => setF({ ...f, name: '', phone: '' }))}>Add</button>
      </div>
      {msg ? <p className="rowedit-msg">{msg}</p> : null}
    </Fold>
  )
}

export function StaffEditForm({ s, canMove, showPay }: { s: { id: number; position: string | null; start_date: string | null; basic_salary: number | null; allowance: number | null; status: string; branch: string; phone: string | null }; canMove: boolean; showPay: boolean }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({
    position: s.position ?? '', start_date: s.start_date ?? '', phone: s.phone ?? '',
    basic_salary: s.basic_salary != null ? String(s.basic_salary) : '', allowance: s.allowance != null ? String(s.allowance) : '',
    status: s.status, branch: s.branch,
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const payload = { ...f, ...(canMove ? {} : { branch: undefined }), ...(showPay ? {} : { basic_salary: undefined, allowance: undefined }) }
  return (
    <div style={box}>
      <div style={row}>
        <Field label="Position"><input className="mini" value={f.position} onChange={set('position')} /></Field>
        <Field label="Start date"><input className="mini" type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="Phone"><input className="mini" value={f.phone} onChange={set('phone')} /></Field>
        {showPay ? (
          <>
            <Field label="Basic salary (RM)"><input className="mini" inputMode="decimal" value={f.basic_salary} onChange={set('basic_salary')} /></Field>
            <Field label="Fixed allowance (RM)"><input className="mini" inputMode="decimal" value={f.allowance} onChange={set('allowance')} /></Field>
          </>
        ) : null}
        <Field label="Status">
          <select className="mini" value={f.status} onChange={set('status')}><option value="active">active</option><option value="resigned">resigned</option></select>
        </Field>
        {canMove ? (
          <Field label="Branch">
            <select className="mini" value={f.branch} onChange={set('branch')}>{BRANCHES.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}</select>
          </Field>
        ) : null}
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => updateStaff(s.id, payload))}>Save</button>
      </div>
      {msg ? <p className="rowedit-msg">{msg}</p> : null}
    </div>
  )
}

export function AddLeaveForm({ staff, fixedStaff }: { staff: Opt[]; fixedStaff?: number }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ staff_id: String(fixedStaff ?? staff[0]?.id ?? ''), leave_type: 'annual', start_date: '', end_date: '', days: '1', reason: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Fold title="➕ Add a leave request">
      <div style={row}>
        {fixedStaff ? null : (
          <Field label="Staff">
            <select className="mini" value={f.staff_id} onChange={set('staff_id')}>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </Field>
        )}
        <Field label="Type">
          <select className="mini" value={f.leave_type} onChange={set('leave_type')}>
            <option value="annual">Annual</option><option value="medical">Medical (MC)</option><option value="emergency">Emergency</option><option value="unpaid">Unpaid</option>
          </select>
        </Field>
        <Field label="From"><input className="mini" type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="To"><input className="mini" type="date" value={f.end_date} onChange={set('end_date')} /></Field>
        <Field label="Days"><input className="mini" inputMode="decimal" value={f.days} onChange={set('days')} style={{ width: 60 }} /></Field>
        <Field label="Reason"><input className="mini" value={f.reason} onChange={set('reason')} /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => addLeave({ ...f, staff_id: Number(f.staff_id) }))}>Add</button>
      </div>
      {msg ? <p className="rowedit-msg">{msg}</p> : null}
    </Fold>
  )
}

export function DecideLeave({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  if (msg.startsWith('✓')) return <span className="rowedit-msg">{msg}</span>
  return (
    <span className="rowedit">
      <button className="btn mini-btn" disabled={pending} onClick={() => run(() => decideLeave(id, 'approved'))}>Approve</button>
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => decideLeave(id, 'rejected'))}>Reject</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

export function PayrollForm({ staff, month, defaults }: { staff: Opt[]; month: string; defaults: Record<number, { basic: number; allowance: number }> }) {
  const { msg, pending, run } = useSave()
  const first = staff[0]?.id
  const [f, setF] = useState({
    staff_id: String(first ?? ''), month,
    basic: String(defaults[first]?.basic ?? ''), allowance: String(defaults[first]?.allowance ?? ''),
    commission: '0', epf_er: '', socso_er: '', eis_er: '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value
    if (k === 'staff_id') {
      const d = defaults[Number(v)]
      setF({ ...f, staff_id: v, basic: String(d?.basic ?? ''), allowance: String(d?.allowance ?? '') })
    } else setF({ ...f, [k]: v })
  }
  return (
    <Fold title="➕ Enter or update a payroll line">
      <div style={row}>
        <Field label="Staff"><select className="mini" value={f.staff_id} onChange={set('staff_id')}>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Month"><input className="mini" type="month" value={f.month} onChange={set('month')} /></Field>
        <Field label="Basic"><input className="mini" inputMode="decimal" value={f.basic} onChange={set('basic')} style={{ width: 90 }} /></Field>
        <Field label="Allowance"><input className="mini" inputMode="decimal" value={f.allowance} onChange={set('allowance')} style={{ width: 90 }} /></Field>
        <Field label="Commission"><input className="mini" inputMode="decimal" value={f.commission} onChange={set('commission')} style={{ width: 90 }} /></Field>
        <Field label="EPF (employer)"><input className="mini" inputMode="decimal" value={f.epf_er} onChange={set('epf_er')} placeholder="auto 13%/12%" style={{ width: 100 }} /></Field>
        <Field label="SOCSO (employer)"><input className="mini" inputMode="decimal" value={f.socso_er} onChange={set('socso_er')} style={{ width: 90 }} /></Field>
        <Field label="EIS (employer)"><input className="mini" inputMode="decimal" value={f.eis_er} onChange={set('eis_er')} style={{ width: 80 }} /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => savePayroll({ ...f, staff_id: Number(f.staff_id) }))}>Save</button>
      </div>
      {msg ? <p className="rowedit-msg">{msg}</p> : null}
    </Fold>
  )
}

export function AddDocForm({ staff, fixedStaff }: { staff: Opt[]; fixedStaff?: number }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ staff_id: String(fixedStaff ?? staff[0]?.id ?? ''), doc_type: 'APC', ref_no: '', expiry_date: '', notes: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Fold title="➕ Add a document">
      <div style={row}>
        {fixedStaff ? null : (
          <Field label="Staff"><select className="mini" value={f.staff_id} onChange={set('staff_id')}>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        )}
        <Field label="Type">
          <select className="mini" value={f.doc_type} onChange={set('doc_type')}><option>APC</option><option>Contract</option><option>Work permit</option><option>Other</option></select>
        </Field>
        <Field label="Ref no."><input className="mini" value={f.ref_no} onChange={set('ref_no')} /></Field>
        <Field label="Expires"><input className="mini" type="date" value={f.expiry_date} onChange={set('expiry_date')} /></Field>
        <Field label="Notes"><input className="mini" value={f.notes} onChange={set('notes')} /></Field>
        <button className="btn mini-btn" disabled={pending} onClick={() => run(() => addDoc({ ...f, staff_id: Number(f.staff_id) }), () => setF({ ...f, ref_no: '', notes: '' }))}>Add</button>
      </div>
      {msg ? <p className="rowedit-msg">{msg}</p> : null}
    </Fold>
  )
}

export function DeleteDoc({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  return (
    <span className="rowedit">
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => { if (confirm('Remove this document record?')) run(() => deleteDoc(id)) }}>Remove</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

// ---- Clock-in setup for one clinic: GPS point + Wi-Fi ----
export function SiteSetup({ branch, name, site }: { branch: string; name: string; site: { lat: number | null; lng: number | null; radius_m: number; wifi_ips: string[] } | null }) {
  const { msg, pending, run } = useSave()
  const [radius, setRadius] = useState(String(site?.radius_m ?? 150))
  const useLocation = () =>
    navigator.geolocation.getCurrentPosition(
      p => run(() => saveSiteLocation(branch, p.coords.latitude, p.coords.longitude, Number(radius))),
      () => alert('Location blocked — allow location for this site in your browser, then try again.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  return (
    <tr>
      <td data-label="Clinic"><b>{name}</b></td>
      <td data-label="Location">{site?.lat != null ? <span className="pill done">set</span> : <span className="pill pending">not set</span>}</td>
      <td data-label="Radius"><input className="mini" value={radius} onChange={e => setRadius(e.target.value)} style={{ width: 60 }} /> m</td>
      <td data-label="Wi-Fi">{site?.wifi_ips?.length ? `${site.wifi_ips.length} saved` : <span className="pill pending">none</span>}</td>
      <td data-label="Set up">
        <span className="rowedit">
          <button className="btn mini-btn" disabled={pending} onClick={useLocation}>📍 Use my location</button>
          <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => addSiteWifi(branch))}>📶 Use this Wi-Fi</button>
          {site?.wifi_ips?.length ? <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => clearSiteWifi(branch))}>Clear Wi-Fi</button> : null}
          {msg ? <span className="rowedit-msg">{msg}</span> : null}
        </span>
      </td>
    </tr>
  )
}

// ---- Weekly roster grid for one branch ----
export function RosterGrid({ branch, days, people, initial, canEdit }: {
  branch: string
  days: { date: string; label: string }[]
  people: { id: number; name: string }[]
  initial: Record<string, string> // "staffId|date" -> "10:00-19:00"
  canEdit: boolean
}) {
  const { msg, pending, run } = useSave()
  const [cells, setCells] = useState<Record<string, string>>(initial)
  const key = (id: number, d: string) => `${id}|${d}`
  const fillRow = (id: number) => {
    const first = days.map(d => cells[key(id, d.date)]).find(v => v && v.trim())
    if (!first) return
    const next = { ...cells }
    days.slice(0, 6).forEach(d => { if (!next[key(id, d.date)]) next[key(id, d.date)] = first })
    setCells(next)
  }
  const save = () => run(() => saveRoster(branch, people.flatMap(p => days.map(d => ({ staff_id: p.id, date: d.date, value: cells[key(p.id, d.date)] || '' })))))
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="tbl" style={{ minWidth: 760 }}>
        <thead><tr><th>Staff</th>{days.map(d => <th key={d.date}>{d.label}</th>)}{canEdit ? <th></th> : null}</tr></thead>
        <tbody>
          {people.map(p => (
            <tr key={p.id}>
              <td data-label="Staff">{p.name}</td>
              {days.map(d => (
                <td key={d.date} data-label={d.label}>
                  {canEdit ? (
                    <input className="mini" value={cells[key(p.id, d.date)] || ''} placeholder="off" style={{ width: 92 }}
                      onChange={e => setCells({ ...cells, [key(p.id, d.date)]: e.target.value })} />
                  ) : (cells[key(p.id, d.date)] || <span style={{ color: 'var(--ink-soft)' }}>off</span>)}
                </td>
              ))}
              {canEdit ? <td><button className="btn ghost mini-btn" title="Copy the first shift to the empty Mon–Sat cells" onClick={() => fillRow(p.id)}>Fill Mon–Sat</button></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit ? (
        <div className="rowedit" style={{ marginTop: 8 }}>
          <button className="btn mini-btn" disabled={pending} onClick={save}>Save roster</button>
          <span className="rowedit-msg">Type shifts like 10:00-19:00. Blank = off.</span>
          {msg ? <span className="rowedit-msg">{msg}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

// ---- Link a staff member to their app login ----
export function LinkAccount({ staffId, current, accounts }: { staffId: number; current: string | null; accounts: { id: string; label: string }[] }) {
  const { msg, pending, run } = useSave()
  const [v, setV] = useState(current ?? '')
  return (
    <span className="rowedit">
      <select className="mini" value={v} onChange={e => setV(e.target.value)}>
        <option value="">— not linked —</option>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
      <button className="btn mini-btn" disabled={pending || v === (current ?? '')} onClick={() => run(() => linkAccount(staffId, v || null))}>Save</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

// ---- Attendance request (short hours, incomplete entry, absent, change shift, off day) ----
// mode "self": staff asking for themselves on the Clock in page; "staff": a manager filing for someone.
export function RequestForm({ mode, staff = [], initial }: { mode: 'self' | 'staff'; staff?: Opt[]; initial?: { req_type?: string; work_date?: string } }) {
  const { msg, pending, run } = useSave()
  const blank = { staff_id: String(staff[0]?.id ?? ''), req_type: initial?.req_type || 'short_hours', work_date: initial?.work_date || '', end_date: '', start_time: '', end_time: '', reason: '' }
  const [f, setF] = useState(blank)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const t = f.req_type
  const times = t === 'change_shift' || t === 'incomplete'
  const multi = t === 'absent' || t === 'off_day'
  const lbl = t === 'change_shift' ? ['New start', 'New end'] : ['Real clock-in', 'Real clock-out']
  const submit = () => run(() => (mode === 'self' ? submitRequest(f) : addRequest(Number(f.staff_id), f)), () => setF({ ...blank, staff_id: f.staff_id }))
  return (
    <div style={row}>
      {mode === 'staff' ? (
        <Field label="Staff"><select value={f.staff_id} onChange={set('staff_id')}>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      ) : null}
      <Field label="Request"><select value={t} onChange={set('req_type')}>{REQ_TYPES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></Field>
      <Field label={multi ? 'From date' : 'Date'}><input type="date" value={f.work_date} onChange={set('work_date')} /></Field>
      {multi ? <Field label="To date (optional)"><input type="date" value={f.end_date} onChange={set('end_date')} /></Field> : null}
      {times ? <Field label={lbl[0]}><input type="time" value={f.start_time} onChange={set('start_time')} /></Field> : null}
      {times ? <Field label={lbl[1]}><input type="time" value={f.end_time} onChange={set('end_time')} /></Field> : null}
      <Field label="Reason"><input value={f.reason} onChange={set('reason')} placeholder="Why?" style={{ minWidth: 200 }} /></Field>
      <button className="btn" disabled={pending} onClick={submit}>Send request</button>
      <p className="cap" style={{ flexBasis: '100%', margin: 0 }}>{REQ_TYPES.find(r => r.key === t)?.hint}</p>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}

export function DecideRequest({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  if (msg.startsWith('✓') || msg === 'Rejected') return <span className="rowedit-msg">{msg}</span>
  return (
    <span className="rowedit">
      <button className="btn mini-btn" disabled={pending} onClick={() => run(() => decideRequest(id, 'approved'))}>Approve</button>
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => decideRequest(id, 'rejected'))}>Reject</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

// ---- Public holidays (admins) ----
export function AddHolidayForm() {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({ date: '', name: '', states: ['SGR', 'KUL', 'JHR', 'PNG'] })
  const toggle = (s: string) => setF({ ...f, states: f.states.includes(s) ? f.states.filter(x => x !== s) : [...f.states, s] })
  return (
    <div style={row}>
      <Field label="Date"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Special holiday" /></Field>
      <span className="rowedit">
        {[['SGR', 'Selangor'], ['KUL', 'KL'], ['JHR', 'Johor'], ['PNG', 'Penang']].map(([k, l]) => (
          <label key={k} style={{ fontSize: 13 }}><input type="checkbox" checked={f.states.includes(k)} onChange={() => toggle(k)} /> {l}</label>
        ))}
      </span>
      <button className="btn" disabled={pending} onClick={() => run(() => addHoliday(f), () => setF({ ...f, date: '', name: '' }))}>Add holiday</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}

export function DeleteHoliday({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  return (
    <span className="rowedit">
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => confirm('Remove this holiday?') && run(() => deleteHoliday(id))}>Remove</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}
