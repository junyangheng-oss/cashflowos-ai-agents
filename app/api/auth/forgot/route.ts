import { NextResponse } from 'next/server'
import { authClient, isEmail } from '@/lib/auth-client'

export const runtime = 'nodejs'

// Sends a password-reset email through Supabase Auth. Always answers "ok" so the
// page never reveals which emails have accounts. The link lands on /reset, which
// must be allowed in Supabase → Authentication → URL Configuration.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!isEmail(email)) {
    return NextResponse.json({ ok: false, message: 'Please enter a valid email.' }, { status: 400 })
  }
  const origin = new URL(req.url).origin
  const { error } = await authClient().auth.resetPasswordForEmail(email, { redirectTo: `${origin}/reset` })
  if (error) {
    console.error('[auth] reset email failed:', error.message)
    if ((error as { status?: number }).status === 429) {
      return NextResponse.json(
        { ok: false, message: 'Too many reset emails were sent just now. Please wait a while and try again.' },
        { status: 429 },
      )
    }
  }
  return NextResponse.json({ ok: true })
}
