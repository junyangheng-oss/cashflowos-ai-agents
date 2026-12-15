import { GAZETTED, type Holiday } from './holidays'
import 'server-only'
import { supabase, supabaseConfigured } from './supabase'

// HR data: staff (synced from the staff-form Google Sheet, then completed in the
// app), leave, payroll and documents. Until supabase/hr.sql has been run, every
// reader falls back to clearly-labelled SAMPLE people so the panel can be
// previewed without touching the live database.

export type Staff = {
  id: number
  source_key: string | null
  name: string
  branch: string
  employment_type: string | null
  phone: string | null
  email: string | null
  position: string | null
  start_date: string | null
  basic_salary: number | null
  allowance: number | null
  status: string
  details: Record<string, string>
  account_id?: string | null
  pay?: import('./payroll').PaySettings
}
export type Site = { branch: string; lat: number | null; lng: number | null; radius_m: number; wifi_ips: string[] }
export type Roster = { id: number; staff_id: number; work_date: string; start_time: string; end_time: string }
export type Attendance = {
  id: number
  staff_id: number
  work_date: string
  clock_in: string
  clock_out: string | null
  in_check: string
  out_check: string | null
  in_distance_m: number | null
  in_photo: string | null
}
export type Leave = {
  id: number
  staff_id: number
  leave_type: string
  start_date: string
  end_date: string
  days: number
  reason: string | null
  status: string
  decided_by: string | null
  created_at: string
}
export type Payroll = {
  id: number
  staff_id: number
  month: string
  basic: number
  allowance: number
  commission: number
  epf_er: number
  socso_er: number
  eis_er: number
}
export type Doc = {
  id: number
  staff_id: number
  doc_type: string
  ref_no: string | null
  expiry_date: string | null
  notes: string | null
}
export { REQ_TYPES, type ReqType } from './hr-req-types'
import type { ReqType } from './hr-req-types'
import { REQ_TYPES } from './hr-req-types'
export const reqLabel = (k: string) => REQ_TYPES.find(r => r.key === k)?.label ?? k
export type HrRequest = {
  id: number
  staff_id: number
  req_type: ReqType
  work_date: string
  end_date: string | null
  start_time: string | null
  end_time: string | null
  reason: string | null
  status: 'pending' | 'approved' | 'rejected'
  decided_by: string | null
  created_at: string
}
// What a request covers, in words: "Tue 15 Dec · 15:00–19:00".
export function reqWhen(r: Pick<HrRequest, 'work_date' | 'end_date' | 'start_time' | 'end_time'>) {
  const f = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const days = r.end_date && r.end_date !== r.work_date ? `${f(r.work_date)} – ${f(r.end_date)}` : f(r.work_date)
  const t = r.start_time || r.end_time ? ` · ${r.start_time ?? '?'}–${r.end_time ?? '?'}` : ''
  return days + t
}
// Approved short hours / absence on that day -> no late, early or missed flag.
export function excuse(reqs: HrRequest[], staffId: number, date: string): HrRequest | undefined {
  return reqs.find(r => r.staff_id === staffId && r.status === 'approved' && (r.req_type === 'short_hours' || r.req_type === 'absent') &&
    r.work_date <= date && (r.end_date ?? r.work_date) >= date)
}

export type HrData = {
  sample: boolean
  staff: Staff[]
  leave: Leave[]
  payroll: Payroll[]
  docs: Doc[]
  sites: Site[]
  roster: Roster[]
  attendance: Attendance[]
  requests: HrRequest[]
  holidays: Holiday[]
}

// ---- Malaysia time (UTC+8) helpers ----
const MY = 8 * 3600_000
export const myToday = () => new Date(Date.now() + MY).toISOString().slice(0, 10)
export const myDateOf = (iso: string) => new Date(new Date(iso).getTime() + MY).toISOString().slice(0, 10)
export const myTimeOf = (iso: string) => new Date(new Date(iso).getTime() + MY).toISOString().slice(11, 16)
export const addDays = (date: string, n: number) => new Date(new Date(date + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10)
export const mondayOf = (date: string) => {
  const d = new Date(date + 'T00:00:00Z')
  return addDays(date, -((d.getUTCDay() + 6) % 7))
}
const mins = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0) }
export const GRACE_MIN = 5

