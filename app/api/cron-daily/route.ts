import { timingSafeEqual } from 'crypto'
import { sendMessage } from '@/lib/telegram'
import { todayISO } from '@/lib/records'
import { propose, proposeAndNotify, runAutopilot } from '@/lib/actions'
import { SCHEDULED, type ProposalDraft } from '@/agents/registry'
import { runSync } from '@/lib/sheet-sync'
import { runHrSync } from '@/lib/hr-sync'
import { composeBrief, getSetting, setSetting } from '@/lib/brief'

// 🔒 Don't edit — this keeps your robot safe.
// THE daily morning job. Who calls it (all in the cloud, laptop can be off):
//   • Supabase pg_cron at exactly 08:00 Malaysia (00:00 UTC) -> GET /api/cron-daily
//     authenticated with a random token the database made itself (app_settings.cron_token),
//   • Vercel Cron at ~09:00 Malaysia -> GET /api/cron-daily?backup=1 (CRON_SECRET):
//     sends ONLY if the 8am run did not happen today (a safety net),
//   • ?test=1 (either auth): the same brief, sent ONLY to OWNER_CHAT_ID, no robots run.
// It runs, in order: ⓪ Google Sheets sync, ① the brief (money, branch table, river,
// needs-you, optional Jarvis note), ② the sweep of 'daily' agents (proposals only).
//
// AUTH FAILS CLOSED: no matching token = 401.

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function recipients(): string[] {
  const team = (process.env.TELEGRAM_TEAM_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s))
  const list = team.length
    ? team
    : ([process.env.OWNER_CHAT_ID?.trim()].filter(Boolean) as string[])
  return Array.from(new Set(list))
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

async function isAuthed(req: Request): Promise<boolean> {
  const got = req.headers.get('authorization') || ''
  if (!got.startsWith('Bearer ') || got.length < 15) return false
  const secret = process.env.CRON_SECRET?.trim()
  if (secret && same(got, `Bearer ${secret}`)) return true
  const dbToken = (await getSetting('cron_token'))?.trim()
  return !!dbToken && dbToken.length >= 32 && same(got, `Bearer ${dbToken}`)
}

// Malaysia's calendar date (UTC+8), so "already sent today" matches your morning.
const myDate = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

export async function GET(req: Request) {
  if (!(await isAuthed(req))) return new Response('forbidden', { status: 401 })

  const qs = new URL(req.url).searchParams
  const test = qs.get('test') === '1'
  const backup = qs.get('backup') === '1'
  const today = todayISO()

  // Safety net: if the 8am run already went out today, the 9am backup does nothing.
  if (backup && !test && (await getSetting('last_brief_date')) === myDate()) {
    return Response.json({ ok: true, skipped: 'already sent today' })
  }

  // ⓪ Pull new rows from the Google Sheets first. A sync failure never blocks the brief.
  let synced: { added: number; error?: string } = { added: 0 }
  try {
    const r = await runSync()
    synced = { added: r.added, error: r.error }
  } catch (e) {
    synced = { added: 0, error: (e as Error).message }
  }

  // Staff form sheet -> HR panel (no-op until HR go-live). Never blocks the brief.
  const hr = await runHrSync().catch(e => ({ ok: false, found: 0, added: 0, error: (e as Error).message }))
  if (!hr.ok) console.error('[CFO] HR sync failed:', hr.error)

  // ① The brief.
  const { message, plain, needsYes, rows } = await composeBrief({ today, test, synced })
  const owner = process.env.OWNER_CHAT_ID?.trim()
  const to = test ? (owner ? [owner] : []) : recipients()
  // If Telegram rejects the full brief, retry once without the AI note.
  const sendOne = async (id: string) => (await sendMessage(id, message)) || (await sendMessage(id, plain))
  const sends = await Promise.allSettled(to.map(sendOne))
  const sent = sends.filter((r) => r.status === 'fulfilled' && r.value === true).length
  if (!test && sent > 0) await setSetting('last_brief_date', myDate())

  // A test stops here: no robots, no proposals.
  if (test) {
    return Response.json({ ok: true, test: true, sent, recipients: to.length, sheets_added: synced.added, sheets_error: synced.error ?? null, hr_found: hr.found, hr_added: hr.added, hr_error: hr.error ?? null })
  }

  // ② SWEEP the scheduled agents — CREATE proposals only (they pass through ASK).
  let created = 0
  for (const agent of SCHEDULED) {
    let drafts: ProposalDraft[] = []
    try {
      drafts = agent.check(rows, today)
    } catch (e) {
      console.error(`[CFO] scheduled check "${agent.key}" threw:`, e)
      continue
    }
    for (const d of drafts) {
      // 🟢 GRADUATED (auto) — the owner has taught this one; run it once, then tell
      // them. Still the same claim-check funnel, still undoable, still audited.
      if (d.auto) {
        const done = await runAutopilot(agent.key, d.payload)
        if (done) {
          created++
          if (owner) {
            await sendMessage(
              owner,
              `🟢 <b>${agent.label}</b> handled this for you: ${d.text}\n` +
                `Reply <code>/undo-${done.row.id}</code> within 24h to reverse.`,
            )
          }
        }
        continue
      }
      // 🟡 ASK-FIRST (the default) — create the proposal and surface the buttons.
      // With an owner we send the buttons to them; otherwise just record the
      // proposal (it still shows on the Approvals tab). Either way: create, not run.
      const row = owner
        ? await proposeAndNotify({
            agentKey: agent.key,
            idempotencyKey: d.idempotencyKey,
            payload: d.payload,
            chatId: owner,
            text: d.text,
          })
        : await propose({ agentKey: agent.key, idempotencyKey: d.idempotencyKey, payload: d.payload })
      if (row) created++
    }
  }

  return Response.json({
    ok: true,
    sent,
    recipients: to.length,
    needs_yes: needsYes,
    proposals_created: created,
    sheets_added: synced.added,
    sheets_error: synced.error ?? null,
    hr_found: hr.found, hr_added: hr.added, hr_error: hr.error ?? null,
  })
}
