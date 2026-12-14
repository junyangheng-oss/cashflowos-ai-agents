// 👉 The HR tab: staff directory (synced from the staff-form sheet), leave,
// payroll cost and documents. Admins always see it; other roles only if the
// Admin tab switches HR on for them, and then only their own branch.
import Link from 'next/link'
import Stat from '@/app/_components/Stat'
import { requireTab, scopeRows } from '@/lib/auth'
import { BRANCHES, branchName } from '@/lib/access'
import { rm } from '@/lib/records'
import { LEAVE_LABEL, addDays, daysUntil, excuse, getHr, hoursOf, lateness, mondayOf, myTimeOf, myToday, leaveAllowance, payrollTotal, reqLabel, reqWhen, usedThisYear, type Staff } from '@/lib/hr'
import { BRANCH_STATE, STATE_NAME, holidayFor, type StateCode } from '@/lib/holidays'
import { AddDocForm, AddHolidayForm, AddLeaveForm, AddStaffForm, DecideLeave, DecideRequest, DeleteDoc, DeleteHoliday, RequestForm, RosterGrid, SiteSetup } from './Forms'
import PayrollSection from './PayrollSection'

export const dynamic = 'force-dynamic'

const SECTIONS = [
  { key: 'staff', label: '👥 Staff' },
  { key: 'attendance', label: '⏱ Attendance' },
  { key: 'roster', label: '🗓 Roster' },
  { key: 'requests', label: '📨 Requests' },
  { key: 'holidays', label: '🎌 Holidays' },
  { key: 'leave', label: '🌴 Leave' },
  { key: 'payroll', label: '💵 Payroll' },
  { key: 'docs', label: '📄 Documents' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1] ?? k.slice(5, 7)} ${k.slice(0, 4)}`
const expiryPill = (d: number | null) =>
  d == null ? <span className="pill">no date</span>
  : d < 0 ? <span className="pill expired">expired {-d}d ago</span>
  : d <= 30 ? <span className="pill overdue">{d} days left</span>
  : d <= 60 ? <span className="pill pending">{d} days left</span>
  : <span className="pill done">{d} days left</span>

// Attendance colours (status → colour, emoji, label), in display order.
const ATT = {
  working: { label: 'Working now', emoji: '🟢', c: '#2e9e5b' },
  late: { label: 'Late', emoji: '⏰', c: '#d08a1e' },
  missed: { label: 'No clock-in', emoji: '❌', c: '#d0453a' },
  early: { label: 'Left early', emoji: '🏃', c: '#e06b2d' },
  ontime: { label: 'On time', emoji: '✅', c: '#3a8f8a' },
  excused: { label: 'Excused', emoji: '📝', c: '#4a7bd0' },
  holiday: { label: 'Public holiday', emoji: '🎌', c: '#8a5cc7' },
  upcoming: { label: 'Shift not started', emoji: '🕒', c: '#8c8c8c' },
} as const
type AttKey = keyof typeof ATT
const ATT_ORDER = Object.keys(ATT) as AttKey[]
const chip = (c: string, small = false): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: small ? '2px 8px' : '4px 10px', borderRadius: 99,
  fontSize: small ? 12 : 13, background: c + '22', color: c, border: `1px solid ${c}55`, whiteSpace: 'nowrap', fontWeight: 600,
})

export default async function HR({ searchParams }: { searchParams: Promise<{ s?: string; m?: string; d?: string; w?: string; b?: string }> }) {
  const { viewer, level } = await requireTab('hr')
  const canEdit = level === 'edit'
  const sp = await searchParams
  const section: SectionKey = (SECTIONS.find(x => x.key === sp.s)?.key ?? 'staff') as SectionKey

  const data = await getHr()
  const staff = scopeRows(viewer, data.staff)
  const ids = new Set(staff.map(s => s.id))
  const leave = data.leave.filter(l => ids.has(l.staff_id))
  const payroll = data.payroll.filter(p => ids.has(p.staff_id))
  const docs = data.docs.filter(d => ids.has(d.staff_id))
  const byId = new Map(staff.map(s => [s.id, s]))
  const active = staff.filter(s => s.status !== 'resigned')
  const opts = active.map(s => ({ id: s.id, name: s.name }))
  const myBranches = viewer.allBranches ? BRANCHES.map(b => b.code) : [viewer.branch]

  const today = new Date().toISOString().slice(0, 10)
  const onLeaveToday = leave.filter(l => l.status === 'approved' && l.start_date <= today && l.end_date >= today).length
  const pendingLeave = leave.filter(l => l.status === 'pending')
  const months = Array.from(new Set(payroll.map(p => p.month))).sort().reverse()
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : months[0] ?? today.slice(0, 7)
  const monthPay = payroll.filter(p => p.month === month)
  const payTotal = monthPay.reduce((s, p) => s + payrollTotal(p), 0)
  const expiring = docs.filter(d => { const n = daysUntil(d.expiry_date); return n != null && n <= 60 })

  // ---- Attendance + roster ----
  const roster = data.roster.filter(r => ids.has(r.staff_id))
  const requests = data.requests.filter(r => ids.has(r.staff_id))
  const pendingReq = requests.filter(r => r.status === 'pending').sort((a, b) => a.work_date.localeCompare(b.work_date))
  const myStates = Array.from(new Set(myBranches.map(b => BRANCH_STATE[b] ?? 'SGR'))) as StateCode[]
  const attendance = data.attendance.filter(a => ids.has(a.staff_id))
  const myDay = myToday()
  const day = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : myDay
  const shiftOf = (staffId: number, date: string) => roster.find(r => r.staff_id === staffId && r.work_date === date)
  const inNow = attendance.filter(a => !a.clock_out && a.work_date >= addDays(myDay, -1))
  const nowMin = Number(new Date(Date.now() + 8 * 3600_000).toISOString().slice(11, 13)) * 60 + Number(new Date(Date.now() + 8 * 3600_000).toISOString().slice(14, 16))
  const dayRows = active.map(s => {
    const shift = shiftOf(s.id, day)
    const punch = attendance.find(a => a.staff_id === s.id && a.work_date === day)
    const started = day < myDay || (day === myDay && shift && nowMin > Number(shift.start_time.slice(0, 2)) * 60 + Number(shift.start_time.slice(3, 5)) + 5)
    const holiday = holidayFor(data.holidays, s.branch, day)
    const ex = excuse(requests, s.id, day)
    const l = punch && !ex ? lateness(punch, shift) : { lateMin: 0, earlyMin: 0 }
    return { s, shift, punch, holiday, ex, missed: !!shift && !punch && !!started && !holiday && !ex, ...l }
  }).filter(r => r.shift || r.punch || r.ex)
  const lateToday = dayRows.filter(r => r.lateMin || r.missed).length
  const curMonth = myDay.slice(0, 7)
  const monthHours = (staffId: number, m: string) => attendance.filter(a => a.staff_id === staffId && a.work_date.startsWith(m)).reduce((t, a) => t + hoursOf(a), 0)
  // Colour-coded status per person for the day, then grouped by branch.
  const statusOf = (r: (typeof dayRows)[number]): AttKey =>
    r.holiday && !r.punch ? 'holiday'
    : r.ex ? 'excused'
    : r.missed ? 'missed'
    : r.punch && !r.punch.clock_out && day === myDay ? 'working'
    : r.punch ? (r.lateMin ? 'late' : r.earlyMin ? 'early' : 'ontime')
    : 'upcoming'
  const dayAll = dayRows.map(r => ({ ...r, status: statusOf(r) }))
  const countOf = (list: { status: AttKey }[]) => list.reduce((c, r) => ({ ...c, [r.status]: (c[r.status] ?? 0) + 1 }), {} as Partial<Record<AttKey, number>>)
  const dayByBranch = BRANCHES.map(b => {
    const rows = dayAll.filter(r => (r.s.branch || 'HQ') === b.code).sort((x, y) => ATT_ORDER.indexOf(x.status) - ATT_ORDER.indexOf(y.status) || x.s.name.localeCompare(y.s.name))
    return { code: b.code, name: b.name, rows, count: countOf(rows) }
  }).filter(g => g.rows.length)
  const monthRows = active.map(s => {
    const mine = attendance.filter(a => a.staff_id === s.id && a.work_date.startsWith(curMonth))
    return {
      s,
      days: new Set(mine.map(a => a.work_date)).size,
      hours: monthHours(s.id, curMonth),
      ph: mine.filter(a => holidayFor(data.holidays, s.branch, a.work_date)).reduce((t, a) => t + hoursOf(a), 0),
      late: mine.filter(a => !excuse(requests, s.id, a.work_date) && lateness(a, shiftOf(s.id, a.work_date)).lateMin > 0).length,
    }
  })
  const monthMax = Math.max(0, ...monthRows.map(r => r.hours))
  const monthByBranch = BRANCHES.map(b => {
    const rows = monthRows.filter(r => (r.s.branch || 'HQ') === b.code).sort((x, y) => y.hours - x.hours)
    return { code: b.code, name: b.name, rows, hours: rows.reduce((t, r) => t + r.hours, 0), late: rows.reduce((t, r) => t + r.late, 0) }
  }).filter(g => g.rows.length)
  // Attendance shows one branch at a time, picked with buttons (like the HR tabs).
  const attBranches = BRANCHES.filter(b => myBranches.includes(b.code) && active.some(s => (s.branch || 'HQ') === b.code))
  const attBranch = sp.b && attBranches.some(b => b.code === sp.b) ? sp.b : (dayByBranch[0]?.code ?? attBranches[0]?.code ?? myBranches[0])
  const attIssues = (code: string) => { const c = dayByBranch.find(g => g.code === code)?.count ?? {}; return (c.missed ?? 0) + (c.late ?? 0) + (c.early ?? 0) }
  const attLink = (d: string, b = attBranch) => `/hr?s=attendance&d=${d}&b=${b}`
  const dayShown = dayByBranch.filter(g => g.code === attBranch)
  const monthShown = monthByBranch.filter(g => g.code === attBranch)
  const shownCount = dayShown[0]?.count ?? {}
  const week = sp.w && /^\d{4}-\d{2}-\d{2}$/.test(sp.w) ? mondayOf(sp.w) : mondayOf(myDay)
  const weekDays = Array.from({ length: 7 }, (_, i) => { const d = addDays(week, i); return { date: d, label: new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) } })
  const rosterBranch = sp.b && myBranches.includes(sp.b) ? sp.b : (myBranches.find(b => active.some(s => s.branch === b)) ?? myBranches[0])
  const rosterPeople = active.filter(s => s.branch === rosterBranch)
  const rosterDays = weekDays.map(d => { const hol = holidayFor(data.holidays, rosterBranch, d.date); return hol ? { ...d, label: `${d.label} 🎌 ${hol}` } : d })
  const rosterInitial: Record<string, string> = {}
  for (const r of roster) if (r.work_date >= week && r.work_date <= addDays(week, 6)) rosterInitial[`${r.staff_id}|${r.work_date}`] = `${r.start_time}-${r.end_time}`

  // Staff grouped by branch (usual order), active first.
  const groups = BRANCHES.map(b => ({
    code: b.code, name: b.name,
    list: staff.filter(s => (s.branch || 'HQ') === b.code).sort((a, c) => Number(a.status === 'resigned') - Number(c.status === 'resigned') || a.name.localeCompare(c.name)),
  })).filter(g => g.list.length > 0)

  const tabLink = (k: string) => `/hr?s=${k}${k === 'payroll' ? `&m=${month}` : ''}`

  return (
    <>
      <h1 className="ph">HR 👥</h1>
      <p className="cap">Staff, leave, payroll cost and documents{viewer.allBranches ? ' — all branches' : ` — ${branchName(viewer.branch)}`}.</p>

      {data.sample ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview</b> with made-up SAMPLE people. Your real staff (from the Employee Personal Details Form sheet) load
          after you approve go-live; until then nothing is saved.
        </div>
      ) : null}

      <div className="grid">
        <Stat label="Active staff" value={active.length} href="/hr?s=staff" />
        <Stat label="Clocked in now" value={inNow.length} href="/hr?s=attendance" />
        <Stat label={`Late / missed ${day === myDay ? "today" : day}`} value={lateToday} yes={lateToday > 0} href="/hr?s=attendance" />
        <Stat label="Requests waiting" value={pendingReq.length} yes={pendingReq.length > 0} href="/hr?s=requests" />
        <Stat label="On leave today" value={onLeaveToday} href="/hr?s=leave" />
        <Stat label="Leave waiting for OK" value={pendingLeave.length} yes={pendingLeave.length > 0} href="/hr?s=leave" />
        <Stat label={`Payroll cost · ${monthLabel(month)}`} value={rm(payTotal)} href={`/hr?s=payroll&m=${month}`} />
        <Stat label="Documents expiring ≤60 days" value={expiring.length} yes={expiring.length > 0} href="/hr?s=docs" />
      </div>

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '18px 0 6px' }}>
        {SECTIONS.map(x => (
          <Link key={x.key} href={tabLink(x.key)} className={`btn ${section === x.key ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none' }}>{x.label}</Link>
        ))}
      </nav>

      {section === 'staff' ? (
        <>
          {canEdit ? <AddStaffForm branches={myBranches} /> : null}
          {groups.length === 0 ? <div className="empty">No staff yet.</div> : null}
          {groups.map(g => (
            <details key={g.code} open={groups.length === 1 || undefined} style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', padding: '8px 4px', fontSize: 16 }}>
                <b>{g.name}</b>
                <span style={{ color: 'var(--ink-soft)', fontSize: 14, marginLeft: 10 }}>
                  {g.list.filter(s => s.status !== 'resigned').length} active{g.list.some(s => s.status === 'resigned') ? ` · ${g.list.filter(s => s.status === 'resigned').length} resigned` : ''}
                </span>
              </summary>
              <table className="tbl">
                <thead><tr><th>Name</th><th>Position</th><th>Type</th><th>Started</th><th>Phone</th><th>Status</th></tr></thead>
                <tbody>
                  {g.list.map(s => (
                    <tr key={s.id}>
                      <td data-label="Name"><Link href={`/hr/staff/${s.id}`}>{s.name}</Link></td>
                      <td data-label="Position">{s.position || <span style={{ color: 'var(--ink-soft)' }}>add</span>}</td>
                      <td data-label="Type">{s.employment_type || '—'}</td>
                      <td data-label="Started">{s.start_date || '—'}</td>
                      <td data-label="Phone">{s.phone || '—'}</td>
                      <td data-label="Status"><span className={`pill ${s.status === 'resigned' ? 'lost' : 'active'}`}>{s.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </>
      ) : null}

      {section === 'attendance' ? (
        <>
          {/* Day view: one colour-coded table per branch */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '18px 0 10px', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 17 }}>📋 {day === myDay ? 'Today' : new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })}</h2>
            <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={attLink(addDays(day, -1))}>← Previous day</Link>
            {day < myDay ? <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={attLink(addDays(day, 1))}>Next day →</Link> : null}
            {day !== myDay ? <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={attLink(myDay)}>Today</Link> : null}
          </div>
          <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '4px 0 12px' }}>
            {attBranches.map(b => {
              const n = attIssues(b.code)
              return (
                <Link key={b.code} href={attLink(day, b.code)} className={`btn ${attBranch === b.code ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  🏥 {b.name}
                  {n ? <span title="late, no clock-in or left early" style={{ background: ATT.missed.c, color: '#fff', borderRadius: 99, fontSize: 11, padding: '1px 7px', fontWeight: 700 }}>{n}</span> : null}
                </Link>
              )
            })}
          </nav>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '0 0 12px' }}>
            {ATT_ORDER.filter(k => shownCount[k]).map(k => (
              <span key={k} style={chip(ATT[k].c)}>{ATT[k].emoji} {ATT[k].label} <b>{shownCount[k]}</b></span>
            ))}
            {dayShown.length === 0 ? <span className="cap">Nobody rostered or clocked in at {branchName(attBranch)} on this day.</span> : null}
          </div>
          {dayShown.map(g => (
            <details key={g.code} open style={{ marginTop: 12, border: '1px solid var(--line, #e6e1d6)', borderRadius: 14, overflow: 'hidden', background: 'var(--card, #fff)' }}>
              <summary style={{ cursor: 'pointer', padding: '10px 14px', fontSize: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <b>🏥 {g.name}</b>
                <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {ATT_ORDER.filter(k => g.count[k]).map(k => <span key={k} title={ATT[k].label} style={chip(ATT[k].c, true)}>{ATT[k].emoji} {g.count[k]}</span>)}
                </span>
                <span style={{ flex: '1 1 120px', display: 'flex', height: 8, borderRadius: 99, overflow: 'hidden', background: 'rgba(0,0,0,.06)', minWidth: 120 }}>
                  {ATT_ORDER.filter(k => g.count[k]).map(k => <span key={k} style={{ width: `${(100 * (g.count[k] ?? 0)) / g.rows.length}%`, background: ATT[k].c }} />)}
                </span>
              </summary>
              <table className="tbl" style={{ margin: 0 }}>
                <thead><tr><th>Staff</th><th>Shift</th><th>In</th><th>Out</th><th>Hours</th><th>Status</th></tr></thead>
                <tbody>
                  {g.rows.map(r => {
                    const st = ATT[r.status]
                    return (
                      <tr key={r.s.id} style={{ background: st.c + '14', boxShadow: `inset 4px 0 0 ${st.c}` }}>
                        <td data-label="Staff"><Link href={`/hr/staff/${r.s.id}`}>{r.s.name}</Link></td>
                        <td data-label="Shift">{r.shift ? `${r.shift.start_time}–${r.shift.end_time}` : <span style={{ color: 'var(--ink-soft)' }}>not rostered</span>}</td>
                        <td data-label="In">{r.punch ? <>{myTimeOf(r.punch.clock_in)} <span title="Checked by" style={{ fontSize: 12 }}>{r.punch.in_check === 'gps' ? '📍' : r.punch.in_check === 'wifi' ? '📶' : r.punch.in_check === 'worksy' ? '' : r.punch.in_photo && !data.sample ? <a href={`/hr/selfie/${r.punch.id}`} target="_blank">📸</a> : r.punch.in_check === 'manual' ? '✏️' : '📸'}</span></> : '—'}</td>
                        <td data-label="Out">{r.punch?.clock_out ? myTimeOf(r.punch.clock_out) : '—'}</td>
                        <td data-label="Hours">{r.punch?.clock_out ? hoursOf(r.punch).toFixed(1) : '—'}</td>
                        <td data-label="Status">
                          <span style={chip(st.c, true)}>{st.emoji} {r.status === 'late' ? `Late ${r.lateMin}m` : r.status === 'early' ? `Left ${r.earlyMin}m early` : r.status === 'holiday' ? r.holiday : r.status === 'excused' && r.ex ? `Excused · ${reqLabel(r.ex.req_type)}` : st.label}</span>
                          {r.status === 'working' && r.lateMin ? <span style={{ ...chip(ATT.late.c, true), marginLeft: 4 }}>⏰ {r.lateMin}m late</span> : null}
                          {r.status !== 'early' && r.earlyMin && r.status !== 'working' ? <span style={{ ...chip(ATT.early.c, true), marginLeft: 4 }}>🏃 {r.earlyMin}m early</span> : null}
                          {r.holiday && r.status !== 'holiday' ? <span style={{ ...chip(ATT.holiday.c, true), marginLeft: 4 }}>🎌 {r.holiday}</span> : null}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </details>
          ))}

          {/* Month view: hours per person, grouped by branch, with a bar */}
          <h2 style={{ margin: '26px 0 10px', fontSize: 17 }}>⏳ Hours · {monthLabel(curMonth)} · {branchName(attBranch)}</h2>
          {monthShown.map(g => (
            <details key={g.code} open style={{ marginTop: 12, border: '1px solid var(--line, #e6e1d6)', borderRadius: 14, overflow: 'hidden', background: 'var(--card, #fff)' }}>
              <summary style={{ cursor: 'pointer', padding: '10px 14px', fontSize: 16 }}>
                <b>🏥 {g.name}</b>
                <span style={{ color: 'var(--ink-soft)', fontSize: 14, marginLeft: 10 }}>
                  {g.hours.toFixed(0)} h · {g.late ? <span style={chip(ATT.late.c, true)}>⏰ {g.late} late</span> : <span style={chip(ATT.ontime.c, true)}>✅ no lates</span>}
                </span>
              </summary>
              <table className="tbl" style={{ margin: 0 }}>
                <thead><tr><th>Staff</th><th>Days</th><th>Hours</th><th>Public holidays</th><th>Late</th></tr></thead>
                <tbody>
                  {g.rows.map(r => (
                    <tr key={r.s.id} style={r.late >= 3 ? { background: ATT.late.c + '14', boxShadow: `inset 4px 0 0 ${ATT.late.c}` } : undefined}>
                      <td data-label="Staff"><Link href={`/hr/staff/${r.s.id}`}>{r.s.name}</Link></td>
                      <td data-label="Days">{r.days}</td>
                      <td data-label="Hours">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <b style={{ minWidth: 42 }}>{r.hours.toFixed(1)}</b>
                          <span style={{ width: 110, height: 8, borderRadius: 99, background: 'rgba(0,0,0,.06)', overflow: 'hidden', display: 'inline-block' }}>
                            <span style={{ display: 'block', height: '100%', width: `${monthMax ? (100 * r.hours) / monthMax : 0}%`, background: ATT.ontime.c }} />
                          </span>
                        </span>
                      </td>
                      <td data-label="Public holidays">{r.ph ? <span style={chip(ATT.holiday.c, true)}>🎌 {r.ph.toFixed(1)} h</span> : '—'}</td>
                      <td data-label="Late">{r.late ? <span style={chip(r.late >= 3 ? ATT.missed.c : ATT.late.c, true)}>⏰ {r.late}×</span> : <span style={chip(ATT.ontime.c, true)}>0</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}

          {canEdit ? (
            <>
              <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>⚙️ Clinic clock-in setup</h2>
              <p className="cap" style={{ marginTop: 0 }}>
                Do this once per clinic, <b>standing inside the clinic</b>: press 📍 to save its location, and while on the clinic Wi-Fi press 📶.
                Staff then pass if they're on that Wi-Fi <i>or</i> within the radius; otherwise the app asks them for a selfie.
              </p>
              <table className="tbl">
                <thead><tr><th>Clinic</th><th>Location</th><th>Radius</th><th>Wi-Fi</th><th>Set up</th></tr></thead>
                <tbody>
                  {BRANCHES.filter(b => myBranches.includes(b.code)).map(b => (
                    <SiteSetup key={b.code} branch={b.code} name={b.name} site={data.sites.find(x => x.branch === b.code) ?? null} />
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
        </>
      ) : null}

      {section === 'roster' ? (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0', flexWrap: 'wrap' }}>
            {BRANCHES.filter(b => myBranches.includes(b.code)).map(b => (
              <Link key={b.code} href={`/hr?s=roster&b=${b.code}&w=${week}`} className={`btn ${b.code === rosterBranch ? '' : 'ghost'} mini-btn`} style={{ textDecoration: 'none' }}>{b.name}</Link>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '0 0 10px', flexWrap: 'wrap' }}>
            <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={`/hr?s=roster&b=${rosterBranch}&w=${addDays(week, -7)}`}>← Previous week</Link>
            <b>Week of {weekDays[0].label}</b>
            <Link className="btn ghost mini-btn" style={{ textDecoration: 'none' }} href={`/hr?s=roster&b=${rosterBranch}&w=${addDays(week, 7)}`}>Next week →</Link>
          </div>
          {rosterPeople.length ? (
            <RosterGrid key={`${rosterBranch}-${week}`} branch={rosterBranch} days={rosterDays} people={rosterPeople.map(s => ({ id: s.id, name: s.name }))} initial={rosterInitial} canEdit={canEdit} />
          ) : <div className="empty">No active staff in this branch.</div>}
        </>
      ) : null}

      {section === 'requests' ? (
        <>
          <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>Waiting for approval</h2>
          {pendingReq.length ? (
            <table className="tbl">
              <thead><tr><th>Staff</th><th>Branch</th><th>Request</th><th>When</th><th>Reason</th><th></th></tr></thead>
              <tbody>
                {pendingReq.map(r => {
                  const s = byId.get(r.staff_id)
                  return (
                    <tr key={r.id}>
                      <td data-label="Staff">{s?.name}</td>
                      <td data-label="Branch">{branchName(s?.branch)}</td>
                      <td data-label="Request"><b>{reqLabel(r.req_type)}</b></td>
                      <td data-label="When">
                        {r.req_type === 'short_hours' ? (() => {
                          const sh = shiftOf(r.staff_id, r.work_date)
                          const m = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5))
                          const late = sh && r.start_time ? m(r.start_time) - m(sh.start_time) : 0
                          const early = sh && r.end_time ? m(sh.end_time) - m(r.end_time) : 0
                          return (
                            <>
                              {reqWhen({ ...r, start_time: null, end_time: null })}<br />
                              <span className="cap">Clocked {r.start_time ?? '?'}–{r.end_time ?? 'not out'} · shift {sh ? `${sh.start_time}–${sh.end_time}` : 'not rostered'}</span>
                              {late > 0 ? <span className="pill overdue" style={{ marginLeft: 4 }}>in {late}m late</span> : null}
                              {early > 0 ? <span className="pill pending" style={{ marginLeft: 4 }}>out {early}m early</span> : null}
                            </>
                          )
                        })() : reqWhen(r)}
                      </td>
                      <td data-label="Reason">{r.reason}</td>
                      <td>{canEdit ? <DecideRequest id={r.id} /> : null}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : <div className="empty">No requests waiting. 🎉</div>}
          <p className="cap">Approving applies it: <b>Incomplete entry</b> fills in the missing clock time · <b>Change shift</b> updates the roster · <b>Off day</b> takes the day off the roster · <b>Short hours</b> and <b>Absent</b> clear the late / missed flag for that day.</p>

          {canEdit ? (
            <details style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>➕ File a request for a staff member</summary>
              <RequestForm mode="staff" staff={active.map(s => ({ id: s.id, name: s.name }))} />
            </details>
          ) : null}

          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>Decided (last 2 months)</h2>
          {requests.filter(r => r.status !== 'pending').length ? (
            <table className="tbl">
              <thead><tr><th>Staff</th><th>Request</th><th>When</th><th>Reason</th><th>Result</th></tr></thead>
              <tbody>
                {requests.filter(r => r.status !== 'pending').map(r => (
                  <tr key={r.id}>
                    <td data-label="Staff">{byId.get(r.staff_id)?.name}</td>
                    <td data-label="Request">{reqLabel(r.req_type)}</td>
                    <td data-label="When">{reqWhen(r)}</td>
                    <td data-label="Reason">{r.reason}</td>
                    <td data-label="Result"><span className={`pill ${r.status === 'approved' ? 'done' : 'expired'}`}>{r.status}</span> {r.decided_by ? <span className="cap">by {r.decided_by}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">Nothing decided yet.</div>}
        </>
      ) : null}

      {section === 'holidays' ? (
        <>
          <p className="cap" style={{ marginTop: 12 }}>
            Gazetted public holidays for your clinics' states ({myStates.map(x => STATE_NAME[x]).join(', ')}). Cheras follows Selangor, Eco Botanic and Sutera follow Johor.
            Nobody is flagged "no clock-in" on a holiday, and hours worked on one are shown separately (for public-holiday pay).
            Dates marked <i>provisional</i> depend on moon sighting — check them when the government confirms.
          </p>
          {Array.from(new Set(data.holidays.map(x => x.date.slice(0, 4)))).filter(y => y >= myDay.slice(0, 4)).map(y => (
            <div key={y}>
              <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>{y}</h2>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Holiday</th><th>States</th>{viewer.isAdmin && !data.sample ? <th></th> : null}</tr></thead>
                <tbody>
                  {data.holidays.filter(x => x.date.startsWith(y) && x.states.some(st => myStates.includes(st))).map(x => (
                    <tr key={x.date + x.name} style={x.date < myDay ? { opacity: 0.5 } : undefined}>
                      <td data-label="Date">{new Date(x.date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</td>
                      <td data-label="Holiday">{x.name} {x.provisional ? <span className="pill pending">provisional</span> : null}</td>
                      <td data-label="States">{x.states.length === 4 ? 'All our states' : x.states.map(st => STATE_NAME[st]).join(', ')}</td>
                      {viewer.isAdmin && !data.sample && x.id ? <td><DeleteHoliday id={x.id} /></td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {viewer.isAdmin ? (
            <details style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>➕ Add a holiday (e.g. a special holiday the government announces)</summary>
              <AddHolidayForm />
            </details>
          ) : null}
        </>
      ) : null}

      {section === 'leave' ? (
        <>
          {canEdit && opts.length ? <AddLeaveForm staff={opts} /> : null}
          {pendingLeave.length ? (
            <>
              <h2 style={{ margin: '18px 0 10px', fontSize: 17 }}>🙋 Waiting for your OK</h2>
              <table className="tbl">
                <thead><tr><th>Staff</th><th>Branch</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th>{canEdit ? <th>Decide</th> : null}</tr></thead>
                <tbody>
                  {pendingLeave.map(l => {
                    const s = byId.get(l.staff_id)
                    return (
                      <tr key={l.id}>
                        <td data-label="Staff">{s?.name}</td>
                        <td data-label="Branch">{branchName(s?.branch)}</td>
                        <td data-label="Type">{LEAVE_LABEL[l.leave_type] ?? l.leave_type}</td>
                        <td data-label="Dates">{l.start_date}{l.end_date !== l.start_date ? ` → ${l.end_date}` : ''}</td>
                        <td data-label="Days">{l.days}</td>
                        <td data-label="Reason">{l.reason || '—'}</td>
                        {canEdit ? <td data-label="Decide"><DecideLeave id={l.id} /></td> : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </>
          ) : null}

          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>Balances {new Date().getUTCFullYear()}</h2>
          <p className="cap" style={{ marginTop: -4 }}>Each person’s own entitlement (brought over from Worksy, incl. carried-forward days) where known; otherwise the Malaysian minimum — annual 8 / 12 / 16 and medical 14 / 18 / 22 days for under 2 / 2–5 / 5+ years, hospitalisation 60.</p>
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Branch</th><th>Annual left</th><th>Medical left</th><th>Hospitalisation left</th><th>Emergency used</th></tr></thead>
            <tbody>
              {active.map(s => {
                const a = leaveAllowance(s, 'annual'), md = leaveAllowance(s, 'medical'), h = leaveAllowance(s, 'hospitalisation')
                const aUsed = usedThisYear(leave, s.id, 'annual'), mUsed = usedThisYear(leave, s.id, 'medical'), hUsed = usedThisYear(leave, s.id, 'hospitalisation')
                return (
                  <tr key={s.id}>
                    <td data-label="Staff"><Link href={`/hr/staff/${s.id}`}>{s.name}</Link>{a.known ? null : <span className="pill pending" style={{ marginLeft: 8 }}>set start date</span>}</td>
                    <td data-label="Branch">{branchName(s.branch)}</td>
                    <td data-label="Annual left"><b>{a.total - aUsed}</b> / {a.total}</td>
                    <td data-label="Medical left"><b>{md.total - mUsed}</b> / {md.total}</td>
                    <td data-label="Hospitalisation left"><b>{h.total - hUsed}</b> / {h.total}</td>
                    <td data-label="Emergency used">{usedThisYear(leave, s.id, 'emergency')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>History</h2>
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th>By</th></tr></thead>
            <tbody>
              {leave.filter(l => l.status !== 'pending').slice(0, 50).map(l => (
                <tr key={l.id}>
                  <td data-label="Staff">{byId.get(l.staff_id)?.name}</td>
                  <td data-label="Type">{l.leave_type}</td>
                  <td data-label="Dates">{l.start_date}{l.end_date !== l.start_date ? ` → ${l.end_date}` : ''}</td>
                  <td data-label="Days">{l.days}</td>
                  <td data-label="Status"><span className={`pill ${l.status}`}>{l.status}</span></td>
                  <td data-label="By">{l.decided_by || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {section === 'payroll' ? <PayrollSection viewer={viewer} month={sp.m && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m) ? sp.m : month} /> : null}

      {section === 'docs' ? (
        <>
          {canEdit && opts.length ? <AddDocForm staff={opts} /> : null}
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Branch</th><th>Document</th><th>Ref</th><th>Expires</th><th>Status</th><th>Notes</th>{canEdit ? <th></th> : null}</tr></thead>
            <tbody>
              {[...docs].sort((a, b) => (a.expiry_date || '9999').localeCompare(b.expiry_date || '9999')).map(d => {
                const s = byId.get(d.staff_id)
                return (
                  <tr key={d.id}>
                    <td data-label="Staff"><Link href={`/hr/staff/${d.staff_id}`}>{s?.name}</Link></td>
                    <td data-label="Branch">{branchName(s?.branch)}</td>
                    <td data-label="Document">{d.doc_type}</td>
                    <td data-label="Ref">{d.ref_no || '—'}</td>
                    <td data-label="Expires">{d.expiry_date || '—'}</td>
                    <td data-label="Status">{expiryPill(daysUntil(d.expiry_date))}</td>
                    <td data-label="Notes">{d.notes || '—'}</td>
                    {canEdit ? <td data-label=""><DeleteDoc id={d.id} /></td> : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {docs.length === 0 ? <div className="empty">No documents yet.</div> : null}
        </>
      ) : null}
    </>
  )
}
