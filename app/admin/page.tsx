import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { branchName, type RoleRow } from '@/lib/access'
import ActiveToggle from './ActiveToggle'
import NewRoleButton from './NewRoleButton'

export const dynamic = 'force-dynamic'

type StaffRow = {
  id: string
  name: string
  email: string
  branch: string
  staff_code: string | null
  position: string | null
  role_key: string | null
  active: boolean
  created_at: string
  last_login_at: string | null
}

// The User Accounts page: roles on the left, people on the right.
// ?role=<key> | pending   filters the list · ?q= searches name / email / staff code.
export default async function Admin({ searchParams }: { searchParams: Promise<{ role?: string; q?: string }> }) {
  const me = await requireAdmin()
  const { role = 'all', q = '' } = await searchParams

  const [{ data: staffData, error }, { data: roleData }] = await Promise.all([
    supabase.from('staff').select('*').order('created_at', { ascending: false }),
    supabase.from('roles').select('*').order('sort').order('label'),
  ])
  const staff = (staffData ?? []) as StaffRow[]
  const roles = (roleData ?? []) as RoleRow[]
  const roleLabel = new Map(roles.map(r => [r.key, r.label]))

  const pending = staff.filter(s => !s.role_key)
  const needle = q.trim().toLowerCase()
  const shown = staff
    .filter(s => (role === 'all' ? true : role === 'pending' ? !s.role_key : s.role_key === role))
    .filter(s => !needle || [s.name, s.email, s.staff_code, s.position].some(x => (x || '').toLowerCase().includes(needle)))
    // Waiting-for-approval first, then by name.
    .sort((a, b) => Number(!!a.role_key) - Number(!!b.role_key) || a.name.localeCompare(b.name))

  const selectedRole = roles.find(r => r.key === role)
  const qs = (r: string) => `/admin?role=${encodeURIComponent(r)}${needle ? `&q=${encodeURIComponent(q)}` : ''}`

  return (
    <>
      <div className="adm-head">
        <div>
          <h1 className="ph">User Accounts</h1>
          <p className="cap" style={{ marginBottom: 0 }}>Approve new staff, give each person a role and branch, and choose what each role can open.</p>
        </div>
        <div className="btnrow">
          {selectedRole ? (
            <Link className="btn" href={`/admin/roles/${selectedRole.key}`}>Edit “{selectedRole.label}” permissions</Link>
          ) : null}
          <NewRoleButton />
        </div>
      </div>

      {error ? (
        <div className="banner">
          ⚠️ Couldn&apos;t read staff: <b>{error.message}</b>. Make sure <code>supabase/accounts.sql</code> has been run.
        </div>
      ) : null}

      <div className="adm">
        {/* ---- Left: roles ---- */}
        <aside className="adm-roles">
          <p className="adm-title">User Roles</p>
          <Link href={qs('all')} className={`adm-role${role === 'all' ? ' on' : ''}`}>
            <span>All User Roles</span><span className="adm-count">{staff.length}</span>
          </Link>
          <Link href={qs('pending')} className={`adm-role${role === 'pending' ? ' on' : ''}${pending.length ? ' attn' : ''}`}>
            <span>Waiting for approval</span><span className="adm-count">{pending.length}</span>
          </Link>
          {roles.map(r => (
            <Link key={r.key} href={qs(r.key)} className={`adm-role${role === r.key ? ' on' : ''}`}>
              <span>{r.label}</span>
              <span className="adm-count">{staff.filter(s => s.role_key === r.key).length}</span>
            </Link>
          ))}
        </aside>

        {/* ---- Right: people ---- */}
        <section className="adm-main">
          <form className="adm-search" action="/admin">
            {role !== 'all' ? <input type="hidden" name="role" value={role} /> : null}
            <input className="login-input" name="q" defaultValue={q} placeholder="Search name, email or staff code…" />
          </form>

          {shown.length === 0 ? (
            <div className="empty">{staff.length === 0 ? 'No staff accounts yet.' : 'Nobody matches this filter.'}</div>
          ) : (
            <table className="tbl adm-tbl">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Work email</th>
                  <th>Branch</th>
                  <th>Role</th>
                  <th>Active</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(s => (
                  <tr key={s.id}>
                    <td data-label="User">
                      <div className="adm-user">
                        <span className="avatar" aria-hidden="true">{initials(s.name)}</span>
                        <span>
                          <Link href={`/admin/users/${s.id}`} className="adm-name">{s.name}</Link>
                          {s.id === me.id ? <span className="pill open" style={{ marginLeft: 6 }}>you</span> : null}
                          <span className="adm-sub">{s.staff_code || 'No staff code'}</span>
                          <span className="adm-sub">{s.position || 'No position'}</span>
                        </span>
                      </div>
                    </td>
                    <td data-label="Work email">{s.email}</td>
                    <td data-label="Branch">{branchName(s.branch)}</td>
                    <td data-label="Role">
                      {s.role_key ? (
                        roleLabel.get(s.role_key) ?? s.role_key
                      ) : (
                        <Link href={`/admin/users/${s.id}`} className="pill pending">Review &amp; give a role</Link>
                      )}
                    </td>
                    <td data-label="Active">
                      <ActiveToggle id={s.id} active={s.active} disabled={s.id === me.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  )
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'
}
