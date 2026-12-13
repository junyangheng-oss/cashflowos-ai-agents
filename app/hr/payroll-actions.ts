'use server'

import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { hrTablesReady } from '@/lib/hr'
import { DEFAULT_OPTIONS, computeFor, getPayrollData, payable, type PayOptions } from '@/lib/payroll-data'
import type { PaySettings, Payslip } from '@/lib/payroll'

type Res = { ok: boolean; message: string }
const NOT_LIVE = 'This is the preview. Payroll can be run after you approve go-live.'
const isMonth = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const money = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN }
const done = (message: string): Res => { revalidatePath('/hr', 'layout'); revalidatePath('/clock'); return { ok: true, message } }

// Payroll is admin-only: running it, changing pay, confirming payslips.
async function admin() {
  const viewer = await getViewer()
  if (!viewer) return { err: 'Your session has ended. Please log in again.' } as const
  if (!viewer.isAdmin) return { err: 'Only admins can run or change payroll.' } as const
  if (!(await hrTablesReady())) return { err: NOT_LIVE } as const
  return { viewer } as const
}

function row(staffId: number, month: string, p: Payslip, options: PayOptions, payDate: string | null) {
  const basic = p.lines.filter(l => ['SALARY', 'DAILY', 'HOURLY'].includes(l.code)).reduce((t, l) => t + l.amount, 0)
  const commission = p.lines.filter(l => l.code === 'COMMISSION').reduce((t, l) => t + l.amount, 0)
  return {
    staff_id: staffId, month, status: 'draft', pay_date: payDate,
    lines: p.lines, gross: p.gross, deductions: p.deductions, net: p.net,
    basic, commission, allowance: Math.round((p.gross - basic - commission - p.deductions) * 100) / 100,
    epf_ee: p.epf_ee, epf_er: p.epf_er, socso_ee: p.socso_ee, socso_er: p.socso_er, eis_ee: p.eis_ee, eis_er: p.eis_er,
    skbbk_ee: p.skbbk_ee, pcb: p.pcb, zakat: p.zakat,
    calc: { ...p.calc, options }, updated_at: new Date().toISOString(),
  }
}

// Step 1–4 of Worksy's "Process Payroll": month + pay date + what to pull → draft payslips.
export async function generatePayroll(f: { month: string; pay_date?: string; branch?: string; options?: Partial<PayOptions> }): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  if (!isMonth(f.month)) return { ok: false, message: 'Pick a month.' }
  const options = { ...DEFAULT_OPTIONS, ...(f.options ?? {}) }
  const d = await getPayrollData(f.month)
  const locked = new Set(d.payslips.filter(p => p.status === 'confirmed').map(p => p.staff_id))
  const people = d.staff.filter(s => payable(s, f.month) && (!f.branch || s.branch === f.branch) && canSeeBranch(g.viewer, s.branch) && !locked.has(s.id))
  if (!people.length) return { ok: false, message: locked.size ? 'Everyone in scope is already confirmed — unlock a payslip to redo it.' : 'Nobody to pay in that scope.' }
  const rows = people.map(s => row(s.id, f.month, computeFor(d, s, options), options, isDate(f.pay_date) ? f.pay_date : null))
  const { error } = await supabase.from('hr_payroll').upsert(rows, { onConflict: 'staff_id,month' })
  if (error) return { ok: false, message: error.message }
  return done(`✓ ${rows.length} draft payslip(s) ready${locked.size ? ` (${locked.size} confirmed left untouched)` : ''} — check them, then Confirm`)
}

// Recalculate one person's draft (after a one-off item or pay change).
async function recompute(staffId: number, month: string) {
  const d = await getPayrollData(month)
  const s = d.staff.find(x => x.id === staffId)
  const cur = d.payslips.find(p => p.staff_id === staffId)
  if (!s || !cur || cur.status === 'confirmed') return
  const options = { ...DEFAULT_OPTIONS, ...((cur.calc as { options?: PayOptions })?.options ?? {}) }
  await supabase.from('hr_payroll').upsert(row(staffId, month, computeFor(d, s, options), options, cur.pay_date), { onConflict: 'staff_id,month' })
}

export async function confirmPayroll(month: string, branch?: string): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  if (!isMonth(month)) return { ok: false, message: 'Pick a month.' }
  const { data } = await supabase.from('hr_payroll').select('id, staff_id, hr_staff!inner(branch)').eq('month', month).eq('status', 'draft')
  const ids = (data ?? []).filter(r => {
    const b = (r as unknown as { hr_staff: { branch: string } }).hr_staff.branch
    return (!branch || b === branch) && canSeeBranch(g.viewer, b)
  }).map(r => r.id)
  if (!ids.length) return { ok: false, message: 'No drafts to confirm.' }
  const { error } = await supabase.from('hr_payroll').update({ status: 'confirmed', updated_at: new Date().toISOString() }).in('id', ids)
  return error ? { ok: false, message: error.message } : done(`✓ ${ids.length} payslip(s) confirmed — staff can now see them`)
}

export async function unlockPayslip(staffId: number, month: string): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.from('hr_payroll').update({ status: 'draft', updated_at: new Date().toISOString() }).eq('staff_id', staffId).eq('month', month)
  return error ? { ok: false, message: error.message } : done('✓ Unlocked — it is a draft again')
}

