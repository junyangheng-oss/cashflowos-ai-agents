'use server'

import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { BRANCH_CODES, effectiveLevel } from '@/lib/access'
import { DOC_TYPES, LEAVE_TYPES, epfEmployer, hrTablesReady } from '@/lib/hr'

type Res = { ok: boolean; message: string }
const NOT_LIVE = 'This is the preview. Saving starts after you approve go-live.'
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const money = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null

// Every HR write: logged in, HR "View + Edit" (admins always), tables exist, and
// the staff member is in a branch this person can see.
async function guard(staffId?: number) {
  const viewer = await getViewer()
  if (!viewer) return { err: 'Your session has ended. Please log in again.' } as const
  if (effectiveLevel(viewer, 'hr') !== 'edit') return { err: "Your role can't edit HR." } as const
  if (!(await hrTablesReady())) return { err: NOT_LIVE } as const
  if (staffId != null) {
    const { data } = await supabase.from('hr_staff').select('id, branch').eq('id', staffId).maybeSingle()
    if (!data) return { err: 'That staff member no longer exists.' } as const
    if (!canSeeBranch(viewer, data.branch)) return { err: "That person isn't in your branch." } as const
  }
  return { viewer } as const
}
const done = (message: string): Res => {
  revalidatePath('/hr', 'layout')
  return { ok: true, message }
}

export async function addStaff(f: { name: string; branch: string; position?: string; employment_type?: string; phone?: string; start_date?: string }): Promise<Res> {
  const g = await guard()
  if ('err' in g) return { ok: false, message: g.err! }
  const name = text(f.name, 120)
  if (!name) return { ok: false, message: 'Type a name.' }
  const branch = BRANCH_CODES.includes(f.branch) ? f.branch : 'HQ'
  if (!canSeeBranch(g.viewer, branch)) return { ok: false, message: 'You can only add staff to your own branch.' }
  const { error } = await supabase.from('hr_staff').insert({
    name, branch, position: text(f.position), employment_type: text(f.employment_type), phone: text(f.phone, 40),
    start_date: isDate(f.start_date) ? f.start_date : null,
  })
  return error ? { ok: false, message: error.message } : done('✓ Staff added')
}

export async function updateStaff(id: number, f: { position?: string; start_date?: string; basic_salary?: string; allowance?: string; status?: string; branch?: string; phone?: string }): Promise<Res> {
  const g = await guard(id)
  if ('err' in g) return { ok: false, message: g.err! }
  const up: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (f.position !== undefined) up.position = text(f.position)
  if (f.phone !== undefined) up.phone = text(f.phone, 40)
  if (f.start_date !== undefined) up.start_date = isDate(f.start_date) ? f.start_date : null
  if (f.basic_salary !== undefined) up.basic_salary = f.basic_salary === '' ? null : money(f.basic_salary)
  if (f.allowance !== undefined) up.allowance = f.allowance === '' ? null : money(f.allowance)
  if (f.status !== undefined) up.status = f.status === 'resigned' ? 'resigned' : 'active'
  if (f.branch !== undefined && BRANCH_CODES.includes(f.branch)) {
    if (!g.viewer.allBranches) return { ok: false, message: 'Only all-branch roles can move staff between branches.' }
    up.branch = f.branch
  }
  const { error } = await supabase.from('hr_staff').update(up).eq('id', id)
  return error ? { ok: false, message: error.message } : done('✓ Saved')
}

export async function addLeave(f: { staff_id: number; leave_type: string; start_date: string; end_date: string; days: string; reason?: string }): Promise<Res> {
  const g = await guard(f.staff_id)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!(LEAVE_TYPES as readonly string[]).includes(f.leave_type)) return { ok: false, message: 'Pick a leave type.' }
  if (!isDate(f.start_date) || !isDate(f.end_date) || f.end_date < f.start_date) return { ok: false, message: 'Check the dates.' }
  const days = money(f.days)
  if (!(days > 0 && days <= 365)) return { ok: false, message: 'Days must be more than 0.' }
  const { error } = await supabase.from('hr_leave').insert({
    staff_id: f.staff_id, leave_type: f.leave_type, start_date: f.start_date, end_date: f.end_date, days, reason: text(f.reason), status: 'pending',
  })
  return error ? { ok: false, message: error.message } : done('✓ Leave request added')
}

