import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { authClient, isEmail, MIN_PASSWORD } from '@/lib/auth-client'
import { SIGNUP_BRANCHES } from '@/lib/access'

export const runtime = 'nodejs'

// A staff member asks for an account. We create their Supabase Auth login and a
// staff profile that starts INACTIVE with no role: nothing opens until an admin
// approves them in the Admin tab. Nobody can make themselves an admin here.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const name = String(body.name ?? '').trim().slice(0, 80)
  const email = String(body.email ?? '').trim().toLowerCase().slice(0, 160)
  const password = String(body.password ?? '')
  const branch = String(body.branch ?? '')
  const staffCode = String(body.staff_code ?? '').trim().toUpperCase().slice(0, 30)
  const position = String(body.position ?? '').trim().toUpperCase().slice(0, 40)

  if (!name) return fail('Please enter your name.')
  if (!isEmail(email)) return fail('Please enter a valid work email.')
  if (password.length < MIN_PASSWORD) return fail(`Password must be at least ${MIN_PASSWORD} characters.`)
  if (!SIGNUP_BRANCHES.some(b => b.code === branch)) return fail('Please choose your branch.')

  const admin = authClient().auth.admin
  const { data, error } = await admin.createUser({ email, password, email_confirm: true })
  if (error || !data?.user) {
    const msg = (error?.message || '').toLowerCase()
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return fail('An account with this email already exists. Try logging in, or use "Forgot password".')
    }
    console.error('[auth] signup createUser failed:', error?.message)
    return fail('Could not create the account right now. Please try again later.', 500)
  }

  const { error: insErr } = await supabase.from('staff').insert({
    id: data.user.id,
    email,
    name,
    branch,
    staff_code: staffCode || null,
    position: position || null,
    active: false,
    role_key: null,
  })
  if (insErr) {
    // Don't leave a login with no profile behind.
    await admin.deleteUser(data.user.id).catch(() => {})
    console.error('[auth] signup staff insert failed:', insErr.message)
    return fail('Could not save your details right now. Please try again later.', 500)
  }

  return NextResponse.json({ ok: true })
}

function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status })
}