// Late / early against the roster for that day (5-minute grace).
export function lateness(a: Attendance, shift: Roster | undefined): { lateMin: number; earlyMin: number } {
  if (!shift) return { lateMin: 0, earlyMin: 0 }
  const late = mins(myTimeOf(a.clock_in)) - mins(shift.start_time)
  const early = a.clock_out ? mins(shift.end_time) - mins(myTimeOf(a.clock_out)) : 0
  return { lateMin: late > GRACE_MIN ? late : 0, earlyMin: early > GRACE_MIN ? early : 0 }
}
export const hoursOf = (a: Attendance) =>
  a.clock_out ? Math.max(0, (new Date(a.clock_out).getTime() - new Date(a.clock_in).getTime()) / 3600_000) : 0

// Metres between two GPS points.
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, r = (x: number) => (x * Math.PI) / 180
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(a)))
}

export { LEAVE_TYPES, LEAVE_LABEL } from './hr-leave-types'
export const DOC_TYPES = ['APC', 'Contract', 'Work permit', 'Other'] as const

// ---- Sheet branch names -> app branch codes ("Smileage BMC" is Cheras) ----
export function branchFromSheet(v: string): string {
  const s = (v || '').toLowerCase()
  if (/bmc|cheras/.test(s)) return 'CHERAS'
  if (/eco|botani/.test(s)) return 'ECO'
  if (/sutera|skudai|jb/.test(s)) return 'SUTERA'
  if (/penang/.test(s)) return 'PENANG'
  if (/\bkl\b|klang|danau/.test(s)) return 'KL'
  return 'HQ'
}

// ---- Sensitive form answers: shown in full only to admins ----
const SENSITIVE = /nric|passport|bank account|account number|epf|socso|income tax|tax number|medical|date of birth/i
export const isSensitive = (key: string) => SENSITIVE.test(key)
export function mask(v: string): string {
  const s = String(v ?? '').trim()
  if (!s || /^(nil|no|-|n\/a|not applicable)$/i.test(s)) return s
  return s.length <= 4 ? '••••' : '••••' + s.slice(-4)
}

// ---- Malaysian Employment Act minimum leave, by completed years of service ----
export function yearsOfService(start: string | null, today = new Date()): number | null {
  if (!start) return null
  const d = new Date(start + 'T00:00:00Z')
  if (isNaN(d.getTime())) return null
  return (today.getTime() - d.getTime()) / (365.25 * 24 * 3600 * 1000)
}
export function entitlement(start: string | null): { annual: number; medical: number; known: boolean } {
  const y = yearsOfService(start)
  if (y == null) return { annual: 8, medical: 14, known: false }
  if (y < 2) return { annual: 8, medical: 14, known: true }
  if (y < 5) return { annual: 12, medical: 18, known: true }
  return { annual: 16, medical: 22, known: true }
}
// Days allowed this year for a leave type: the person's own entitlement (carried over from
// Worksy: entitled + brought forward + adjustment) when there is one, else the legal minimum.
export function leaveAllowance(s: Staff, type: 'annual' | 'medical' | 'hospitalisation', year = new Date().getUTCFullYear()): { total: number; known: boolean; own: boolean } {
  const own = s.pay?.leave_ent?.[String(year)]?.[type]
  if (own) return { total: Number(own.entitled || 0) + Number(own.bf || 0) + Number(own.adj || 0), known: true, own: true }
  if (type === 'hospitalisation') return { total: 60, known: true, own: false }
  const e = entitlement(s.start_date)
  return { total: e[type], known: e.known, own: false }
}
export function usedThisYear(leave: Leave[], staffId: number, type: string, year = new Date().getUTCFullYear()): number {
  return leave
    .filter(l => l.staff_id === staffId && l.leave_type === type && l.status === 'approved' && l.start_date.startsWith(String(year)))
    .reduce((s, l) => s + Number(l.days || 0), 0)
}

