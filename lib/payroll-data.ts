import 'server-only'
import { supabase } from './supabase'
import { addDays, getHr, hrTablesReady, myDateOf, myTimeOf, myToday, type Attendance, type HrRequest, type Leave, type Roster, type Staff } from './hr'
import { holidayFor, type Holiday } from './holidays'
import { DEFAULT_PAY_ITEMS, computePayslip, type DayFact, type PayItem, type PaySettings, type Payslip, type PayslipInput } from './payroll'

// Everything one month's payroll needs, from the database — or, in the preview,
// from the SAMPLE people (so the screens show real calculations before go-live).

export type FixedItem = { id: number; staff_id: number; code: string; amount: number; start_month: string; end_month: string | null }
export type AdhocItem = { id: number; staff_id: number; month: string; code: string; amount: number; note: string | null }
export type PayslipRow = Payslip & {
  id?: number
  staff_id: number
  month: string
  status: 'draft' | 'confirmed' | 'preview'
  pay_date: string | null
}
export type PayOptions = { overtime: boolean; absentUnpaid: boolean; attendanceRules: boolean }
export const DEFAULT_OPTIONS: PayOptions = { overtime: true, absentUnpaid: true, attendanceRules: true }

export type PayrollData = {
  sample: boolean
  month: string
  staff: (Staff & { pay: PaySettings })[]
  items: PayItem[]
  fixed: FixedItem[]
  adhoc: AdhocItem[]
  roster: Roster[]
  attendance: Attendance[]
  holidays: Holiday[]
  requests: HrRequest[]
  leave: Leave[]
  payslips: PayslipRow[]          // this month
  yearSlips: PayslipRow[]         // confirmed, earlier months this year (for PCB year-to-date)
  billings: Map<string, { all: number; collected: number }> // Doctor Partner, by doctor name (lowercase)
}

const monthEnd = (m: string) => addDays(`${m}-01`, new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate() - 1)

export async function getPayrollData(month: string): Promise<PayrollData> {
  const from = `${month}-01`, to = monthEnd(month), year = month.slice(0, 4)
  if (!(await hrTablesReady())) return sampleData(month)
  const [st, it, fx, ad, ro, at, ho, rq, lv, ps, ys, bi] = await Promise.all([
    supabase.from('hr_staff').select('*').order('name'),
    supabase.from('hr_pay_items').select('*').order('sort'),
    supabase.from('hr_fixed_items').select('*'),
    supabase.from('hr_adhoc_items').select('*').eq('month', month).order('id'),
    supabase.from('hr_roster').select('*').gte('work_date', from).lte('work_date', to),
    supabase.from('hr_attendance').select('id, staff_id, work_date, clock_in, clock_out, in_check, out_check, in_distance_m, in_photo').gte('work_date', from).lte('work_date', to),
    supabase.from('hr_holidays').select('*').gte('date', from).lte('date', to),
    supabase.from('hr_requests').select('*').eq('status', 'approved').lte('work_date', to).or(`end_date.gte.${from},work_date.gte.${from}`),
    supabase.from('hr_leave').select('*').eq('status', 'approved').lte('start_date', to).gte('end_date', from),
    supabase.from('hr_payroll').select('*').eq('month', month),
    supabase.from('hr_payroll').select('*').eq('status', 'confirmed').gte('month', `${year}-01`).lt('month', month),
    supabase.from('records').select('amount, meta').eq('category', 'cash_in').eq('meta->>month', month),
  ])
  const err = [st, it, fx, ad, ro, at, ho, rq, lv, ps, ys].find(r => r.error)
  if (err) throw new Error(err.error!.message)
  const billings = new Map<string, { all: number; collected: number }>()
  for (const r of bi.data ?? []) {
    const doc = String((r.meta as Record<string, unknown>)?.doctor ?? '').trim().toLowerCase()
    if (!doc) continue
    const b = billings.get(doc) ?? { all: 0, collected: 0 }
    b.all += Number(r.amount)
    if ((r.meta as Record<string, unknown>)?.category === 'Patient collections') b.collected += Number(r.amount)
    billings.set(doc, b)
  }
  const toSlip = (r: Record<string, unknown>): PayslipRow => ({ ...(r as unknown as PayslipRow), lines: (r.lines ?? []) as PayslipRow['lines'], calc: (r.calc ?? {}) as PayslipRow['calc'] })
  return {
    sample: false, month,
    staff: ((st.data ?? []) as (Staff & { pay: PaySettings })[]).map(s => ({ ...s, pay: s.pay ?? {} })),
    items: (it.data?.length ? it.data : DEFAULT_PAY_ITEMS) as PayItem[],
    fixed: (fx.data ?? []) as FixedItem[],
    adhoc: (ad.data ?? []) as AdhocItem[],
    roster: (ro.data ?? []) as Roster[],
    attendance: (at.data ?? []) as Attendance[],
    holidays: (ho.data ?? []) as Holiday[],
    requests: (rq.data ?? []) as HrRequest[],
    leave: (lv.data ?? []) as Leave[],
    payslips: (ps.data ?? []).map(toSlip),
    yearSlips: (ys.data ?? []).map(toSlip),
    billings,
  }
}

