import 'server-only'
import { createClient } from '@supabase/supabase-js'

// A FRESH Supabase client for password checks / reset emails. Never use the
// shared client in lib/supabase.ts for signInWithPassword: after a sign-in a
// client sends the USER's token instead of the service_role key, which would
// quietly break every later database call on it.
export function authClient() {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '').replace(/\/rest\/v\d+$/i, '')
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
  })
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
export const MIN_PASSWORD = 8