export async function decideLeave(id: number, decision: 'approved' | 'rejected'): Promise<Res> {
  const { data: l } = await supabase.from('hr_leave').select('id, staff_id, status').eq('id', id).maybeSingle()
  if (!l) return { ok: false, message: 'That request no longer exists.' }
  const g = await guard(l.staff_id)
  if ('err' in g) return { ok: false, message: g.err! }
  if (l.status !== 'pending') return { ok: false, message: 'Already decided.' }
  const { error } = await supabase.from('hr_leave').update({ status: decision, decided_by: g.viewer.name }).eq('id', id).eq('status', 'pending')
  return error ? { ok: false, message: error.message } : done(decision === 'approved' ? '✓ Approved' : '✓ Rejected')
}

export async function savePayroll(f: { staff_id: number; month: string; basic: string; allowance: string; commission: string; epf_er: string; socso_er: string; eis_er: string }): Promise<Res> {
  const g = await guard(f.staff_id)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!/^\d{4}-\d{2}$/.test(f.month)) return { ok: false, message: 'Pick a month.' }
  const basic = money(f.basic), allowance = money(f.allowance)
  const row = {
    staff_id: f.staff_id, month: f.month, basic, allowance, commission: money(f.commission),
    // Blank employer EPF = the standard rate on basic + allowance.
    epf_er: f.epf_er === '' ? epfEmployer(basic + allowance) : money(f.epf_er),
    socso_er: money(f.socso_er), eis_er: money(f.eis_er),
  }
  const { error } = await supabase.from('hr_payroll').upsert(row, { onConflict: 'staff_id,month' })
  return error ? { ok: false, message: error.message } : done('✓ Payroll saved')
}

export async function addDoc(f: { staff_id: number; doc_type: string; ref_no?: string; expiry_date?: string; notes?: string }): Promise<Res> {
  const g = await guard(f.staff_id)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!(DOC_TYPES as readonly string[]).includes(f.doc_type)) return { ok: false, message: 'Pick a document type.' }
  const { error } = await supabase.from('hr_documents').insert({
    staff_id: f.staff_id, doc_type: f.doc_type, ref_no: text(f.ref_no, 80), expiry_date: isDate(f.expiry_date) ? f.expiry_date : null, notes: text(f.notes),
  })
  return error ? { ok: false, message: error.message } : done('✓ Document added')
}

export async function deleteDoc(id: number): Promise<Res> {
  const { data: d } = await supabase.from('hr_documents').select('id, staff_id').eq('id', id).maybeSingle()
  if (!d) return { ok: false, message: 'Already removed.' }
  const g = await guard(d.staff_id)
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.from('hr_documents').delete().eq('id', id)
  return error ? { ok: false, message: error.message } : done('✓ Removed')
}

// ---------------- Clock-in setup, roster, login link ----------------

async function siteGuard(branch: string) {
  const g = await guard()
  if ('err' in g) return g
  if (!BRANCH_CODES.includes(branch)) return { err: 'Unknown branch.' } as const
  if (!canSeeBranch(g.viewer, branch)) return { err: "That isn't your branch." } as const
  return g
}

// Stand inside the clinic and press "Use my location" — saves the clinic's GPS point.
export async function saveSiteLocation(branch: string, lat: number, lng: number, radius_m?: number): Promise<Res> {
  const g = await siteGuard(branch)
  if ('err' in g) return { ok: false, message: g.err! }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, message: 'Location not available — allow location and try again.' }
  const r = Math.min(1000, Math.max(50, Math.round(Number(radius_m) || 150)))
  const { error } = await supabase.from('hr_sites').upsert({ branch, lat, lng, radius_m: r, updated_at: new Date().toISOString() }, { onConflict: 'branch' })
  return error ? { ok: false, message: error.message } : done('✓ Clinic location saved')
}

