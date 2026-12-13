import { supabase } from '@/lib/supabase'
import { canSeeBranch, getViewer } from '@/lib/auth'
import { effectiveLevel } from '@/lib/access'

// Opens a clock-in selfie through a 60-second private link, only for people with
// HR access to that staff member's branch. The bucket itself is private.
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewer()
  if (!viewer || effectiveLevel(viewer, 'hr') === 'hidden') return new Response('forbidden', { status: 403 })
  const { id } = await params
  const { data: a } = await supabase.from('hr_attendance').select('staff_id, in_photo, out_photo').eq('id', Number(id)).maybeSingle()
  if (!a?.in_photo && !a?.out_photo) return new Response('not found', { status: 404 })
  const { data: s } = await supabase.from('hr_staff').select('branch').eq('id', a.staff_id).maybeSingle()
  if (!s || !canSeeBranch(viewer, s.branch)) return new Response('forbidden', { status: 403 })
  const { data: url } = await supabase.storage.from('hr-selfies').createSignedUrl((a.in_photo || a.out_photo)!, 60)
  if (!url?.signedUrl) return new Response('not found', { status: 404 })
  return Response.redirect(url.signedUrl, 302)
}
