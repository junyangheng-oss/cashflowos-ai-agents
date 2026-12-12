import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import type { RoleRow } from '@/lib/access'
import RoleForm from './RoleForm'

export const dynamic = 'force-dynamic'

export default async function EditRole({ params }: { params: Promise<{ key: string }> }) {
  await requireAdmin()
  const { key } = await params
  const [{ data: role }, { count }] = await Promise.all([
    supabase.from('roles').select('*').eq('key', key).maybeSingle(),
    supabase.from('staff').select('id', { count: 'exact', head: true }).eq('role_key', key),
  ])
  if (!role) notFound()

  return (
    <>
      <p className="crumb"><Link href={`/admin?role=${encodeURIComponent(key)}`}>← User Accounts</Link></p>
      <h1 className="ph">{role.label} — permissions</h1>
      <p className="cap">{count ?? 0} {count === 1 ? 'person has' : 'people have'} this role. Changes apply on their next click.</p>
      <RoleForm role={role as RoleRow} inUse={(count ?? 0) > 0} />
    </>
  )
}