// Day-by-day facts for one person's month (shift, clock times, holiday, leave, requests).
export function dayFacts(d: PayrollData, s: Staff): DayFact[] {
  const from = `${d.month}-01`, to = monthEnd(d.month), today = myToday()
  const out: DayFact[] = []
  for (let day = from; day <= to; day = addDays(day, 1)) {
    // Days still to come don't count yet (no "absent" for a shift that hasn't happened).
    const shift = day <= today ? d.roster.find(r => r.staff_id === s.id && r.work_date === day) : undefined
    const punches = d.attendance.filter(a => a.staff_id === s.id && a.work_date === day)
    const first = punches.sort((a, b) => a.clock_in.localeCompare(b.clock_in))[0]
    const lastOut = punches.map(p => p.clock_out).filter(Boolean).sort().pop() ?? null
    const hours = punches.reduce((t, p) => t + (p.clock_out ? (Date.parse(p.clock_out) - Date.parse(p.clock_in)) / 3600000 : 0), 0)
    const reqs = d.requests.filter(r => r.staff_id === s.id && r.work_date <= day && (r.end_date ?? r.work_date) >= day)
    const lv = d.leave.find(l => l.staff_id === s.id && l.start_date <= day && l.end_date >= day)
    const holiday = holidayFor(d.holidays, s.branch, day)
    if (!shift && !first && !lv && !reqs.length) continue
    out.push({
      date: day,
      shift: shift ? { start: shift.start_time, end: shift.end_time } : undefined,
      in: first ? myTimeOf(first.clock_in) : undefined,
      // A clock-out after midnight is still that shift's end.
      out: lastOut ? (myDateOf(lastOut) > day ? '23:59' : myTimeOf(lastOut)) : undefined,
      hours,
      holiday,
      excused: reqs.some(r => r.req_type === 'short_hours' || r.req_type === 'absent'),
      absentApproved: reqs.some(r => r.req_type === 'absent'),
      onLeave: lv ? (lv.leave_type === 'unpaid' ? 'unpaid' : 'paid') : undefined,
    })
  }
  return out
}

// Year-to-date for PCB: earlier confirmed payslips this year + any take-on figures.
export function ytdFor(d: PayrollData, s: Staff & { pay: PaySettings }) {
  const mine = d.yearSlips.filter(p => p.staff_id === s.id)
  const y = { income: 0, epf: 0, pcb: 0, zakat: 0 }
  for (const p of mine) {
    y.income += Number(p.calc?.bases?.normal ?? 0) + Number(p.calc?.bases?.additional ?? 0)
    y.epf += Number(p.epf_ee); y.pcb += Number(p.pcb); y.zakat += Number(p.zakat)
  }
  const t = s.pay.ytd
  if (t && String(t.year) === d.month.slice(0, 4) && t.upto < d.month && !mine.some(p => p.month <= t.upto)) {
    y.income += Number(t.income || 0); y.epf += Number(t.epf || 0); y.pcb += Number(t.pcb || 0); y.zakat += Number(t.zakat || 0)
  }
  return y
}