// Connected to the clinic Wi-Fi? Press "Use this Wi-Fi" — saves its internet address.
export async function addSiteWifi(branch: string): Promise<Res> {
  const g = await siteGuard(branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const { headers } = await import('next/headers')
  const h = await headers()
  const ip = (h.get('x-real-ip') || h.get('x-forwarded-for') || '').split(',')[0].trim()
  if (!ip) return { ok: false, message: "Couldn't read this network's address." }
  const { data } = await supabase.from('hr_sites').select('wifi_ips').eq('branch', branch).maybeSingle()
  const ips = Array.from(new Set([...(data?.wifi_ips ?? []), ip])).slice(-5)
  const { error } = await supabase.from('hr_sites').upsert({ branch, wifi_ips: ips, updated_at: new Date().toISOString() }, { onConflict: 'branch' })
  return error ? { ok: false, message: error.message } : done(`✓ Saved this Wi-Fi (${ip})`)
}

export async function clearSiteWifi(branch: string): Promise<Res> {
  const g = await siteGuard(branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const { error } = await supabase.from('hr_sites').upsert({ branch, wifi_ips: [], updated_at: new Date().toISOString() }, { onConflict: 'branch' })
  return error ? { ok: false, message: error.message } : done('✓ Wi-Fi list cleared')
}

// Save one week's roster for a branch. cells: "10:00-19:00" or "" (off).
export async function saveRoster(branch: string, cells: { staff_id: number; date: string; value: string }[]): Promise<Res> {
  const g = await siteGuard(branch)
  if ('err' in g) return { ok: false, message: g.err! }
  const ids = Array.from(new Set(cells.map(c => c.staff_id)))
  const { data: mine } = await supabase.from('hr_staff').select('id').in('id', ids).eq('branch', branch)
  const allowed = new Set((mine ?? []).map(m => m.id))
  const ok = cells.filter(c => allowed.has(c.staff_id) && isDate(c.date))
  const bad = ok.find(c => c.value.trim() && !/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(c.value.trim()))
  if (bad) return { ok: false, message: `"${bad.value}" isn't a shift. Use e.g. 10:00-19:00, or leave blank for off.` }
  const pad = (t: string) => t.trim().padStart(5, '0')
  const dates = Array.from(new Set(ok.map(c => c.date)))
  const del = await supabase.from('hr_roster').delete().in('staff_id', [...allowed]).in('work_date', dates)
  if (del.error) return { ok: false, message: del.error.message }
  const rows = ok.filter(c => c.value.trim()).map(c => {
    const [a, b] = c.value.split('-')
    return { staff_id: c.staff_id, work_date: c.date, start_time: pad(a), end_time: pad(b) }
  })
  if (rows.length) {
    const { error } = await supabase.from('hr_roster').insert(rows)
    if (error) return { ok: false, message: error.message }
  }
  return done(`✓ Roster saved (${rows.length} shifts)`)
}

// Link a staff member to their app login, so they can clock themselves in.
export async function linkAccount(staffId: number, accountId: string | null): Promise<Res> {
  const g = await guard(staffId)
  if ('err' in g) return { ok: false, message: g.err! }
  if (accountId && !/^[0-9a-f-]{36}$/i.test(accountId)) return { ok: false, message: 'Pick a login.' }
  if (accountId) await supabase.from('hr_staff').update({ account_id: null }).eq('account_id', accountId)
  const { error } = await supabase.from('hr_staff').update({ account_id: accountId }).eq('id', staffId)
  return error ? { ok: false, message: error.message } : done(accountId ? '✓ Login linked' : '✓ Login unlinked')
}
