// Daily pull from Dr Partner (thedrpartner.com) → Collection, per doctor.
//
// For each branch that has a Dr Partner login saved in Vercel
// (DP_<BRANCH>_EMAIL + DP_<BRANCH>_PASSWORD, e.g. DP_KL_EMAIL / DP_KL_PASSWORD),
// it signs in, reads "Monthly payment type (Doctor)" for this month (and, in the
// first 7 days of a month, last month too, so late entries are caught), and
// REPLACES that branch-month's Collection rows (source_key "dp|<branch>|<yyyy-mm>|…").
// Same row shape as the Google Sheet import, so the Collection page's
// "Sales by doctor" table shows it. If sign-in or reading fails, nothing is deleted.
import { supabase } from '@/lib/supabase'
import { parsePaymentTypeByDoctor } from '@/lib/sheet-parse'

const BASE = 'https://thedrpartner.com'
const BRANCHES = ['KL', 'CHERAS', 'SUTERA', 'ECO', 'PENANG'] as const
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

export type DpReport = { ok: boolean; branches: { branch: string; month: string; doctors?: number; total?: number; error?: string }[] }

// Today in Malaysia as YYYY-MM-DD.
function myToday(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
}

function cookiesFrom(res: Response, jar: Map<string, string>) {
  const list = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
  for (const c of list) {
    const [pair] = c.split(';')
    const i = pair.indexOf('=')
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
  }
}
const cookieHeader = (jar: Map<string, string>) => Array.from(jar, ([k, v]) => `${k}=${v}`).join('; ')

// GET/POST with a cookie jar, following redirects by hand so cookies set on the way are kept.
async function go(url: string, jar: Map<string, string>, init: RequestInit = {}): Promise<Response> {
  let res = await fetch(url, { ...init, redirect: 'manual', headers: { ...(init.headers ?? {}), cookie: cookieHeader(jar) } })
  cookiesFrom(res, jar)
  for (let hops = 0; hops < 5 && res.status >= 300 && res.status < 400; hops++) {
    const loc = res.headers.get('location')
    if (!loc) break
    res = await fetch(new URL(loc, url).toString(), { redirect: 'manual', headers: { cookie: cookieHeader(jar) } })
    cookiesFrom(res, jar)
  }
  return res
}

async function login(email: string, password: string): Promise<Map<string, string>> {
  const jar = new Map<string, string>()
  await go(`${BASE}/drlogin.php`, jar)
  await go(`${BASE}/drlogin2.php`, jar, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }).toString(),
  })
  return jar
}

const clean = (s: string) =>
  s.replace(/<[^>]*>/g, '').replace(/&nbsp;|&ensp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

// The report endpoint returns {"rptform": "<html with a table>"}: one row per doctor
// name, then ("", payment type, amount) rows, then a subtotal row.
export function rowsFromReport(html: string): string[][] {
  return html
    .split(/<tr\b[^>]*>/i)
    .slice(1)
    .map(tr => tr.split(/<td\b[^>]*>/i).slice(1).map(clean))
    .filter(cells => cells.some(Boolean))
}

async function readMonth(jar: Map<string, string>, ym: string): Promise<string[][]> {
  const res = await go(`${BASE}/bmthlydocpaytype_list.php?aym=${ym.replace('-', '')}`, jar)
  const text = await res.text()
  let html: string
  try {
    html = String(JSON.parse(text).rptform ?? '')
  } catch {
    throw new Error('Dr Partner did not return the report (sign-in may have failed)')
  }
  if (!/Monthly payment type/i.test(html)) throw new Error('Unexpected report format from Dr Partner')
  return rowsFromReport(html)
}

export async function runDpSync({ dryRun = false } = {}): Promise<DpReport> {
  const today = myToday()
  const thisMonth = today.slice(0, 7)
  const d = new Date(`${thisMonth}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() - 1)
  const lastMonth = d.toISOString().slice(0, 7)
  const months = Number(today.slice(8, 10)) <= 7 ? [lastMonth, thisMonth] : [thisMonth]
  const report: DpReport = { ok: true, branches: [] }

  for (const branch of BRANCHES) {
    const email = process.env[`DP_${branch}_EMAIL`]?.trim()
    const password = process.env[`DP_${branch}_PASSWORD`]
    if (!email || !password) continue
    let jar: Map<string, string>
    try {
      jar = await login(email, password)
    } catch (e) {
      report.ok = false
      report.branches.push({ branch, month: thisMonth, error: `sign-in failed: ${(e as Error).message}` })
      continue
    }
    for (const ym of months) {
      try {
        const rows = await readMonth(jar, ym)
        const fileName = `SMILEAGE ${branch} - Payment Type by Doctor - ${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
        const out = parsePaymentTypeByDoctor(rows, fileName)
        const current = ym === thisMonth
        const asOf = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
        for (const r of out) {
          if (current) r.title += ` (to ${asOf})`
          r.meta = { ...r.meta, source: 'Dr Partner · Monthly payment type (Doctor)', ...(current ? { as_of: today } : {}), synced_at: new Date().toISOString() }
        }
        const total = Math.round(out.reduce((s, r) => s + r.amount, 0) * 100) / 100
        const doctors = new Set(out.map(r => r.meta.doctor)).size
        report.branches.push({ branch, month: ym, doctors, total })
        if (dryRun || out.length === 0) continue
        const prefix = `dp|${branch.toLowerCase()}|${ym}|`
        const del = await supabase.from('records').delete().like('source_key', `${prefix}%`)
        if (del.error) throw new Error(del.error.message)
        const ins = await supabase.from('records').insert(out)
        if (ins.error) throw new Error(ins.error.message)
      } catch (e) {
        report.ok = false
        report.branches.push({ branch, month: ym, error: (e as Error).message })
      }
    }
  }
  return report
}
