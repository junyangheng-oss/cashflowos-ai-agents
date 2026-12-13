// Request types — shared by server pages and the browser forms (no server-only imports here).
export const REQ_TYPES = [
  { key: 'short_hours', label: 'Short hours', hint: 'You clocked in late or clocked out early (outside your shift) — pick the day and say why. Your actual clock times are attached automatically.' },
  { key: 'incomplete', label: 'Incomplete entry', hint: 'Forgot to clock in or out — give the real times' },
  { key: 'absent', label: 'Absent', hint: 'Not coming in (not annual / medical leave)' },
  { key: 'change_shift', label: 'Change shift', hint: 'Work different hours that day — give the new shift' },
  { key: 'off_day', label: 'Off day', hint: 'Take a rostered day off' },
] as const
export type ReqType = (typeof REQ_TYPES)[number]['key']
