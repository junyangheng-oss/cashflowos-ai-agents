// Signed session cookie for staff logins. Used by proxy.ts (the gate) and by
// lib/auth.ts (who is this?). Web Crypto only, so it runs in any runtime.
//
// Cookie value = base64url(JSON {uid, ver, exp}) + "." + hex HMAC-SHA256 of it.
// It can't be forged without the server secret, it expires, and `ver` lets an
// admin sign someone out everywhere (bump staff.session_version).
// The secret is SESSION_SECRET if set, else derived from the service_role key
// (already a server-only secret), so no new env var is required.

export const SESSION_COOKIE = 'sd_session'
export const SESSION_DAYS = 30

export type SessionData = { uid: string; ver: number; exp: number }

function secret(): string {
  const s = (process.env.SESSION_SECRET ?? '').trim()
  if (s) return s
  const k = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  return k ? `sd-session-v1:${k}` : ''
}

export const sessionsEnabled = () => secret() !== ''

const enc = new TextEncoder()

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function fromB64url(s: string): string {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : ''
  return atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
}

async function hmacHex(data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
  return Array.from(sig, b => b.toString(16).padStart(2, '0')).join('')
}

// Constant-time string compare (both are hex digests of equal length).
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function signSession(uid: string, ver: number): Promise<string> {
  const exp = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
  const body = b64url(enc.encode(JSON.stringify({ uid, ver, exp })))
  return `${body}.${await hmacHex(body)}`
}

export async function verifySession(token: string | undefined | null): Promise<SessionData | null> {
  if (!token || !sessionsEnabled()) return null
  const dot = token.lastIndexOf('.')
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!safeEqual(sig, await hmacHex(body))) return null
  try {
    const data = JSON.parse(fromB64url(body)) as SessionData
    if (typeof data.uid !== 'string' || typeof data.ver !== 'number' || typeof data.exp !== 'number') return null
    if (data.exp < Date.now()) return null
    return data
  } catch {
    return null
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_DAYS * 24 * 60 * 60,
}
