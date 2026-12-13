// 👉 Clock in / out — every signed-in staff member can open this (no HR access
// needed). It shows today's shift from the roster and their last punches.
import { redirect } from 'next/navigation'
import { getViewer } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { branchName } from '@/lib/access'
import { addDays, hoursOf, hrTablesReady, lateness, myTimeOf, myToday, reqLabel, reqWhen, type Attendance, type HrRequest, type Roster } from '@/lib/hr'
import { GAZETTED, holidayFor, type Holiday } from '@/lib/holidays'
import { RequestForm } from '../hr/Forms'
import ClockButton from './ClockButton'

export const dynamic = 'force-dynamic'

export default async function Clock({ searchParams }: { searchParams: Promise<{ req?: string; d?: string }> }) {
  const sp = await searchParams
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  const live = await hrTablesReady()
  const today = myToday()

  let staff: { id: number; name: string; branch: string } | null = null
  let shift: Roster | undefined
  let week: Roster[] = []
  let punches: Attendance[] = []
  let myReqs: HrRequest[] = []
  let mySlips: { month: string; net: number }[] = []
  let holidays: Holiday[] = GAZETTED
  if (live) {
    const { data } = await supabase.from('hr_staff').select('id, name, branch').eq('account_id', viewer.id).maybeSingle()
    staff = data
    if (staff) {
      const [r, a, q, ho] = await Promise.all([
        supabase.from('hr_roster').select('*').eq('staff_id', staff.id).gte('work_date', addDays(today, -7)).lte('work_date', today),
        supabase.from('hr_attendance').select('id, staff_id, work_date, clock_in, clock_out, in_check, out_check, in_distance_m, in_photo').eq('staff_id', staff.id).gte('work_date', addDays(today, -6)).order('clock_in', { ascending: false }),
        supabase.from('hr_requests').select('*').eq('staff_id', staff.id).gte('created_at', new Date(Date.now() - 45 * 86400000).toISOString()).order('created_at', { ascending: false }),
        supabase.from('hr_holidays').select('*').gte('date', today).lte('date', addDays(today, 1)),
      ])
      myReqs = (q.data ?? []) as HrRequest[]
      const { data: ps } = await supabase.from('hr_payroll').select('month, net').eq('staff_id', staff.id).eq('status', 'confirmed').order('month', { ascending: false }).limit(6)
      mySlips = (ps ?? []) as { month: string; net: number }[]
      if (!ho.error) holidays = (ho.data ?? []) as Holiday[]
      week = (r.data ?? []) as Roster[]
      shift = week.find(x => x.work_date === today)
      punches = (a.data ?? []) as Attendance[]
    }
  }
  const holidayToday = holidayFor(holidays, staff?.branch ?? viewer.branch, today)
  const open = punches.find(p => !p.clock_out && p.work_date >= addDays(today, -1))
  const fmtDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

  return (
    <>
      <h1 className="ph">Clock in ⏱</h1>
      <p className="cap">
        {viewer.name} · {branchName(staff?.branch ?? viewer.branch)} · {fmtDay(today)}
      </p>

      {!live ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview.</b> You can try the button (it checks your location), but nothing is recorded until you approve go-live.
        </div>
      ) : !staff ? (
        <div className="empty">Your login isn't linked to an HR record yet. Ask your manager to link it on your HR page, then come back.</div>
      ) : null}

      <div className="stat" style={{ maxWidth: 420, margin: '14px auto 0', textAlign: 'center' }}>
        <p className="l">Today's shift</p>
        <p className="v">{shift ? `${shift.start_time} – ${shift.end_time}` : live && staff ? 'Not rostered' : '—'}</p>
        {holidayToday ? <p className="cap" style={{ margin: '6px 0 0' }}>🎌 Public holiday: <b>{holidayToday}</b></p> : null}
        {open ? <p className="cap" style={{ margin: '6px 0 0' }}>Clocked in at <b>{myTimeOf(open.clock_in)}</b></p> : null}
      </div>

      {(!live || staff) ? <ClockButton clockedIn={!!open} /> : null}

      {(!live || staff) ? (
        <details id="request" open={!!sp.req} style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '18px 0 0' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>📨 Ask for short hours, a missed clock-in, absence, shift change or off day</summary>
          <RequestForm key={`${sp.req}-${sp.d}`} mode="self" initial={{ req_type: sp.req, work_date: sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : undefined }} />
        </details>
      ) : null}

      {mySlips.length && staff ? (
        <>
          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>🧾 My payslips</h2>
          <p className="cap">{mySlips.map(p => <span key={p.month} style={{ marginRight: 14 }}><a href={`/hr/payslip/${staff!.id}/${p.month}`}>{p.month}</a> · RM {Number(p.net).toFixed(2)}</span>)}</p>
        </>
      ) : null}

      {myReqs.length ? (
        <>
          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>My requests</h2>
          <table className="tbl">
            <thead><tr><th>Request</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {myReqs.map(r => (
                <tr key={r.id}>
                  <td data-label="Request">{reqLabel(r.req_type)}</td>
                  <td data-label="When">{reqWhen(r)}</td>
                  <td data-label="Status"><span className={`pill ${r.status === 'approved' ? 'done' : r.status === 'rejected' ? 'expired' : 'pending'}`}>{r.status === 'pending' ? 'waiting' : r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {punches.length ? (
        <>
          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>This week</h2>
          <table className="tbl">
            <thead><tr><th>Day</th><th>In</th><th>Out</th><th>Hours</th><th>Note</th></tr></thead>
            <tbody>
              {punches.map(p => {
                const l = lateness(p, week.find(x => x.work_date === p.work_date))
                const asked = myReqs.some(q => q.work_date === p.work_date && q.req_type === 'short_hours' && q.status !== 'rejected')
                return (
                  <tr key={p.id}>
                    <td data-label="Day">{fmtDay(p.work_date)}</td>
                    <td data-label="In">{myTimeOf(p.clock_in)}</td>
                    <td data-label="Out">{p.clock_out ? myTimeOf(p.clock_out) : '—'}</td>
                    <td data-label="Hours">{p.clock_out ? hoursOf(p).toFixed(1) : '—'}</td>
                    <td data-label="Note">
                      {l.lateMin ? <span className="pill overdue">in {l.lateMin}m late</span> : null}
                      {l.earlyMin ? <span className="pill pending" style={{ marginLeft: 4 }}>out {l.earlyMin}m early</span> : null}
                      {(l.lateMin || l.earlyMin) && !asked ? <a href={`/clock?req=short_hours&d=${p.work_date}#request`} style={{ marginLeft: 6 }}>Ask to excuse</a> : null}
                      {asked ? <span className="cap" style={{ marginLeft: 6 }}>excuse requested</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      ) : null}
    </>
  )
}