// ---- Payroll helpers ----
export const payrollTotal = (p: Payroll) =>
  Number(p.basic) + Number(p.allowance) + Number(p.commission) + Number(p.epf_er) + Number(p.socso_er) + Number(p.eis_er)
// Employer EPF default: 13% on wages up to RM5,000, 12% above (staff can override).
export const epfEmployer = (wages: number) => Math.round(wages * (wages <= 5000 ? 0.13 : 0.12))

export function daysUntil(date: string | null): number | null {
  if (!date) return null
  const d = new Date(date + 'T00:00:00Z').getTime()
  if (isNaN(d)) return null
  const t = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime()
  return Math.round((d - t) / 86400000)
}

// ---- Load everything (or the sample set before the tables exist) ----
export async function getHr(): Promise<HrData> {
  if (!supabaseConfigured) return sampleData()
  const since = addDays(myToday(), -62) // attendance + roster: last ~2 months is plenty for the screens
  const [s, l, p, d, si, ro, at, rq, ho] = await Promise.all([
    supabase.from('hr_staff').select('*').order('name'),
    supabase.from('hr_leave').select('*').order('start_date', { ascending: false }),
    supabase.from('hr_payroll').select('*').order('month', { ascending: false }),
    supabase.from('hr_documents').select('*').order('expiry_date', { ascending: true }),
    supabase.from('hr_sites').select('*'),
    supabase.from('hr_roster').select('*').gte('work_date', since),
    supabase.from('hr_attendance').select('id, staff_id, work_date, clock_in, clock_out, in_check, out_check, in_distance_m, in_photo').gte('work_date', since).order('clock_in', { ascending: false }),
    supabase.from('hr_requests').select('*').or(`status.eq.pending,work_date.gte.${since}`).order('created_at', { ascending: false }),
    supabase.from('hr_holidays').select('*').order('date'),
  ])
  // Tables not created yet (go-live not approved) -> preview with sample people.
  if (s.error || l.error || p.error || d.error || si.error || ro.error || at.error || rq.error || ho.error) return sampleData()
  return {
    sample: false,
    staff: (s.data ?? []).map(r => ({ ...r, details: r.details ?? {} })) as Staff[],
    leave: (l.data ?? []) as Leave[],
    payroll: (p.data ?? []) as Payroll[],
    docs: (d.data ?? []) as Doc[],
    sites: (si.data ?? []) as Site[],
    roster: (ro.data ?? []) as Roster[],
    attendance: (at.data ?? []) as Attendance[],
    requests: (rq.data ?? []) as HrRequest[],
    holidays: (ho.data ?? []) as Holiday[],
  }
}

export async function hrTablesReady(): Promise<boolean> {
  if (!supabaseConfigured) return false
  const { error } = await supabase.from('hr_staff').select('id').limit(1)
  return !error
}

