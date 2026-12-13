import 'server-only'
import { supabase } from './supabase'
import { googleConfigured, keyProblem, sheetTabs, sheetValues } from './google'
import { branchFromSheet, hrTablesReady } from './hr'

// Daily add-only import of the "EMPLOYEE PERSONAL DETAILS FORM (Responses)" sheet
// into hr_staff. Same rule as the money sync: new form responses are added, rows
// already in the app are never changed (the app wins after import). Does nothing
// until supabase/hr.sql has been run (go-live).
export const HR_SHEET_ID = process.env.HR_STAFF_SHEET_ID || '10yjEmmKTwGutu6hj_tiQ8Ha5i4aD7TCawf-iTt87tE4'

export type HrSyncReport = { ok: boolean; skipped?: string; found: number; added: number; error?: string }

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()

export async function runHrSync({ dryRun = false } = {}): Promise<HrSyncReport> {
  if (!(await hrTablesReady())) return { ok: true, skipped: 'HR tables not created yet', found: 0, added: 0 }
  if (!googleConfigured()) return { ok: false, found: 0, added: 0, error: keyProblem() || 'Google key not loaded' }
  try {
    const tabs = await sheetTabs(HR_SHEET_ID)
    const values = await sheetValues(HR_SHEET_ID, tabs[0])
    const [head = [], ...body] = values
    const headers = head.map(norm)
    const col = (re: RegExp, before?: number) => headers.findIndex((h, i) => re.test(h) && (before == null || before < 0 || i < before))
    const iName = col(/full name/i)
    const iBranch = col(/branch/i)
    const iType = col(/employment type/i)
    const iRel = col(/^relationship/i) // emergency-contact block starts here
    const iPhone = col(/phone|contact number|h\/p|mobile/i, iRel)
    const iEmail = col(/e-?mail/i, iRel)
    const iTime = col(/timestamp/i)

    const rows = body
      .filter(r => iName >= 0 && norm(r[iName]))
      .map(r => {
        const details: Record<string, string> = {}
        headers.forEach((h, i) => { if (h) details[h] = norm(r[i]) })
        const name = norm(r[iName])
        return {
          source_key: `hrform|${norm(r[iTime])}|${name}`.toLowerCase().slice(0, 300),
          name,
          branch: branchFromSheet(norm(r[iBranch])),
          employment_type: iType >= 0 ? norm(r[iType]) || null : null,
          phone: iPhone >= 0 ? norm(r[iPhone]) || null : null,
          email: iEmail >= 0 ? norm(r[iEmail]) || null : null,
          details,
        }
      })

    const { data: have } = await supabase.from('hr_staff').select('source_key').not('source_key', 'is', null)
    const seen = new Set((have ?? []).map(h => h.source_key))
    const fresh = rows.filter(r => !seen.has(r.source_key))
    if (!dryRun && fresh.length) {
      const { error } = await supabase.from('hr_staff').insert(fresh)
      if (error) return { ok: false, found: rows.length, added: 0, error: error.message }
    }
    return { ok: true, found: rows.length, added: dryRun ? 0 : fresh.length }
  } catch (e) {
    return { ok: false, found: 0, added: 0, error: (e as Error).message }
  }
}
