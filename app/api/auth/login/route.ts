import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { authClient } from '@/lib/auth-client'
import { SESSION_COOKIE, sessionCookieOptions, signSession } from '@/lib/session'

export const runtime = 'nodejs'

// Email + password login. Supabase Auth checks the password; then the staff
// profile must exist, be ACTIVE (approved) and have a role.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const email = String(body.email ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!email || !password) return fail('Enter your email and password.')

  const { data, error } = await authClient().auth.signInWithPassword({ email, password })
  if (error || !data?.user) return fail('Wrong email or password.', 401)

  const { data: s } = await supabase
    .from('staff')
    .select('id, active, role_key, session_version')
    .eq('id', data.user.id)
    .maybeSingle()
  if (!s) return fail('This login has no staff profile. Ask your admin to add you.', 403)
  if (!s.active || !s.role_key) {
    return fail('Your account is waiting for admin approval. You can log in once it is switched on.', 403)
  }

  await supabase.from('staff').update({ last_login_at: new Date().toISOString() }).eq('id', s.id)

  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, await signSession(s.id, s.session_version), sessionCookieOptions)
  return res
}

function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status })
}