// ---- SAMPLE people (made up; shown only in the preview) ----
function sampleData(): HrData {
  const thisMonth = new Date().toISOString().slice(0, 7)
  const y = new Date().getUTCFullYear()
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10)
  const mk = (id: number, name: string, branch: string, position: string, type: string, start: string, basic: number, allowance: number): Staff => ({
    id, source_key: null, name, branch, employment_type: type, phone: '01X-XXX XXXX', email: null,
    position, start_date: start, basic_salary: basic, allowance, status: 'active',
    details: {
      'CLINIC BRANCH': 'Smileage ' + branch, 'Employment Type': type, 'Full Name (as per IC/Passport)': name,
      'NRIC / Passport Number': '900101-01-1234', 'Date of Birth': '01/01/1990', Gender: 'Female',
      Nationality: 'Malaysian', 'Marital Status': 'Single', 'Bank Name': 'Maybank',
      'Bank Account Number': '1234 5678 9012', 'EPF Number (for part time just put NIL)': '12345678',
      'Do you have any medical conditions?': 'No',
    },
  })
  const staff = [
    mk(1, 'SAMPLE Aisyah (Dental Surgery Assistant)', 'CHERAS', 'Dental Surgery Assistant', 'Full time', '2023-03-01', 2200, 200),
    mk(2, 'SAMPLE Mei Ling (Front Desk)', 'CHERAS', 'Front Desk', 'Full time', '2025-08-15', 2000, 150),
    mk(3, 'SAMPLE Dr Farid (Dentist)', 'ECO', 'Dentist', 'Full time', '2020-01-06', 6500, 500),
    mk(4, 'SAMPLE Priya (DSA)', 'ECO', 'Dental Surgery Assistant', 'Part time', '2026-06-01', 1400, 0),
    mk(5, 'SAMPLE Hafiz (Clinic Manager)', 'KL', 'Clinic Manager', 'Full time', '2021-10-11', 4200, 400),
    mk(6, 'SAMPLE Siti (Admin)', 'HQ', 'Admin & Accounts', 'Full time', '2024-02-19', 2800, 200),
  ]
  const leave: Leave[] = [
    { id: 1, staff_id: 1, leave_type: 'annual', start_date: `${y}-11-10`, end_date: `${y}-11-12`, days: 3, reason: 'Family trip', status: 'approved', decided_by: 'Owner', created_at: `${y}-10-30` },
    { id: 2, staff_id: 3, leave_type: 'medical', start_date: `${y}-12-02`, end_date: `${y}-12-02`, days: 1, reason: 'MC', status: 'approved', decided_by: 'Owner', created_at: `${y}-12-02` },
    { id: 3, staff_id: 2, leave_type: 'annual', start_date: iso(9), end_date: iso(10), days: 2, reason: 'Wedding', status: 'pending', decided_by: null, created_at: iso(-1) },
    { id: 4, staff_id: 5, leave_type: 'emergency', start_date: iso(-3), end_date: iso(-3), days: 1, reason: 'Child sick', status: 'pending', decided_by: null, created_at: iso(-3) },
  ]
  const payroll: Payroll[] = staff.map((s, i) => {
    const wages = Number(s.basic_salary) + Number(s.allowance)
    return { id: i + 1, staff_id: s.id, month: thisMonth, basic: Number(s.basic_salary), allowance: Number(s.allowance), commission: s.position === 'Dentist' ? 3200 : 0, epf_er: epfEmployer(wages), socso_er: 40, eis_er: 5 }
  })
  const docs: Doc[] = [
    { id: 1, staff_id: 3, doc_type: 'APC', ref_no: 'APC-SAMPLE', expiry_date: `${y}-12-31`, notes: 'Renew via MDC' },
    { id: 2, staff_id: 4, doc_type: 'Contract', ref_no: null, expiry_date: iso(45), notes: 'Part-time contract' },
    { id: 3, staff_id: 5, doc_type: 'Contract', ref_no: null, expiry_date: iso(-5), notes: null },
    { id: 4, staff_id: 6, doc_type: 'Other', ref_no: null, expiry_date: iso(200), notes: 'First aid cert' },
  ]
  // A roster for this week (Mon–Sat 10:00–19:00, KL 09:00–18:00) and some punches.
  const today = myToday()
  const mon = mondayOf(today)
  const roster: Roster[] = []
  let rid = 1
  for (const s of staff) for (let i = 0; i < 6; i++) {
    if (s.employment_type === 'Part time' && i % 2) continue
    const kl = s.branch === 'KL'
    roster.push({ id: rid++, staff_id: s.id, work_date: addDays(mon, i), start_time: kl ? '09:00' : '10:00', end_time: kl ? '18:00' : '19:00' })
  }
  const at = (date: string, hhmm: string) => new Date(date + 'T' + hhmm + ':00+08:00').toISOString()
  const yest = addDays(today, -1)
  const attendance: Attendance[] = [
    { id: 1, staff_id: 1, work_date: today, clock_in: at(today, '09:56'), clock_out: null, in_check: 'gps', out_check: null, in_distance_m: 32, in_photo: null },
    { id: 2, staff_id: 2, work_date: today, clock_in: at(today, '10:14'), clock_out: null, in_check: 'wifi', out_check: null, in_distance_m: null, in_photo: null },
    { id: 3, staff_id: 3, work_date: today, clock_in: at(today, '09:48'), clock_out: null, in_check: 'selfie', out_check: null, in_distance_m: 820, in_photo: null },
    { id: 4, staff_id: 5, work_date: today, clock_in: at(today, '08:55'), clock_out: null, in_check: 'gps', out_check: null, in_distance_m: 15, in_photo: null },
    { id: 5, staff_id: 1, work_date: yest, clock_in: at(yest, '09:58'), clock_out: at(yest, '19:03'), in_check: 'gps', out_check: 'gps', in_distance_m: 20, in_photo: null },
    { id: 6, staff_id: 2, work_date: yest, clock_in: at(yest, '10:22'), clock_out: at(yest, '18:30'), in_check: 'gps', out_check: 'gps', in_distance_m: 41, in_photo: null },
    { id: 7, staff_id: 3, work_date: yest, clock_in: at(yest, '09:50'), clock_out: at(yest, '19:10'), in_check: 'wifi', out_check: 'wifi', in_distance_m: null, in_photo: null },
    { id: 8, staff_id: 5, work_date: yest, clock_in: at(yest, '09:01'), clock_out: at(yest, '18:05'), in_check: 'gps', out_check: 'gps', in_distance_m: 12, in_photo: null },
  ]
  const sites: Site[] = [
    { branch: 'CHERAS', lat: 3.0806, lng: 101.7587, radius_m: 150, wifi_ips: ['203.0.113.10'] },
    { branch: 'KL', lat: 3.1062, lng: 101.6866, radius_m: 150, wifi_ips: [] },
  ]
  const mkReq = (id: number, staff_id: number, req_type: ReqType, work_date: string, o: Partial<HrRequest> = {}): HrRequest =>
    ({ id, staff_id, req_type, work_date, end_date: null, start_time: null, end_time: null, reason: null, status: 'pending', decided_by: null, created_at: new Date().toISOString(), ...o })
  const requests: HrRequest[] = [
    mkReq(1, 2, 'incomplete', yest, { start_time: '10:00', end_time: '19:00', reason: 'Phone battery died, forgot to clock out' }),
    mkReq(2, 2, 'short_hours', yest, { start_time: '10:22', end_time: '18:30', reason: 'Took my child to the clinic in the morning, left early to fetch from school' }),
    mkReq(3, 3, 'change_shift', addDays(today, 2), { start_time: '12:00', end_time: '21:00', reason: 'Late patient list' }),
    mkReq(4, 5, 'off_day', addDays(today, 3), { reason: 'Family matter' }),
    mkReq(5, 6, 'absent', yest, { reason: 'Car broke down', status: 'approved', decided_by: 'SAMPLE Siti' }),
  ]
  return { sample: true, staff, leave, payroll, docs, sites, roster, attendance, requests, holidays: GAZETTED }
}

/** The HR record for a login. If none is linked yet, link it automatically when exactly one
 *  unlinked, active HR record has the same email (or, failing that, the same full name). */
export async function staffForAccount<T = { id: number; name: string; branch: string; status: string }>(viewer: { id: string; name: string; email: string }, cols = 'id, name, branch, status'): Promise<T | null> {
  const { data } = await supabase.from('hr_staff').select(cols).eq('account_id', viewer.id).maybeSingle()
  if (data) return data as T
  const norm = (x: string | null | undefined) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9@.]/g, ' ').replace(/\s+/g, ' ').trim()
  const { data: free } = await supabase.from('hr_staff').select('id, name, email').is('account_id', null).neq('status', 'resigned')
  const list = free ?? []
  let hit = list.filter(s => viewer.email && norm(s.email) === norm(viewer.email))
  if (hit.length !== 1) hit = list.filter(s => norm(s.name) === norm(viewer.name))
  if (hit.length !== 1) return null
  await supabase.from('hr_staff').update({ account_id: viewer.id }).eq('id', hit[0].id).is('account_id', null)
  const { data: linked } = await supabase.from('hr_staff').select(cols).eq('id', hit[0].id).maybeSingle()
  return (linked as T) ?? null
}
