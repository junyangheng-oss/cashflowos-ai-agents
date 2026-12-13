// Checks a new attendance request (staff for themselves, or a manager for someone).
import { REQ_TYPES } from './hr-req-types'
import { supabase } from './supabase'

const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null
export type RequestInput = { req_type: string; work_date: string; end_date?: string; start_time?: string; end_time?: string; reason?: string }

const TIME = /^\d{1,2}:\d{2}$/
const padT = (t?: string | null) => (t && TIME.test(t.trim()) ? t.trim().padStart(5, '0') : null)

// Short hours = a clock-in late / clock-out early that already happened. Attach the
// real clock times from that day so the approver sees exactly what is excused.
export async function attachPunch(staffId: number, row: { req_type: string; work_date: string; start_time: string | null; end_time: string | null }) {
  if (row.req_type !== 'short_hours') return null
  const { data } = await supabase.from('hr_attendance').select('clock_in, clock_out').eq('staff_id', staffId).eq('work_date', row.work_date).order('clock_in').limit(1).maybeSingle()
  if (!data) return "No clock-in found on that day — use \"Incomplete entry\" (forgot to clock) or \"Absent\" instead."
  const t = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(11, 16)
  row.start_time = t(data.clock_in)
  row.end_time = data.clock_out ? t(data.clock_out) : null
  return null
}

export async function validRequest(f: RequestInput) {
  if (!REQ_TYPES.some(r => r.key === f.req_type)) return { err: 'Pick a request type.' } as const
  if (!isDate(f.work_date)) return { err: 'Pick a date.' } as const
  const end = isDate(f.end_date) && f.end_date! >= f.work_date ? f.end_date! : null
  if (end && (Date.parse(end) - Date.parse(f.work_date)) / 86400000 > 31) return { err: 'At most 31 days per request.' } as const
  const st = padT(f.start_time), et = padT(f.end_time)
  if (f.req_type === 'change_shift' && (!st || !et)) return { err: 'Give the new shift start and end.' } as const
  if (f.req_type === 'incomplete' && !st && !et) return { err: 'Give the real clock-in and/or clock-out time.' } as const
  if (st && et && st >= et && f.req_type !== 'incomplete') return { err: 'End time must be after start time.' } as const
  const reason = text(f.reason, 300)
  if (!reason) return { err: 'Please give a reason.' } as const
  return {
    row: {
      req_type: f.req_type, work_date: f.work_date,
      end_date: f.req_type === 'absent' || f.req_type === 'off_day' ? end : null,
      start_time: st, end_time: et, reason,
    },
  } as const
}

