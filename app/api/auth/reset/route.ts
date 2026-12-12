import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { authClient, MIN_PASSWORD } from '@/lib/auth-client'

export const runtime = 'nodejs'

// Finishes a password reset. The reset email's link gives the browser a short-
// lived recovery token; we check it with Supabase, set the new password, and
// sign the person out of every other device.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const token = String(body.access_token ?? '')
  const password = String(body.password ?? '')
  if (!token) return fail('This reset link is invalid or has expired. Ask for a new one.')
  if (password.length < MIN_PASSWORD) return fail(`Password must be at least ${MIN_PASSWORD} characters.`)

  const client = authClient()
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user) return fail('This reset link is invalid or has expired. Ask for a new one.', 401)

  const { error: upErr } = await client.auth.admin.updateUserById(data.user.id, { password })
  if (upErr) {
    console.error('[auth] password update failed:', upErr.message)
    return fail('Could not change the password right now. Please try again.', 500)
  }

  const { data: s } = await supabase.from('staff').select('session_version').eq('id', data.user.id).maybeSingle()
  if (s) await supabase.from('staff').update({ session_version: (s.session_version ?? 1) + 1 }).eq('id', data.user.id)

  return NextResponse.json({ ok: true })
}

function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status })
}
