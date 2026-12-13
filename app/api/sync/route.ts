import { runSync } from '@/lib/sheet-sync'
import { runHrSync } from '@/lib/hr-sync'
import { runDpSync } from '@/lib/dp-sync'

// Run the Google Sheets sync on demand. Same fail-closed Bearer as the cron:
//   GET /api/sync          → import new rows
//   GET /api/sync?dry=1    → count what WOULD be imported, change nothing
//   GET /api/sync?only=dp  → just the Dr Partner per-doctor pull
// The response holds file names and counts only (no amounts or names).
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('forbidden', { status: 401 })
  }
  const dryRun = new URL(req.url).searchParams.get('dry') === '1'
  if (new URL(req.url).searchParams.get('only') === 'dp') {
    const dp = await runDpSync({ dryRun })
    return Response.json({ dp }, { status: dp.ok ? 200 : 500 })
  }
  const report = await runSync({ dryRun })
  const hr = await runHrSync({ dryRun }) // staff form sheet; no-op until HR go-live
  // Dr Partner runs after the sheets, so its fresher per-doctor figures win.
  const dp = await runDpSync({ dryRun })
  const ok = report.ok && dp.ok
  return Response.json({ ...report, hr, dp }, { status: ok ? 200 : 500 })
}
