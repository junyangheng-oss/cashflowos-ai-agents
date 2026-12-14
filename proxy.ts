import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE, sessionsEnabled, verifySession } from '@/lib/session'

// 🔒 Don't edit — this keeps your app safe.
// The front-door gate (Next 16 calls this file `proxy.ts`). Every page needs a
// valid, SIGNED staff session cookie; anything else goes to /login. Which tabs a
// person may open (and which branch they see) is checked again on each page in
// lib/auth.ts, against the database, so a deactivated account stops working on
// its next click.
//
// If Supabase isn't configured yet there is nothing to log in against, so we
// don't gate (the app shows a calm setup banner instead).
export async function proxy(req: NextRequest) {
  if (!sessionsEnabled()) return NextResponse.next()

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value)
  if (session) return NextResponse.next()

  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  return NextResponse.redirect(url)
}

// The matcher protects every page EXCEPT the ones below, which must stay reachable
// without a session:
//   • /login, /signup, /forgot, /reset, /api/auth/* — you can't log in through a locked door
//   • /api/telegram           — Telegram's webhook (has its own secret-header guard)
//   • /api/cron-daily         — the daily cron (has its own fail-closed Bearer guard)
//   • /api/sync               — Google Sheets sync (same fail-closed Bearer guard)
//   • /api/hr-import          — TEMPORARY Worksy move upload (one-time token guard)
//   • /manifest.webmanifest   — the REAL PWA manifest (app/manifest.ts serves HERE);
//     /manifest.json          — belt-and-braces extra so install never silently breaks
//   • /icons/*, /favicon.ico, /_next/* — static assets the install/render needs
// A single missed exclusion here = a locked webhook, so keep this list exact.
export const config = {
  matcher: [
    '/((?!login|signup|forgot|reset|api/auth|api/telegram|api/cron-daily|api/sync|api/hr-import|manifest\\.webmanifest|manifest\\.json|icons|_next|favicon\\.ico).*)',
  ],
}
