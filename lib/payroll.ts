// 💰 Payroll engine — pure calculations, no database (safe to run anywhere).
// Modelled on how the clinic's current payroll (Worksy) builds a payslip:
//   earnings (salary, fixed allowances, attendance allowances, overtime, commission)
//   − employee EPF / SOCSO / EIS / SKBBK / PCB / zakat  = net pay
// plus the employer's EPF / SOCSO / EIS on top.
//
// Statutory rules (checked against Worksy payslips, Nov 2026):
//   EPF   wage rounded UP to the next RM20 (≤ RM5,000) or RM100 band, then
//         employee 11%, employer 13% (≤ RM5,000) / 12%, each rounded up to RM1.
//         Age 60+: employee 0%, employer 4%.
//   SOCSO PERKESO table: wage capped at RM6,000, taken at the middle of its
//         RM100 band; employee 0.5%, employer 1.75% (age 60+: employer 1.25% only).
//   EIS   same band, 0.2% + 0.2% (not for age 60+).
//   SKBBK optional employee-only 0.75% on the same band (shown on Worksy payslips).
//   All PERKESO amounts are rounded up to the next 5 sen.
//   PCB   LHDN computerised MTD formula (normal + additional remuneration).

export type PayType = 'monthly' | 'daily' | 'hourly'
export type PcbType = 'normal' | 'additional' | 'none'
export type PayItem = { code: string; name: string; kind: 'earning' | 'deduction'; epf: boolean; socso: boolean; eis: boolean; pcb: PcbType; sort: number }

export type PaySettings = {
  pay_type?: PayType
  rate?: number              // daily / hourly rate (monthly uses basic_salary)
  commission_pct?: number    // doctors: % of their Doctor Partner billings
  commission_base?: 'all' | 'collected'
  dp_doctor?: string         // name as it appears in Doctor Partner
  tax_cat?: 1 | 2 | 3        // 1 single · 2 married, spouse not working · 3 married, spouse working
  children?: number          // qualifying children (RM2,000 relief each)
  zakat?: number             // monthly zakat deducted through payroll
  age60?: boolean
  no_statutory?: boolean     // e.g. a doctor paid as a contractor
  skbbk?: boolean
  epf_ee_pct?: number        // default 11
  leave_ent?: Record<string, Record<string, { entitled: number; bf: number; adj: number }>> // per year, per leave type (from Worksy)
  ytd?: { year: number; upto: string; income: number; epf: number; pcb: number; zakat: number } // figures take-on (before this app)
}

