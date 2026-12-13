import { runSync } from '@/lib/sheet-sync'
import { runHrSync } from '@/lib/hr-sync'

// Run the Google Sheets sync on demand. Same fail-closed Bearer as the cron:
//   GET /api/sync          → import new rows
//   GET /api/sync?dry=1    → count what WOULD be imported, change nothing
// The response holds file names and counts only (no amounts or names).
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('forbidden', { status: 401 })
  }
  const dryRun = new URL(req.url).searchParams.get('dry') === '1'
  const report = await runSync({ dryRun })
  const hr = await runHrSync({ dryRun }) // staff form sheet; no-op until HR go-live
  return Response.json({ ...report, hr }, { status: report.ok ? 200 : 500 })
}
