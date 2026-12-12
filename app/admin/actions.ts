'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { getViewer } from '@/lib/auth'
import { authClient } from '@/lib/auth-client'
import { BRANCH_CODES, LEVELS, TAB_DEFS, type Level, type Perms } from '@/lib/access'

// Every Admin-tab change goes through here. Each action re-checks that the
// caller is a logged-in admin, and refuses changes that would lock everyone
// out (e.g. switching off the last active admin).

type Result = { ok: boolean; message: string }
const DENIED: Result = { ok: false, message: 'Only admins can do this.' }

async function adminOrNull() {
  const v = await getViewer()
  return v && v.isAdmin ? v : null
}

// How many ACTIVE people hold an admin role, optionally ignoring one person.
async function activeAdminCount(excludeId?: string): Promise<number> {
  const { data } = await supabase.from('staff').select('id, roles!inner(is_admin)').eq('active', true).eq('roles.is_admin', true)
  return (data ?? []).filter(r => r.id !== excludeId).length
}

async function roleIsAdmin(key: string | null): Promise<boolean> {
  if (!key) return false
  const { data } = await supabase.from('roles').select('is_admin').eq('key', key).maybeSingle()
  return !!data?.is_admin
}

function done(message: string): Result {
  revalidatePath('/admin', 'layout')
  return { ok: true, message }
}

// ---------- People ----------

export async function setActive(id: string, on: boolean): Promise<Result> {
  const me = await adminOrNull()
  if (!me) return DENIED
  const { data: s } = await supabase.from('staff').select('id, role_key, active, session_version').eq('id', id).maybeSingle()
  if (!s) return { ok: false, message: 'That person no longer exists.' }

  if (on) {
    if (!s.role_key) return { ok: false, message: 'Give them a role first (click their name), then switch them on.' }
    const { error } = await supabase.from('staff').update({ active: true }).eq('id', id)
    return error ? { ok: false, message: 'Could not save. Try again.' } : done('Switched on')
  }

  if (id === me.id) return { ok: false, message: "You can't switch yourself off." }
  if ((await roleIsAdmin(s.role_key)) && (await activeAdminCount(id)) === 0) {
    return { ok: false, message: 'This is the last active admin — switch someone else on as admin first.' }
  }
  // Switching off also signs them out everywhere (session_version bump).
  const { error } = await supabase
    .from('staff')
    .update({ active: false, session_version: (s.session_version ?? 1) + 1 })
    .eq('id', id)
  return error ? { ok: false, message: 'Could not save. Try again.' } : done('Switched off')
}

export async function updateStaff(
  id: string,
  f: { name: string; branch: string; staff_code: string; position: string; role_key: string },
): Promise<Result> {
  const me = await adminOrNull()
  if (!me) return DENIED
  const name = f.name.trim().slice(0, 80)
  if (!name) return { ok: false, message: 'Name is required.' }
  if (!BRANCH_CODES.includes(f.branch)) return { ok: false, message: 'Pick a branch.' }
  const roleKey = f.role_key || null
  if (roleKey) {
    const { data: r } = await supabase.from('roles').select('key').eq('key', roleKey).maybeSingle()
    if (!r) return { ok: false, message: 'That role no longer exists.' }
  }

  const { data: s } = await supabase.from('staff').select('role_key, active').eq('id', id).maybeSingle()
  if (!s) return { ok: false, message: 'That person no longer exists.' }
  // Don't let the last admin lose admin rights (including yourself).
  if (s.active && (await roleIsAdmin(s.role_key)) && !(await roleIsAdmin(roleKey)) && (await activeAdminCount(id)) === 0) {
    return { ok: false, message: 'This is the last active admin — give someone else an admin role first.' }
  }
  if (s.active && !roleKey) return { ok: false, message: 'An active person needs a role. Switch them off first to remove it.' }

  const { error } = await supabase
    .from('staff')
    .update({
      name,
      branch: f.branch,
      staff_code: f.staff_code.trim().toUpperCase().slice(0, 30) || null,
      position: f.position.trim().toUpperCase().slice(0, 40) || null,
      role_key: roleKey,
    })
    .eq('id', id)
  return error ? { ok: false, message: 'Could not save. Try again.' } : done('Saved')
}

