'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { PayItem, PaySettings } from '@/lib/payroll'
import { addAdhoc, addFixedItem, confirmPayroll, deleteAdhoc, deleteFixedItem, generatePayroll, savePayItem, savePaySettings, unlockPayslip } from './payroll-actions'

type Res = { ok: boolean; message: string }
function useSave() {
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<Res>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      setMsg(r.message)
      if (r.ok) { after?.(); router.refresh() }
    })
  return { msg, pending, run }
}
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="field"><span>{label}</span>{children}</label>
const row: React.CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /> {label}</label>
)

// Worksy's "Process Payroll": period, payment date, what to pull in, then generate drafts.
export function RunPayroll({ month, branches, drafts }: { month: string; branches: { code: string; name: string }[]; drafts: number }) {
  const { msg, pending, run } = useSave()
  const [payDate, setPayDate] = useState('')
  const [branch, setBranch] = useState('')
  const [o, setO] = useState({ overtime: true, absentUnpaid: true, attendanceRules: true })
  return (
    <div>
      <div style={row}>
        <Field label="Payment date"><input type="date" value={payDate} onChange={e => setPayDate(e.target.value)} /></Field>
        <Field label="Branch">
          <select value={branch} onChange={e => setBranch(e.target.value)}>
            <option value="">All my branches</option>
            {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
          </select>
        </Field>
      </div>
      <div style={{ ...row, margin: '10px 0' }}>
        <Check label="Overtime from clock times" checked={o.overtime} onChange={v => setO({ ...o, overtime: v })} />
        <Check label="Absent (no clock-in) as unpaid" checked={o.absentUnpaid} onChange={v => setO({ ...o, absentUnpaid: v })} />
        <Check label="Full Attendance / Punctuality rules" checked={o.attendanceRules} onChange={v => setO({ ...o, attendanceRules: v })} />
      </div>
      <div className="rowedit">
        <button className="btn" disabled={pending} onClick={() => run(() => generatePayroll({ month, pay_date: payDate, branch: branch || undefined, options: o }))}>⚙️ Generate draft payslips</button>
        <button className="btn ghost" disabled={pending || !drafts} onClick={() => confirm(`Confirm ${drafts} draft payslip(s)? Staff will be able to see them.`) && run(() => confirmPayroll(month, branch || undefined))}>✅ Confirm {drafts} draft(s)</button>
        {msg ? <span className="rowedit-msg">{msg}</span> : null}
      </div>
    </div>
  )
}

export function UnlockPayslip({ staffId, month }: { staffId: number; month: string }) {
  const { msg, pending, run } = useSave()
  return (
    <span className="rowedit">
      <button className="btn ghost mini-btn" disabled={pending} onClick={() => confirm('Unlock this payslip so it can be changed?') && run(() => unlockPayslip(staffId, month))}>🔓 Unlock</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </span>
  )
}

// One-off item on this month's payslip (Worksy: Individual Transaction / Add Transaction).
export function AdhocForm({ staffId, month, items }: { staffId: number; month: string; items: PayItem[] }) {
  const { msg, pending, run } = useSave()
  const usable = items.filter(i => !['SALARY', 'DAILY', 'HOURLY', 'OT15', 'OT20', 'OT30', 'PH_WORK', 'UNPAID'].includes(i.code))
  const [f, setF] = useState({ code: usable[0]?.code ?? 'CLAIM', amount: '', note: '' })
  return (
    <div style={row}>
      <Field label="Item"><select value={f.code} onChange={e => setF({ ...f, code: e.target.value })}>{usable.map(i => <option key={i.code} value={i.code}>{i.name}{i.kind === 'deduction' ? ' (deduction)' : ''}</option>)}</select></Field>
      <Field label="Amount (RM)"><input value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} inputMode="decimal" style={{ width: 110 }} /></Field>
      <Field label="Note"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="optional" /></Field>
      <button className="btn" disabled={pending} onClick={() => run(() => addAdhoc({ staff_id: staffId, month, ...f }), () => setF({ ...f, amount: '', note: '' }))}>Add to payslip</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}

export function DeleteAdhoc({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  return <span className="rowedit"><button className="btn ghost mini-btn" disabled={pending} onClick={() => run(() => deleteAdhoc(id))}>Remove</button>{msg ? <span className="rowedit-msg">{msg}</span> : null}</span>
}

// Recurring allowances with start / end month (Worksy: Fixed Transaction).
export function FixedItemForm({ staffId, items, month }: { staffId: number; items: PayItem[]; month: string }) {
  const { msg, pending, run } = useSave()
  const usable = items.filter(i => i.kind === 'earning' && !['SALARY', 'DAILY', 'HOURLY', 'OT15', 'OT20', 'OT30', 'PH_WORK', 'COMMISSION'].includes(i.code) || i.code === 'ADVANCE' || i.code === 'OTHER_DED')
  const [f, setF] = useState({ code: usable[0]?.code ?? 'CLEANING', amount: '', start_month: month, end_month: '' })
  return (
    <div style={row}>
      <Field label="Item"><select value={f.code} onChange={e => setF({ ...f, code: e.target.value })}>{usable.map(i => <option key={i.code} value={i.code}>{i.name}</option>)}</select></Field>
      <Field label="Amount / month (RM)"><input value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} inputMode="decimal" style={{ width: 110 }} /></Field>
      <Field label="From month"><input type="month" value={f.start_month} onChange={e => setF({ ...f, start_month: e.target.value })} /></Field>
      <Field label="Until month (optional)"><input type="month" value={f.end_month} onChange={e => setF({ ...f, end_month: e.target.value })} /></Field>
      <button className="btn" disabled={pending} onClick={() => run(() => addFixedItem({ staff_id: staffId, ...f }), () => setF({ ...f, amount: '' }))}>Add</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}

export function DeleteFixed({ id }: { id: number }) {
  const { msg, pending, run } = useSave()
  return <span className="rowedit"><button className="btn ghost mini-btn" disabled={pending} onClick={() => confirm('Remove this fixed item?') && run(() => deleteFixedItem(id))}>Remove</button>{msg ? <span className="rowedit-msg">{msg}</span> : null}</span>
}

// Pay type, rates, tax details, statutory options, year-to-date take-on.
export function PaySettingsForm({ staffId, basic, pay }: { staffId: number; basic: number | null; pay: PaySettings }) {
  const { msg, pending, run } = useSave()
  const [f, setF] = useState({
    basic_salary: basic == null ? '' : String(basic),
    pay_type: pay.pay_type ?? 'monthly', rate: pay.rate == null ? '' : String(pay.rate),
    commission_pct: pay.commission_pct == null ? '' : String(pay.commission_pct), commission_base: pay.commission_base ?? 'all', dp_doctor: pay.dp_doctor ?? '',
    tax_cat: String(pay.tax_cat ?? 1), children: String(pay.children ?? 0), zakat: pay.zakat == null ? '' : String(pay.zakat),
    epf_ee_pct: String(pay.epf_ee_pct ?? 11), age60: !!pay.age60, no_statutory: !!pay.no_statutory, skbbk: !!pay.skbbk,
    ytd_upto: pay.ytd?.upto ?? '', ytd_income: String(pay.ytd?.income ?? ''), ytd_epf: String(pay.ytd?.epf ?? ''), ytd_pcb: String(pay.ytd?.pcb ?? ''), ytd_zakat: String(pay.ytd?.zakat ?? ''),
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const save = () => run(() => savePaySettings(staffId, {
    basic_salary: f.basic_salary, pay_type: f.pay_type as PaySettings['pay_type'], rate: f.rate === '' ? undefined : Number(f.rate),
    commission_pct: f.commission_pct === '' ? undefined : Number(f.commission_pct), commission_base: f.commission_base as 'all' | 'collected', dp_doctor: f.dp_doctor,
    tax_cat: Number(f.tax_cat) as 1 | 2 | 3, children: Number(f.children || 0), zakat: f.zakat === '' ? undefined : Number(f.zakat),
    epf_ee_pct: Number(f.epf_ee_pct), age60: f.age60, no_statutory: f.no_statutory, skbbk: f.skbbk,
    ytd: f.ytd_upto ? { year: Number(f.ytd_upto.slice(0, 4)), upto: f.ytd_upto, income: Number(f.ytd_income || 0), epf: Number(f.ytd_epf || 0), pcb: Number(f.ytd_pcb || 0), zakat: Number(f.ytd_zakat || 0) } : undefined,
  }))
  return (
    <div>
      <div style={row}>
        <Field label="Pay type">
          <select value={f.pay_type} onChange={set('pay_type')}>
            <option value="monthly">Monthly salary</option><option value="daily">Daily rated</option><option value="hourly">Hourly (part-timer)</option>
          </select>
        </Field>
        {f.pay_type === 'monthly' ? <Field label="Basic salary (RM)"><input value={f.basic_salary} onChange={set('basic_salary')} inputMode="decimal" style={{ width: 110 }} /></Field>
          : <Field label={f.pay_type === 'daily' ? 'Rate per day (RM)' : 'Rate per hour (RM)'}><input value={f.rate} onChange={set('rate')} inputMode="decimal" style={{ width: 110 }} /></Field>}
        <Field label="Tax category">
          <select value={f.tax_cat} onChange={set('tax_cat')}>
            <option value="1">1 · Single</option><option value="2">2 · Married, spouse not working</option><option value="3">3 · Married, spouse working</option>
          </select>
        </Field>
        <Field label="Children (tax relief)"><input value={f.children} onChange={set('children')} inputMode="numeric" style={{ width: 70 }} /></Field>
        <Field label="Zakat / month (RM)"><input value={f.zakat} onChange={set('zakat')} inputMode="decimal" style={{ width: 90 }} /></Field>
        <Field label="Employee EPF">
          <select value={f.epf_ee_pct} onChange={set('epf_ee_pct')}><option value="11">11%</option><option value="9">9%</option><option value="0">0%</option></select>
        </Field>
      </div>
      <div style={{ ...row, margin: '10px 0' }}>
        <Check label="Age 60+ (EPF 0% / 4%, SOCSO employer only, no EIS)" checked={f.age60} onChange={v => setF({ ...f, age60: v })} />
        <Check label="SKBBK 0.75%" checked={f.skbbk} onChange={v => setF({ ...f, skbbk: v })} />
        <Check label="No EPF / SOCSO / EIS (contractor)" checked={f.no_statutory} onChange={v => setF({ ...f, no_statutory: v })} />
      </div>
      <details style={{ margin: '6px 0' }}>
        <summary style={{ cursor: 'pointer' }}>Doctor commission (from Doctor Partner)</summary>
        <div style={{ ...row, marginTop: 8 }}>
          <Field label="Commission %"><input value={f.commission_pct} onChange={set('commission_pct')} inputMode="decimal" style={{ width: 80 }} /></Field>
          <Field label="On"><select value={f.commission_base} onChange={set('commission_base')}><option value="all">All billings (collected + panel)</option><option value="collected">Collected only</option></select></Field>
          <Field label="Name in Doctor Partner"><input value={f.dp_doctor} onChange={set('dp_doctor')} placeholder="exactly as in the DP report" /></Field>
        </div>
      </details>
      <details style={{ margin: '6px 0' }}>
        <summary style={{ cursor: 'pointer' }}>Year-to-date take-on (figures from Worksy before switching)</summary>
        <div style={{ ...row, marginTop: 8 }}>
          <Field label="Up to month"><input type="month" value={f.ytd_upto} onChange={set('ytd_upto')} /></Field>
          <Field label="Taxable income YTD"><input value={f.ytd_income} onChange={set('ytd_income')} style={{ width: 100 }} /></Field>
          <Field label="EPF (employee) YTD"><input value={f.ytd_epf} onChange={set('ytd_epf')} style={{ width: 100 }} /></Field>
          <Field label="PCB YTD"><input value={f.ytd_pcb} onChange={set('ytd_pcb')} style={{ width: 90 }} /></Field>
          <Field label="Zakat YTD"><input value={f.ytd_zakat} onChange={set('ytd_zakat')} style={{ width: 90 }} /></Field>
        </div>
      </details>
      <div className="rowedit"><button className="btn" disabled={pending} onClick={save}>Save pay settings</button>{msg ? <span className="rowedit-msg">{msg}</span> : null}</div>
    </div>
  )
}

export function PayItemForm({ items }: { items: PayItem[] }) {
  const { msg, pending, run } = useSave()
  const blank = { code: '', name: '', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal' }
  const [f, setF] = useState(blank)
  const pick = (code: string) => {
    const it = items.find(i => i.code === code)
    setF(it ? { code: it.code, name: it.name, kind: it.kind, epf: it.epf, socso: it.socso, eis: it.eis, pcb: it.pcb } : { ...blank, code })
  }
  return (
    <div style={row}>
      <Field label="Edit item"><select value={items.some(i => i.code === f.code) ? f.code : ''} onChange={e => pick(e.target.value)}><option value="">— new item —</option>{items.map(i => <option key={i.code} value={i.code}>{i.name}</option>)}</select></Field>
      <Field label="Code"><input value={f.code} onChange={e => setF({ ...f, code: e.target.value.toUpperCase() })} style={{ width: 110 }} /></Field>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Type"><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="earning">Earning</option><option value="deduction">Deduction</option></select></Field>
      <Check label="EPF" checked={f.epf} onChange={v => setF({ ...f, epf: v })} />
      <Check label="SOCSO" checked={f.socso} onChange={v => setF({ ...f, socso: v })} />
      <Check label="EIS" checked={f.eis} onChange={v => setF({ ...f, eis: v })} />
      <Field label="PCB"><select value={f.pcb} onChange={e => setF({ ...f, pcb: e.target.value })}><option value="normal">Normal income</option><option value="additional">Additional (bonus / OT / commission)</option><option value="none">Not taxed</option></select></Field>
      <button className="btn" disabled={pending} onClick={() => run(() => savePayItem(f))}>Save item</button>
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}
