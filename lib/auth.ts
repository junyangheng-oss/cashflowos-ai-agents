import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { supabase, supabaseConfigured } from './supabase'
import { SESSION_COOKIE, verifySession } from './session'
import { allowedHrefs, effectiveLevel, type Level, type Perms, type RoleRow, type TabKey, type Viewer } from './access'

// Who is looking at this page, and what may they do? Read once per request
// (React cache), straight from the database, so deactivating someone or
// changing their role takes effect on their very next click.
export const getViewer = cache(async (): Promise<Viewer | null> => {
  if (!supabaseConfigured) return null
  const jar = await cookies()
  const session = await verifySession(jar.get(SESSION_COOKIE)?.value)
  if (!session) return null

  const { data: s, error } = await supabase
    .from('staff')
    .select('id, name, email, branch, role_key, active, session_version, roles(*)')
    .eq('id', session.uid)
    .maybeSingle()
  if (error || !s) return null
  if (!s.active || s.session_version !== session.ver) return null
  const role = (Array.isArray(s.roles) ? s.roles[0] : s.roles) as RoleRow | null
  if (!role) return null

  return {
    id: s.id,
    name: s.name,
    email: s.email,
    branch: s.branch,
    roleKey: role.key,
    roleLabel: role.label,
    allBranches: !!role.all_branches,
    canApprove: !!role.can_approve,
    isAdmin: !!role.is_admin,
    perms: (role.perms ?? {}) as Perms,
  }
})

// For pages: must be logged in AND allowed to open `tab`. Sends people without
// access to the first tab they CAN open (or to /login).
export async function requireTab(tab: TabKey): Promise<{ viewer: Viewer; level: Level }> {
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  const level = effectiveLevel(viewer, tab)
  if (level === 'hidden') redirect(firstAllowed(viewer))
  return { viewer, level }
}

export async function requireAdmin(): Promise<Viewer> {
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  if (!viewer.isAdmin) redirect(firstAllowed(viewer))
  return viewer
}

// Where to send someone whose current tab is off-limits.
export function firstAllowed(viewer: Viewer): string {
  return allowedHrefs(viewer)[0] ?? '/no-access'
}

// Branch scoping: all-branch roles see everything; everyone else only their branch.
export function canSeeBranch(viewer: Viewer, branch: string | null | undefined): boolean {
  return viewer.allBranches || (branch || 'HQ') === viewer.branch
}

export function scopeRows<T extends { branch?: string | null }>(viewer: Viewer, rows: T[]): T[] {
  return viewer.allBranches ? rows : rows.filter(r => canSeeBranch(viewer, r.branch))
}
