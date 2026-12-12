import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import type { RoleRow } from '@/lib/access'
import StaffForm from './StaffForm'

export const dynamic = 'force-dynamic'

export default async function EditStaff({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdmin()
  const { id } = await params
  const [{ data: s }, { data: roleData }] = await Promise.all([
    supabase.from('staff').select('*').eq('id', id).maybeSingle(),
    supabase.from('roles').select('*').order('sort').order('label'),
  ])
  if (!s) notFound()
  const roles = (roleData ?? []) as RoleRow[]

  return (
    <>
      <p className="crumb"><Link href="/admin">← User Accounts</Link></p>
      <h1 className="ph">{s.name}</h1>
      <p className="cap">
        {s.email} · requested {new Date(s.created_at).toLocaleDateString('en-MY')}
        {s.last_login_at ? ` · last login ${new Date(s.last_login_at).toLocaleString('en-MY')}` : ' · never logged in'}
      </p>
      {!s.role_key ? (
        <div className="banner warn">New sign-up. Check the details below, pick a <b>role</b>, Save, then switch them <b>Active</b>.</div>
      ) : null}
      <StaffForm
        isSelf={s.id === me.id}
        staff={{
          id: s.id,
          name: s.name,
          branch: s.branch,
          staff_code: s.staff_code ?? '',
          position: s.position ?? '',
          role_key: s.role_key ?? '',
          active: s.active,
        }}
        roles={roles.map(r => ({ key: r.key, label: r.label }))}
      />
    </>
  )
}
