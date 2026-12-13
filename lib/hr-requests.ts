// Checks a new attendance request (staff for themselves, or a manager for someone).
import { REQ_TYPES } from './hr-req-types'

const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null
export type RequestInput = { req_type: string; work_date: string; end_date?: string; start_time?: string; end_time?: string; reason?: string }

const TIME = /^\d{1,2}:\d{2}$/
const padT = (t?: string | null) => (t && TIME.test(t.trim()) ? t.trim().padStart(5, '0') : null)

export async function validRequest(f: RequestInput) {
  if (!REQ_TYPES.some(r => r.key === f.req_type)) return { err: 'Pick a request type.' } as const
  if (!isDate(f.work_date)) return { err: 'Pick a date.' } as const
  const end = isDate(f.end_date) && f.end_date! >= f.work_date ? f.end_date! : null
  if (end && (Date.parse(end) - Date.parse(f.work_date)) / 86400000 > 31) return { err: 'At most 31 days per request.' } as const
  const st = padT(f.start_time), et = padT(f.end_time)
  if (f.req_type === 'short_hours' && (!st || !et)) return { err: 'Give the hours you will be away (from – to).' } as const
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

