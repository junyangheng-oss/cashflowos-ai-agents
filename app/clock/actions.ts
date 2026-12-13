'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { getViewer } from '@/lib/auth'
import { distanceM, hrTablesReady, myToday, type Site } from '@/lib/hr'
import { attachPunch, validRequest } from '@/lib/hr-requests'

// Staff clock themselves in/out from their own phone. Each punch must pass ONE check:
//   1) on the clinic's Wi-Fi (the internet address saved for that clinic), or
//   2) GPS within the clinic's radius (default 150 m), or
//   3) a selfie photo (asked for only when 1 and 2 both fail).
// Every rule is checked here on the server; the phone only sends what it sees.

export type ClockRes = { ok: boolean; message: string; needSelfie?: boolean }
type Where = { lat?: number | null; lng?: number | null; accuracy?: number | null; photo?: string | null }

const NOT_LIVE = 'Preview only — clock-ins are recorded after you approve go-live.'
const MAX_PHOTO = 900_000 // base64 JPEG; keeps the request under the 1 MB server-action limit

async function clientIp(): Promise<string | null> {
  const h = await headers()
  return (h.get('x-real-ip') || h.get('x-forwarded-for') || '').split(',')[0].trim() || null
}

async function me() {
  const viewer = await getViewer()
  if (!viewer) return { err: 'Your session has ended. Please log in again.' } as const
  if (!(await hrTablesReady())) return { err: NOT_LIVE } as const
  const { data: s } = await supabase.from('hr_staff').select('id, name, branch, status').eq('account_id', viewer.id).maybeSingle()
  if (!s) return { err: "Your login isn't linked to an HR record yet. Ask your manager to link it on your HR page." } as const
  if (s.status === 'resigned') return { err: 'Your HR record is marked resigned.' } as const
  return { viewer, staff: s } as const
}

// Which check passes? Returns null when a selfie is needed.
async function verify(branch: string, w: Where, staffId: number) {
  const ip = await clientIp()
  const { data } = await supabase.from('hr_sites').select('*').eq('branch', branch).maybeSingle()
  const site = data as Site | null
  if (site && ip && site.wifi_ips?.includes(ip)) return { check: 'wifi', ip, distance: null as number | null, photo: null as string | null }
  let distance: number | null = null
  if (site?.lat != null && site?.lng != null && typeof w.lat === 'number' && typeof w.lng === 'number') {
    distance = distanceM(w.lat, w.lng, site.lat, site.lng)
    // A fix that's wildly imprecise (> 500 m) can't prove you're at the clinic.
    if (distance <= site.radius_m && (w.accuracy ?? 0) <= 500) return { check: 'gps', ip, distance, photo: null }
  }
  if (w.photo && /^data:image\/jpeg;base64,/.test(w.photo) && w.photo.length <= MAX_PHOTO) {
    const bytes = Buffer.from(w.photo.split(',')[1], 'base64')
    const path = `${staffId}/${myToday()}-${Date.now()}.jpg`
    const { error } = await supabase.storage.from('hr-selfies').upload(path, bytes, { contentType: 'image/jpeg' })
    if (!error) return { check: 'selfie', ip, distance, photo: path }
  }
  return null
}

const why = (branchSet: boolean) =>
  branchSet
    ? "You don't seem to be at the clinic (not on its Wi-Fi, GPS too far or off). Take a quick selfie to clock in."
    : "Your clinic's location and Wi-Fi haven't been set up yet. Take a quick selfie to clock in."

export async function clockIn(w: Where): Promise<ClockRes> {
  const m = await me()
  if ('err' in m) return { ok: false, message: m.err! }
  const { data: open } = await supabase.from('hr_attendance').select('id').eq('staff_id', m.staff.id).is('clock_out', null).gte('work_date', myToday()).maybeSingle()
  if (open) return { ok: false, message: "You're already clocked in." }
  const v = await verify(m.staff.branch, w, m.staff.id)
  if (!v) {
    const { data: site } = await supabase.from('hr_sites').select('branch').eq('branch', m.staff.branch).maybeSingle()
    return { ok: false, needSelfie: true, message: why(!!site) }
  }
  const { error } = await supabase.from('hr_attendance').insert({
    staff_id: m.staff.id, work_date: myToday(), clock_in: new Date().toISOString(), in_check: v.check,
    in_lat: w.lat ?? null, in_lng: w.lng ?? null, in_distance_m: v.distance, in_ip: v.ip, in_photo: v.photo,
  })
  if (error) return { ok: false, message: error.message }
  revalidatePath('/clock')
  return { ok: true, message: `✓ Clocked in (${v.check === 'gps' ? `GPS, ${v.distance} m from clinic` : v.check === 'wifi' ? 'clinic Wi-Fi' : 'selfie'})` }
}

export async function clockOut(w: Where): Promise<ClockRes> {
  const m = await me()
  if ('err' in m) return { ok: false, message: m.err! }
  // The open punch from today (or a night shift that started yesterday).
  const since = new Date(Date.now() - 20 * 3600_000).toISOString()
  const { data: open } = await supabase.from('hr_attendance').select('id').eq('staff_id', m.staff.id).is('clock_out', null).gte('clock_in', since).order('clock_in', { ascending: false }).limit(1).maybeSingle()
  if (!open) return { ok: false, message: "You're not clocked in." }
  const v = await verify(m.staff.branch, w, m.staff.id)
  if (!v) {
    const { data: site } = await supabase.from('hr_sites').select('branch').eq('branch', m.staff.branch).maybeSingle()
    return { ok: false, needSelfie: true, message: why(!!site).replace('clock in', 'clock out') }
  }
  const { error } = await supabase.from('hr_attendance').update({ clock_out: new Date().toISOString(), out_check: v.check, out_photo: v.photo }).eq('id', open.id)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/clock')
  return { ok: true, message: '✓ Clocked out. Thank you!' }
}

// Staff ask for short hours / incomplete entry / absent / change shift / off day.
export async function submitRequest(f: { req_type: string; work_date: string; end_date?: string; start_time?: string; end_time?: string; reason?: string }): Promise<ClockRes> {
  const m = await me()
  if ('err' in m) return { ok: false, message: m.err! }
  const v = await validRequest(f)
  if ('err' in v) return { ok: false, message: v.err! }
  const row = { ...v.row }
  const bad = await attachPunch(m.staff.id, row)
  if (bad) return { ok: false, message: bad }
  const { error } = await supabase.from('hr_requests').insert({ ...row, staff_id: m.staff.id, requested_by: m.viewer.id })
  if (error) return { ok: false, message: error.message }
  revalidatePath('/clock')
  revalidatePath('/hr', 'layout')
  return { ok: true, message: '✓ Sent — your manager will approve or reject it.' }
}