// The pay items the clinic uses today, with how each one counts for EPF / SOCSO / EIS / PCB.
// Cleaning / Full Attendance / Punctuality are PCB-exempt to match Worksy's setup (its
// 'Fixed Income Tax Base' for Achel = salary + tier only). Admins can change any flag.
export const DEFAULT_PAY_ITEMS: PayItem[] = [
  { code: 'SALARY', name: 'Salary', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal', sort: 10 },
  { code: 'DAILY', name: 'Daily wages', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal', sort: 11 },
  { code: 'HOURLY', name: 'Hourly wages', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal', sort: 12 },
  { code: 'CLEANING', name: 'Cleaning Allowance', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'none', sort: 20 },
  { code: 'TIER', name: 'Tier Allowance', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal', sort: 21 },
  { code: 'FULL_ATT', name: 'Full Attendance Allowance', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'none', sort: 22 },
  { code: 'PUNCTUAL', name: 'Punctuality Allowance', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'none', sort: 23 },
  { code: 'OT15', name: 'Workday Overtime 1.5', kind: 'earning', epf: false, socso: false, eis: false, pcb: 'additional', sort: 30 },
  { code: 'OT20', name: 'Rest Day Overtime 2.0', kind: 'earning', epf: false, socso: false, eis: false, pcb: 'additional', sort: 31 },
  { code: 'PH_WORK', name: 'Public Holiday Work 2.0', kind: 'earning', epf: false, socso: false, eis: false, pcb: 'additional', sort: 32 },
  { code: 'OT30', name: 'Public Holiday Overtime 3.0', kind: 'earning', epf: false, socso: false, eis: false, pcb: 'additional', sort: 33 },
  { code: 'COMMISSION', name: 'Commission', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'additional', sort: 40 },
  { code: 'BONUS', name: 'Bonus', kind: 'earning', epf: true, socso: false, eis: false, pcb: 'additional', sort: 41 },
  { code: 'CLAIM', name: 'Claim reimbursement', kind: 'earning', epf: false, socso: false, eis: false, pcb: 'none', sort: 50 },
  { code: 'OTHER_ALLOW', name: 'Other Allowance', kind: 'earning', epf: true, socso: true, eis: true, pcb: 'normal', sort: 60 },
  { code: 'UNPAID', name: 'Unpaid leave / absence', kind: 'deduction', epf: true, socso: true, eis: true, pcb: 'normal', sort: 80 },
  { code: 'ADVANCE', name: 'Salary advance', kind: 'deduction', epf: false, socso: false, eis: false, pcb: 'none', sort: 81 },
  { code: 'OTHER_DED', name: 'Other deduction', kind: 'deduction', epf: false, socso: false, eis: false, pcb: 'none', sort: 82 },
]

const r2 = (x: number) => Math.round(x * 100) / 100
const ceilTo = (x: number, step: number) => Math.ceil(Number((x / step).toFixed(6))) * step
const ceil05 = (x: number) => r2(ceilTo(x, 0.05))

export function epf(wage: number, eePct = 11, age60 = false) {
  if (wage <= 10) return { ee: 0, er: 0 }
  const band = wage <= 5000 ? ceilTo(wage, 20) : ceilTo(wage, 100)
  const ee = age60 ? 0 : Math.ceil(Number((band * eePct / 100).toFixed(6)))
  const er = Math.ceil(Number((band * (age60 ? 4 : wage <= 5000 ? 13 : 12) / 100).toFixed(6)))
  return { ee, er }
}

export function perkeso(wage: number, age60 = false, skbbk = false) {
  const w = Math.min(wage, 6000)
  if (w <= 0) return { socso_ee: 0, socso_er: 0, eis_ee: 0, eis_er: 0, skbbk_ee: 0 }
  const step = w <= 100 ? 50 : 100
  const mid = Math.min(ceilTo(w, step) - step / 2, 5950)
  return {
    socso_ee: age60 ? 0 : ceil05(mid * 0.005),
    socso_er: ceil05(mid * (age60 ? 0.0125 : 0.0175)),
    eis_ee: age60 ? 0 : ceil05(mid * 0.002),
    eis_er: age60 ? 0 : ceil05(mid * 0.002),
    skbbk_ee: skbbk ? ceil05(mid * 0.0075) : 0,
  }
}

// ---- PCB (LHDN computerised calculation) ----
// Tax on chargeable income P for the year (YA2023+ rates; B already includes the RM400/RM800 rebate).
const BANDS: [number, number, number, number][] = [ // [from M, rate R, B cat1&3, B cat2]
  [2000000, 0.30, 528400, 528400], [600000, 0.28, 136400, 136400], [400000, 0.26, 84400, 84400],
  [100000, 0.25, 9400, 9400], [70000, 0.19, 3700, 3700], [50000, 0.11, 1500, 1500],
  [35000, 0.06, 600, 600], [20000, 0.03, -250, -650], [5000, 0.01, -400, -800],
]
export function annualTax(P: number, cat: 1 | 2 | 3 = 1) {
  const b = BANDS.find(([M]) => P > M)
  if (!b) return 0
  const [M, R, B1, B2] = b
  return (P - M) * R + (cat === 2 ? B2 : B1)
}

export type PcbInput = {
  month: number                 // 1–12
  cat: 1 | 2 | 3
  children: number
  ytd: { income: number; epf: number; pcb: number; zakat: number } // months before this one (normal + additional)
  normal: number                // Y1: this month's normal remuneration
  additional: number            // Yt: bonus, overtime, commission …
  epfNormal: number             // K1: employee EPF on the normal part
  epfAdditional: number         // Kt
  zakatNow: number
}
export function pcb(i: PcbInput) {
  const n = 12 - i.month
  const LIMIT = 4000
  const D = 9000, S = i.cat === 2 ? 4000 : 0, QC = 2000 * Math.max(0, i.children || 0)
  const K = Math.min(i.ytd.epf, LIMIT)
  const K1 = Math.min(i.epfNormal, Math.max(0, LIMIT - K))
  const K2 = n > 0 ? Math.min(K1, Math.max(0, (LIMIT - K - K1) / n)) : 0
  const Y = i.ytd.income
  const P = (Y - K) + (i.normal - K1) + (i.normal - K2) * n - (D + S + QC)
  const X = i.ytd.pcb, Z = i.ytd.zakat
  const normalMtd = Math.max(0, (annualTax(P, i.cat) - (Z + X)) / (n + 1))
  let addMtd = 0
  if (i.additional > 0) {
    const Kt = Math.min(i.epfAdditional, Math.max(0, LIMIT - (K + K1 + K2 * n)))
    const P2 = P + (i.additional - Kt)
    addMtd = Math.max(0, annualTax(P2, i.cat) - (Z + X + normalMtd * (n + 1)))
  }
  let total = ceil05(normalMtd) + ceil05(addMtd) - (i.zakatNow || 0)
  if (total < 10) total = 0 // LHDN: MTD below RM10 is not deducted
  return { pcb: r2(total), chargeable: Math.round(P) }
}

// ---- The payslip ----
export type Line = { code: string; name: string; kind: 'earning' | 'deduction'; amount: number; qty?: number; note?: string }
export type DayFact = {
  date: string
  shift?: { start: string; end: string }
  in?: string                  // HH:MM Malaysia time
  out?: string
  hours: number                // clocked hours
  holiday?: string
  excused?: boolean            // approved short hours / absent
  absentApproved?: boolean     // approved "Absent" request (unpaid)
  onLeave?: 'paid' | 'unpaid'
}
export type PayslipInput = {
  month: string                // YYYY-MM
  name: string
  basic: number
  settings: PaySettings
  items: PayItem[]
  fixed: { code: string; amount: number }[]
  adhoc: { code: string; amount: number; note?: string | null }[]
  days: DayFact[]              // every day of the month that has a shift, a punch, leave or a request
  doctorBilling?: number       // Doctor Partner billings for the commission base
  options: { overtime: boolean; absentUnpaid: boolean; attendanceRules: boolean }
  ytd: { income: number; epf: number; pcb: number; zakat: number }
}
export type Payslip = {
  lines: Line[]
  gross: number
  deductions: number            // deduction lines (positive number)
  epf_ee: number; epf_er: number
  socso_ee: number; socso_er: number
  eis_ee: number; eis_er: number
  skbbk_ee: number
  pcb: number
  zakat: number
  net: number
  employer_cost: number
  calc: {
    bases: { epf: number; socso: number; eis: number; normal: number; additional: number }
    chargeable: number
    ot: { h15: number; h20: number; ph_days: number; h30: number }
    lateDays: number; missedDays: number; unpaidDays: number; workedDays: number; workedHours: number
    notes: string[]
  }
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const floor15 = (m: number) => Math.floor(m / 15) * 15

export function computePayslip(inp: PayslipInput): Payslip {
  const s = inp.settings
  const items = new Map(inp.items.map(i => [i.code, i]))
  const item = (code: string) => items.get(code) ?? DEFAULT_PAY_ITEMS.find(i => i.code === code) ?? { code, name: code, kind: 'earning' as const, epf: false, socso: false, eis: false, pcb: 'none' as const, sort: 99 }
  const lines: Line[] = []
  const notes: string[] = []
  const add = (code: string, amount: number, extra: Partial<Line> = {}) => {
    if (!amount) return
    const it = item(code)
    lines.push({ code, name: it.name, kind: it.kind, amount: r2(it.kind === 'deduction' ? -Math.abs(amount) : amount), ...extra })
  }

  const type: PayType = s.pay_type ?? 'monthly'
  const daily = type === 'monthly' ? inp.basic / 26 : type === 'daily' ? Number(s.rate || 0) : Number(s.rate || 0) * 8
  const hourly = type === 'hourly' ? Number(s.rate || 0) : daily / 8

  // Attendance facts for the month.
  let lateDays = 0, missedDays = 0, unpaidDays = 0, leaveUnpaid = 0, workedDays = 0, workedHours = 0
  let h15 = 0, h20 = 0, h30 = 0, phDays = 0
  for (const d of inp.days) {
    if (d.in) { workedDays++; workedHours += d.hours }
    if (d.onLeave === 'unpaid' || d.absentApproved) { if (d.shift && !d.holiday) { unpaidDays++; leaveUnpaid++ } continue }
    if (d.onLeave === 'paid') continue
    if (d.shift && !d.in && !d.holiday && !d.excused) { missedDays++; if (inp.options.absentUnpaid) unpaidDays++ }
    if (d.shift && d.in && !d.excused && toMin(d.in) - toMin(d.shift.start) > 5) lateDays++
    if (type !== 'monthly' || !inp.options.overtime || !d.in || !d.out) continue
    if (d.holiday) {
      // Working on a public holiday: 2 days' wages, plus 3× for hours beyond the normal day.
      phDays++
      const normal = d.shift ? toMin(d.shift.end) - toMin(d.shift.start) : 8 * 60
      h30 += floor15(Math.max(0, d.hours * 60 - normal)) / 60
    } else if (!d.shift) {
      h20 += floor15(d.hours * 60) / 60 // rest day / not rostered: every hour at 2×
    } else {
      const extra = toMin(d.out) - toMin(d.shift.end)
      if (extra >= 30) h15 += floor15(extra) / 60 // stayed 30+ min past the shift, counted in 15-min blocks
    }
  }

  // Base pay.
  if (type === 'monthly') add('SALARY', inp.basic)
  else if (type === 'daily') add('DAILY', workedDays * daily, { qty: workedDays, note: `${workedDays} day(s) × RM${r2(daily)}` })
  else add('HOURLY', workedHours * hourly, { qty: r2(workedHours), note: `${r2(workedHours)} h × RM${r2(hourly)}` })

  // Fixed allowances (with the attendance rules for the two conditional ones).
  for (const f of inp.fixed) {
    if (inp.options.attendanceRules && f.code === 'FULL_ATT' && (missedDays + leaveUnpaid) > 0) { notes.push(`Full Attendance Allowance not paid: ${missedDays + leaveUnpaid} absent / unpaid-leave day(s)`); continue }
    if (inp.options.attendanceRules && f.code === 'PUNCTUAL' && lateDays > 0) { notes.push(`Punctuality Allowance not paid: late on ${lateDays} day(s)`); continue }
    add(f.code, f.amount)
  }

  // Overtime.
  if (h15) add('OT15', h15 * hourly * 1.5, { qty: r2(h15), note: `${r2(h15)} h × RM${r2(hourly)} × 1.5` })
  if (h20) add('OT20', h20 * hourly * 2, { qty: r2(h20), note: `${r2(h20)} h × RM${r2(hourly)} × 2` })
  if (phDays) add('PH_WORK', phDays * daily * 2, { qty: phDays, note: `${phDays} day(s) × RM${r2(daily)} × 2` })
  if (h30) add('OT30', h30 * hourly * 3, { qty: r2(h30), note: `${r2(h30)} h × RM${r2(hourly)} × 3` })

  // Doctor commission.
  if (s.commission_pct && inp.doctorBilling) add('COMMISSION', inp.doctorBilling * s.commission_pct / 100, { note: `${s.commission_pct}% of RM${r2(inp.doctorBilling)} billings` })

  // Unpaid days (monthly-rated only; daily / hourly are simply not paid for days not worked).
  if (type === 'monthly' && unpaidDays) add('UNPAID', unpaidDays * daily, { qty: unpaidDays, note: `${unpaidDays} day(s) × RM${r2(daily)}` })

  // One-off items for this month.
  for (const a of inp.adhoc) add(a.code, a.amount, { note: a.note ?? undefined })

  // Bases.
  const base = (flag: 'epf' | 'socso' | 'eis') => lines.reduce((t, l) => t + (item(l.code)[flag] ? l.amount : 0), 0)
  const pcbPart = (p: PcbType) => lines.reduce((t, l) => t + (item(l.code).pcb === p ? l.amount : 0), 0)
  const epfBase = Math.max(0, base('epf')), socsoBase = Math.max(0, base('socso')), eisBase = Math.max(0, base('eis'))
  const normal = Math.max(0, pcbPart('normal')), additional = Math.max(0, pcbPart('additional'))

  const stat = !s.no_statutory
  const e = stat ? epf(epfBase, s.epf_ee_pct ?? 11, !!s.age60) : { ee: 0, er: 0 }
  const p = stat ? perkeso(socsoBase, !!s.age60, !!s.skbbk) : { socso_ee: 0, socso_er: 0, eis_ee: 0, eis_er: 0, skbbk_ee: 0 }
  const eisOnly = stat ? perkeso(eisBase, !!s.age60) : p
  // EPF on the normal part alone, for the PCB split.
  const epfNormalBase = lines.reduce((t, l) => t + (item(l.code).epf && item(l.code).pcb === 'normal' ? l.amount : 0), 0)
  const eN = stat ? epf(Math.max(0, epfNormalBase), s.epf_ee_pct ?? 11, !!s.age60).ee : 0
  const zakat = Number(s.zakat || 0)
  const tax = pcb({
    month: Number(inp.month.slice(5, 7)), cat: s.tax_cat ?? 1, children: s.children ?? 0, ytd: inp.ytd,
    normal, additional, epfNormal: Math.min(eN, e.ee), epfAdditional: Math.max(0, e.ee - eN), zakatNow: zakat,
  })

  const gross = r2(lines.filter(l => l.kind === 'earning').reduce((t, l) => t + l.amount, 0))
  const deductions = r2(-lines.filter(l => l.kind === 'deduction').reduce((t, l) => t + l.amount, 0))
  const empDed = e.ee + p.socso_ee + eisOnly.eis_ee + p.skbbk_ee + tax.pcb + zakat
  const net = r2(gross - deductions - empDed)
  return {
    lines, gross, deductions,
    epf_ee: e.ee, epf_er: e.er, socso_ee: p.socso_ee, socso_er: p.socso_er, eis_ee: eisOnly.eis_ee, eis_er: eisOnly.eis_er,
    skbbk_ee: p.skbbk_ee, pcb: tax.pcb, zakat, net,
    employer_cost: r2(gross - deductions + e.er + p.socso_er + eisOnly.eis_er),
    calc: {
      bases: { epf: r2(epfBase), socso: r2(socsoBase), eis: r2(eisBase), normal: r2(normal), additional: r2(additional) },
      chargeable: tax.chargeable,
      ot: { h15: r2(h15), h20: r2(h20), ph_days: phDays, h30: r2(h30) },
      lateDays, missedDays, unpaidDays, workedDays, workedHours: r2(workedHours), notes,
    },
  }
}
