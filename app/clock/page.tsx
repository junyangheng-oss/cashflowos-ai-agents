// 👉 Clock in / out — every signed-in staff member can open this (no HR access
// needed). It shows today's shift from the roster and their last punches.
import { redirect } from 'next/navigation'
import { getViewer } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { branchName } from '@/lib/access'
import { addDays, hoursOf, hrTablesReady, lateness, myTimeOf, myToday, type Attendance, type Roster } from '@/lib/hr'
import ClockButton from './ClockButton'

export const dynamic = 'force-dynamic'

export default async function Clock() {
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  const live = await hrTablesReady()
  const today = myToday()

  let staff: { id: number; name: string; branch: string } | null = null
  let shift: Roster | undefined
  let punches: Attendance[] = []
  if (live) {
    const { data } = await supabase.from('hr_staff').select('id, name, branch').eq('account_id', viewer.id).maybeSingle()
    staff = data
    if (staff) {
      const [r, a] = await Promise.all([
        supabase.from('hr_roster').select('*').eq('staff_id', staff.id).eq('work_date', today).maybeSingle(),
        supabase.from('hr_attendance').select('id, staff_id, work_date, clock_in, clock_out, in_check, out_check, in_distance_m, in_photo').eq('staff_id', staff.id).gte('work_date', addDays(today, -6)).order('clock_in', { ascending: false }),
      ])
      shift = (r.data ?? undefined) as Roster | undefined
      punches = (a.data ?? []) as Attendance[]
    }
  }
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
        {open ? <p className="cap" style={{ margin: '6px 0 0' }}>Clocked in at <b>{myTimeOf(open.clock_in)}</b></p> : null}
      </div>

      {(!live || staff) ? <ClockButton clockedIn={!!open} /> : null}

      {punches.length ? (
        <>
          <h2 style={{ margin: '22px 0 10px', fontSize: 17 }}>This week</h2>
          <table className="tbl">
            <thead><tr><th>Day</th><th>In</th><th>Out</th><th>Hours</th><th>Note</th></tr></thead>
            <tbody>
              {punches.map(p => {
                const l = lateness(p, p.work_date === today ? shift : undefined)
                return (
                  <tr key={p.id}>
                    <td data-label="Day">{fmtDay(p.work_date)}</td>
                    <td data-label="In">{myTimeOf(p.clock_in)}</td>
                    <td data-label="Out">{p.clock_out ? myTimeOf(p.clock_out) : '—'}</td>
                    <td data-label="Hours">{p.clock_out ? hoursOf(p).toFixed(1) : '—'}</td>
                    <td data-label="Note">{l.lateMin ? <span className="pill overdue">late {l.lateMin}m</span> : null}</td>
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