export function buildInput(d: PayrollData, s: Staff & { pay: PaySettings }, options: PayOptions): PayslipInput {
  const m = d.month
  const bill = s.pay.dp_doctor ? d.billings.get(s.pay.dp_doctor.trim().toLowerCase()) : undefined
  return {
    month: m, name: s.name, basic: Number(s.basic_salary || 0), settings: s.pay, items: d.items,
    fixed: d.fixed.filter(f => f.staff_id === s.id && f.start_month <= m && (!f.end_month || f.end_month >= m)).map(f => ({ code: f.code, amount: Number(f.amount) })),
    adhoc: d.adhoc.filter(a => a.staff_id === s.id).map(a => ({ code: a.code, amount: Number(a.amount), note: a.note })),
    days: dayFacts(d, s),
    doctorBilling: bill ? (s.pay.commission_base === 'collected' ? bill.collected : bill.all) : undefined,
    options,
    ytd: ytdFor(d, s),
  }
}

// Who gets a payslip this month: active, or resigned only if they still have days in it.
export const payable = (s: Staff, month: string) => s.status !== 'resigned' && (!s.start_date || s.start_date.slice(0, 7) <= month)

export function computeFor(d: PayrollData, s: Staff & { pay: PaySettings }, options: PayOptions) {
  return computePayslip(buildInput(d, s, options))
}

// ---------------- SAMPLE (preview only) ----------------
async function sampleData(month: string): Promise<PayrollData> {
  const hr = await getHr()
  const pays: Record<number, PaySettings> = {
    1: { pay_type: 'monthly', tax_cat: 1 },
    2: { pay_type: 'monthly', tax_cat: 3, children: 1, skbbk: true },
    3: { pay_type: 'monthly', commission_pct: 30, dp_doctor: 'SAMPLE Dr Farid', tax_cat: 2, children: 2, ytd: { year: 2026, upto: '2026-11', income: 187000, epf: 20570, pcb: 27600, zakat: 0 } },
    4: { pay_type: 'hourly', rate: 12 },
    5: { pay_type: 'monthly', tax_cat: 2, children: 3, ytd: { year: 2026, upto: '2026-11', income: 46200, epf: 5082, pcb: 0, zakat: 0 } },
    6: { pay_type: 'monthly', tax_cat: 1 },
  }
  const staff = hr.staff.map(s => ({ ...s, pay: pays[s.id] ?? {} }))
  const fixed: FixedItem[] = staff.filter(s => (s.pay.pay_type ?? 'monthly') === 'monthly' && s.id !== 3).flatMap((s, i) => [
    { id: i * 4 + 1, staff_id: s.id, code: 'CLEANING', amount: 450, start_month: '2026-08', end_month: null },
    { id: i * 4 + 2, staff_id: s.id, code: 'TIER', amount: 100, start_month: '2026-08', end_month: null },
    { id: i * 4 + 3, staff_id: s.id, code: 'FULL_ATT', amount: 100, start_month: '2026-01', end_month: null },
    { id: i * 4 + 4, staff_id: s.id, code: 'PUNCTUAL', amount: 100, start_month: '2026-01', end_month: null },
  ])
  const adhoc: AdhocItem[] = [{ id: 1, staff_id: 1, month, code: 'CLAIM', amount: 85.5, note: 'Grab to supplier (receipt)' }]
  return {
    sample: true, month, staff, items: DEFAULT_PAY_ITEMS, fixed, adhoc,
    roster: hr.roster,
    // The sample part-timer (Priya) worked three 5-hour afternoons.
    attendance: [...hr.attendance, ...[1, 3, 5].map((n, i) => {
      const day = `${month}-0${n}`
      return { id: 900 + i, staff_id: 4, work_date: day, clock_in: new Date(`${day}T14:00:00+08:00`).toISOString(), clock_out: new Date(`${day}T19:00:00+08:00`).toISOString(), in_check: 'gps', out_check: 'gps', in_distance_m: 20, in_photo: null }
    })],
    holidays: hr.holidays,
    requests: hr.requests.filter(r => r.status === 'approved'), leave: hr.leave.filter(l => l.status === 'approved'),
    payslips: [], yearSlips: [],
    billings: new Map([['sample dr farid', { all: 41250, collected: 36800 }]]),
  }
}