export async function addAdhoc(f: { staff_id: number; month: string; code: string; amount: string; note?: string }): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  if (!isMonth(f.month)) return { ok: false, message: 'Pick a month.' }
  const amount = money(f.amount)
  if (!Number.isFinite(amount) || amount === 0) return { ok: false, message: 'Type an amount.' }
  const { data: slip } = await supabase.from('hr_payroll').select('status').eq('staff_id', f.staff_id).eq('month', f.month).maybeSingle()
  if (slip?.status === 'confirmed') return { ok: false, message: 'That payslip is confirmed — unlock it first.' }
  const { error } = await supabase.from('hr_adhoc_items').insert({ staff_id: f.staff_id, month: f.month, code: f.code, amount: Math.abs(amount), note: String(f.note ?? '').slice(0, 200) || null })
  if (error) return { ok: false, message: error.message }
  await recompute(f.staff_id, f.month)
  return done('✓ Added')
}

export async function deleteAdhoc(id: number): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const { data: a } = await supabase.from('hr_adhoc_items').select('staff_id, month').eq('id', id).maybeSingle()
  if (!a) return { ok: false, message: 'Already removed.' }
  const { data: slip } = await supabase.from('hr_payroll').select('status').eq('staff_id', a.staff_id).eq('month', a.month).maybeSingle()
  if (slip?.status === 'confirmed') return { ok: false, message: 'That payslip is confirmed — unlock it first.' }
  const { error } = await supabase.from('hr_adhoc_items').delete().eq('id', id)
  if (error) return { ok: false, message: error.message }
  await recompute(a.staff_id, a.month)
  return done('✓ Removed')
}

export async function addFixedItem(f: { staff_id: number; code: string; amount: string; start_month: string; end_month?: string }): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const amount = money(f.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: 'Type an amount.' }
  if (!isMonth(f.start_month)) return { ok: false, message: 'Pick a start month.' }
  const end = isMonth(f.end_month) ? f.end_month : null
  if (end && end < f.start_month) return { ok: false, message: 'End month is before start month.' }
  const { error } = await supabase.from('hr_fixed_items').insert({ staff_id: f.staff_id, code: f.code, amount, start_month: f.start_month, end_month: end })
  return error ? { ok: false, message: error.message } : done('✓ Fixed item added (applies from the next payroll run)')
}

export async function deleteFixedItem(id: number): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.from('hr_fixed_items').delete().eq('id', id)
  return error ? { ok: false, message: error.message } : done('✓ Removed')
}

export async function savePaySettings(staffId: number, p: PaySettings & { basic_salary?: string }): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const num = (v: unknown, max = 1e7) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined }
  const clean: PaySettings = {
    pay_type: p.pay_type === 'daily' || p.pay_type === 'hourly' ? p.pay_type : 'monthly',
    rate: num(p.rate, 10000),
    commission_pct: num(p.commission_pct, 100),
    commission_base: p.commission_base === 'collected' ? 'collected' : 'all',
    dp_doctor: String(p.dp_doctor ?? '').trim().slice(0, 80) || undefined,
    tax_cat: p.tax_cat === 2 || p.tax_cat === 3 ? p.tax_cat : 1,
    children: Math.min(20, Math.floor(num(p.children, 20) ?? 0)),
    zakat: num(p.zakat, 100000),
    age60: !!p.age60, no_statutory: !!p.no_statutory, skbbk: !!p.skbbk,
    epf_ee_pct: [0, 9, 11].includes(Number(p.epf_ee_pct)) ? Number(p.epf_ee_pct) : 11,
    ytd: p.ytd && isMonth(p.ytd.upto)
      ? { year: Number(p.ytd.upto.slice(0, 4)), upto: p.ytd.upto, income: num(p.ytd.income) ?? 0, epf: num(p.ytd.epf) ?? 0, pcb: num(p.ytd.pcb) ?? 0, zakat: num(p.ytd.zakat) ?? 0 }
      : undefined,
  }
  const up: Record<string, unknown> = { pay: clean, updated_at: new Date().toISOString() }
  if (p.basic_salary !== undefined) { const b = money(p.basic_salary); up.basic_salary = Number.isFinite(b) ? b : null }
  const { error } = await supabase.from('hr_staff').update(up).eq('id', staffId)
  return error ? { ok: false, message: error.message } : done('✓ Pay settings saved')
}

export async function savePayItem(f: { code: string; name: string; kind: string; epf: boolean; socso: boolean; eis: boolean; pcb: string }): Promise<Res> {
  const g = await admin()
  if ('err' in g) return { ok: false, message: g.err! }
  const code = String(f.code).toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 20)
  const name = String(f.name ?? '').trim().slice(0, 60)
  if (!code || !name) return { ok: false, message: 'Give a code and a name.' }
  const { error } = await supabase.from('hr_pay_items').upsert({
    code, name, kind: f.kind === 'deduction' ? 'deduction' : 'earning',
    epf: !!f.epf, socso: !!f.socso, eis: !!f.eis, pcb: ['normal', 'additional', 'none'].includes(f.pcb) ? f.pcb : 'normal',
  }, { onConflict: 'code' })
  return error ? { ok: false, message: error.message } : done('✓ Pay item saved')
}
