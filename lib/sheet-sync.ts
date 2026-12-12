import 'server-only'
import { supabase } from './supabase'
import { findSheets, googleConfigured, keyProblem, robotEmail, sheetTabs, sheetValues } from './google'
import { monthFromName, parsePaymentRecordTab, parsePaymentTypeByDoctor, type ImportRow } from './sheet-parse'

// The daily Google Sheets â†’ Supabase sync (runs from the 9am cron, or /api/sync).
// Rule agreed with the owner: the app wins after import, so the sync only ADDS rows
// it has never seen (matched on records.source_key). It never edits or deletes.
//   â€¢ Cash Out â† "Smileage Payment Record - <MON> <YEAR>", from Nov 2026 onward
//   â€¢ Cash In  â† "SMILEAGE <BRANCH> - Payment Type by Doctor - <MON> <YEAR>" (DP export)

export const CASH_OUT_FROM = '2026-11'

export type SyncReport = {
  ok: boolean
  dryRun: boolean
  robot: string | null
  files: { name: string; rows: number; error?: string }[]
  found: number
  added: number
  byBranch: Record<string, { cash_in: number; cash_out: number }>
  error?: string
}

export async function runSync({ dryRun = false } = {}): Promise<SyncReport> {
  const report: SyncReport = { ok: false, dryRun, robot: robotEmail(), files: [], found: 0, added: 0, byBranch: {} }
  if (!googleConfigured()) return { ...report, error: keyProblem() || 'Google key not loaded' }

  const rows: ImportRow[] = []
  try {
    const payRecords = (await findSheets('Payment Record')).filter(f => {
      const ym = monthFromName(f.name)
      return /smileage payment record/i.test(f.name) && !!ym && ym >= CASH_OUT_FROM
    })
    for (const f of payRecords) {
      try {
        let n = 0
        for (const tab of await sheetTabs(f.id)) {
          if (/master/i.test(tab)) continue
          const got = parsePaymentRecordTab(await sheetValues(f.id, tab), tab, f.name)
          rows.push(...got)
          n += got.length
        }
        report.files.push({ name: f.name, rows: n })
      } catch (e) {
        report.files.push({ name: f.name, rows: 0, error: (e as Error).message })
      }
    }

    const dpFiles = (await findSheets('Payment Type by Doctor')).filter(f => !!monthFromName(f.name))
    for (const f of dpFiles) {
      try {
        const tabs = await sheetTabs(f.id)
        const got = parsePaymentTypeByDoctor(await sheetValues(f.id, tabs[0]), f.name)
        rows.push(...got)
        report.files.push({ name: f.name, rows: got.length })
      } catch (e) {
        report.files.push({ name: f.name, rows: 0, error: (e as Error).message })
      }
    }
  } catch (e) {
    return { ...report, error: (e as Error).message }
  }

  // One row per source_key (the same bill can appear in two monthly files).
  const unique = Array.from(new Map(rows.map(r => [r.source_key, r])).values())
  report.found = unique.length

  // Which keys are already in the app?
  const existing = new Set<string>()
  const keys = unique.map(r => r.source_key)
  for (let i = 0; i < keys.length; i += 200) {
    const { data, error } = await supabase.from('records').select('source_key').in('source_key', keys.slice(i, i + 200))
    if (error) return { ...report, error: `Could not read records: ${error.message}` }
    for (const d of data ?? []) existing.add(d.source_key)
  }
  const fresh = unique.filter(r => !existing.has(r.source_key))
  for (const r of fresh) {
    const b = (report.byBranch[r.branch] ??= { cash_in: 0, cash_out: 0 })
    b[r.category]++
  }

  if (!dryRun && fresh.length) {
    for (let i = 0; i < fresh.length; i += 200) {
      const { error } = await supabase.from('records').insert(fresh.slice(i, i + 200))
      if (error) return { ...report, error: `Could not save rows: ${error.message}` }
    }
  }
  report.added = fresh.length
  report.ok = true
  return report
}
