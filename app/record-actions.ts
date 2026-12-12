'use server'

import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { BRANCH_CODES, TAB_DEFS, levelOf, tabForCategory } from '@/lib/access'

// Change a record's status and/or branch from a tab. Every rule is re-checked
// here on the server (never trust the browser):
//   • the person's role has "View + Edit" on the tab that owns this record
//   • the record is in a branch they can see
//   • only all-branch roles (Super Admin / Manager) may move a record to another branch
export async function updateRecord(
  id: number,
  changes: { status?: string; branch?: string },
): Promise<{ ok: boolean; message: string }> {
  const viewer = await getViewer()
  if (!viewer) return { ok: false, message: 'Your session has ended. Please log in again.' }

  const { data: rec, error } = await supabase.from('records').select('id, category, branch').eq('id', id).maybeSingle()
  if (error || !rec) return { ok: false, message: 'That record no longer exists.' }

  const tab = tabForCategory(rec.category)
  if (!tab || levelOf(viewer.perms, tab) !== 'edit') return { ok: false, message: "Your role can't edit this tab." }
  if (!canSeeBranch(viewer, rec.branch)) return { ok: false, message: "That record isn't in your branch." }

  const update: Record<string, string> = {}
  if (typeof changes.status === 'string') {
    const s = changes.status.trim().toLowerCase().slice(0, 30)
    if (!s) return { ok: false, message: 'Pick a status.' }
    update.status = s
  }
  if (typeof changes.branch === 'string' && changes.branch !== rec.branch) {
    if (!viewer.allBranches) return { ok: false, message: 'Only Super Admins and Managers can move records between branches.' }
    if (!BRANCH_CODES.includes(changes.branch)) return { ok: false, message: 'Unknown branch.' }
    update.branch = changes.branch
  }
  if (Object.keys(update).length === 0) return { ok: true, message: 'Nothing to change.' }

  const { error: upErr } = await supabase.from('records').update(update).eq('id', id)
  if (upErr) return { ok: false, message: 'Could not save. Try again.' }

  const href = TAB_DEFS.find(t => t.key === tab)?.href
  if (href) revalidatePath(href)
  revalidatePath('/')
  return { ok: true, message: 'Saved' }
}