export async function sendPasswordReset(id: string): Promise<Result> {
  const me = await adminOrNull()
  if (!me) return DENIED
  const { data: s } = await supabase.from('staff').select('email').eq('id', id).maybeSingle()
  if (!s) return { ok: false, message: 'That person no longer exists.' }
  const h = await headers()
  const host = h.get('x-forwarded-host') || h.get('host') || ''
  const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https')
  const { error } = await authClient().auth.resetPasswordForEmail(s.email, { redirectTo: `${proto}://${host}/reset` })
  if (error) {
    const limited = (error as { status?: number }).status === 429
    return { ok: false, message: limited ? 'Email limit reached — wait a while and try again.' : 'Could not send the email right now.' }
  }
  return { ok: true, message: `Reset email sent to ${s.email}` }
}

// ---------- Roles ----------

function cleanPerms(input: Record<string, string>): Perms {
  const out: Perms = {}
  for (const t of TAB_DEFS) {
    const l = input[t.key] as Level
    if (LEVELS.includes(l) && l !== 'hidden') out[t.key] = l
  }
  return out
}

export async function saveRole(
  key: string,
  f: { label: string; perms: Record<string, string>; all_branches: boolean; can_approve: boolean; is_admin: boolean },
): Promise<Result> {
  const me = await adminOrNull()
  if (!me) return DENIED
  const label = f.label.trim().slice(0, 40)
  if (!label) return { ok: false, message: 'Role name is required.' }
  const { data: r } = await supabase.from('roles').select('key, is_admin').eq('key', key).maybeSingle()
  if (!r) return { ok: false, message: 'That role no longer exists.' }

  if (r.is_admin && !f.is_admin) {
    // Would anyone active still be an admin after this?
    const { data } = await supabase
      .from('staff')
      .select('id, role_key, roles!inner(is_admin)')
      .eq('active', true)
      .eq('roles.is_admin', true)
      .neq('role_key', key)
    if ((data ?? []).length === 0) {
      return { ok: false, message: 'Nobody else would be an admin. Keep "Admin tab" ticked, or give someone another admin role first.' }
    }
  }

  const { error } = await supabase
    .from('roles')
    .update({ label, perms: cleanPerms(f.perms), all_branches: !!f.all_branches, can_approve: !!f.can_approve, is_admin: !!f.is_admin })
    .eq('key', key)
  return error ? { ok: false, message: 'Could not save. Try again.' } : done('Saved')
}

export async function createRole(label: string): Promise<Result & { key?: string }> {
  const me = await adminOrNull()
  if (!me) return DENIED
  const name = label.trim().slice(0, 40)
  if (!name) return { ok: false, message: 'Type a role name.' }
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'role'
  let key = base
  for (let i = 2; i < 50; i++) {
    const { data } = await supabase.from('roles').select('key').eq('key', key).maybeSingle()
    if (!data) break
    key = `${base}_${i}`
  }
  const { error } = await supabase.from('roles').insert({ key, label: name, sort: 100, perms: {} })
  if (error) return { ok: false, message: 'Could not create the role. Try again.' }
  revalidatePath('/admin', 'layout')
  return { ok: true, message: 'Role created', key }
}

export async function deleteRole(key: string): Promise<Result> {
  const me = await adminOrNull()
  if (!me) return DENIED
  if (key === 'super_admin') return { ok: false, message: "The Super Admin role can't be deleted." }
  const { count } = await supabase.from('staff').select('id', { count: 'exact', head: true }).eq('role_key', key)
  if ((count ?? 0) > 0) return { ok: false, message: 'Move everyone off this role first.' }
  const { error } = await supabase.from('roles').delete().eq('key', key)
  return error ? { ok: false, message: 'Could not delete. Try again.' } : done('Role deleted')
}
