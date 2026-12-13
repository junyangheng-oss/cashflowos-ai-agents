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
export type HrData = { sample: boolean; staff: Staff[]; leave: Leave[]; payroll: Payroll[]; docs: Doc[] }

export const LEAVE_TYPES = ['annual', 'medical', 'emergency', 'unpaid'] as const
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
  const [s, l, p, d] = await Promise.all([
    supabase.from('hr_staff').select('*').order('name'),
    supabase.from('hr_leave').select('*').order('start_date', { ascending: false }),
    supabase.from('hr_payroll').select('*').order('month', { ascending: false }),
    supabase.from('hr_documents').select('*').order('expiry_date', { ascending: true }),
  ])
  // Tables not created yet (go-live not approved) -> preview with sample people.
  if (s.error || l.error || p.error || d.error) return sampleData()
  return {
    sample: false,
    staff: (s.data ?? []).map(r => ({ ...r, details: r.details ?? {} })) as Staff[],
    leave: (l.data ?? []) as Leave[],
    payroll: (p.data ?? []) as Payroll[],
    docs: (d.data ?? []) as Doc[],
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
  return { sample: true, staff, leave, payroll, docs }
}
