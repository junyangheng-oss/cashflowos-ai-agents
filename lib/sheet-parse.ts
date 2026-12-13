// Pure parsers for the two Google Sheet layouts the daily sync imports.
// No network, no database: easy to test with sample rows.
//
//  1) "Smileage Payment Record - <MON> <YEAR>" (MONTHLY REPORT folder) → Cash Out.
//     One tab per branch. Each bill line starts with a DD/MM/YYYY date in column A:
//     A date | B supplier/provider/claimant | C invoice/bill/receipt no | D amount |
//     E due date | F billed to | G source | H Paid/Unpaid | I paid date | J receipt |
//     K remarks | L category. Summary, subtotal, header and note rows are skipped.
//     Remarks / source / receipt columns are NOT imported (they can name patients).
//
//  2) "SMILEAGE <BRANCH> - Payment Type by Doctor - <MON> <YEAR>" (the DP export) → Cash In.
//     A doctor-name row, then ("", payment type, amount) rows, then a subtotal row.
//     Panel/insurer types become money still owed ("waiting"); the rest is collected.

export type ImportRow = {
  source_key: string
  category: 'cash_in' | 'cash_out'
  title: string
  status: string
  amount: number
  due_date: string | null
  branch: string
  meta: Record<string, unknown>
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

// "NOV 2026" / "November 2026" / "SEPT 2026" inside a file name → "2026-11".
export function monthFromName(name: string): string | null {
  const m = name.toUpperCase().match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+(20\d\d)\b/)
  if (!m) return null
  return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}`
}

export const monthEnd = (ym: string) => {
  const [y, mo] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)
}

// "RM 1,234.50" / "1,234.50" / "-12" → number (NaN if not a number).
export function parseAmount(s: string | undefined): number {
  const t = String(s ?? '').replace(/RM/i, '').replace(/[,\s]/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN
  return Number(t)
}

// DD/MM/YYYY or DD-MM-YYYY → YYYY-MM-DD (null if not a date).
export function parseDate(s: string | undefined): string | null {
  const m = String(s ?? '').trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (!m) return null
  const [, d, mo, y] = m
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return null
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
}

// Payment Record tab name → app branch code. MASTER and unknown tabs are skipped.
export function branchFromTab(tab: string): string | null {
  const t = tab.trim().toUpperCase()
  if (t.startsWith('BLOOMING')) return 'HQ'
  if (t.startsWith('SUTERA') || t === 'JB') return 'SUTERA'
  if (t.startsWith('ECO')) return 'ECO'
  if (t.startsWith('CHERAS')) return 'CHERAS'
  if (t === 'KL' || t.startsWith('KL ')) return 'KL'
  if (t.startsWith('PENANG')) return 'PENANG'
  return null
}

// "SMILEAGE KL - Payment Type by Doctor - NOV 2026" → "KL".
export function branchFromFileName(name: string): string | null {
  const m = name.toUpperCase().match(/SMILEAGE\s+([A-Z ]+?)\s*[-–]/)
  if (!m) return null
  const w = m[1].trim()
  if (w === 'JB') return 'SUTERA'
  if (w.startsWith('ECO')) return 'ECO'
  return ['KL', 'CHERAS', 'SUTERA', 'PENANG'].includes(w) ? w : w === 'HQ' || w.startsWith('BLOOMING') ? 'HQ' : null
}

// Money moving between group companies (HQ = Blooming Holdings, or another Smileage clinic).
export const isIntercompany = (name: string) => /blooming|smileage|klinik pergigian smileage/i.test(name)

const norm = (s: string) => s.trim().replace(/\s+/g, ' ')

export function parsePaymentRecordTab(rows: string[][], tab: string, fileName: string): ImportRow[] {
  const branch = branchFromTab(tab)
  if (!branch) return []
  const out: ImportRow[] = []
  for (const r of rows) {
    const date = parseDate(r[0])
    const amount = parseAmount(r[3])
    const name = norm(r[1] ?? '')
    if (!date || !name || !Number.isFinite(amount) || amount === 0) continue
    const ref = norm(r[2] ?? '')
    const status = /^paid/i.test(r[7] ?? '') ? 'paid' : 'unpaid'
    const category = norm(r[11] ?? '') || 'Supplier Invoice'
    const intercompany = isIntercompany(name)
    out.push({
      source_key: ['payrec', branch, category, ref || `${date}|${amount}`, name].join('|').toLowerCase().slice(0, 300),
      category: 'cash_out',
      title: name.slice(0, 160),
      status,
      amount,
      due_date: date,
      branch,
      meta: {
        category: intercompany ? `${category} · inter-company` : category,
        ref: ref || null,
        due: parseDate(r[4]),
        billed_to: norm(r[5] ?? '') || null,
        paid_date: parseDate(r[8]),
        intercompany,
        source: fileName,
      },
    })
  }
  return out
}

// Payment types that are money already collected at the counter. Anything else
// (AIA, MEDNEFITS, Compumed, HEALTHMETRICS, …) is a panel/insurer claim still owed.
const COLLECTED = /^(visa|master|amex|debit|credit|card|other card|cash|qr|duitnow|e-?wallet|tng|touch|grab|boost|my ?debit|alipay|wechat|shopee|spay|mae|fpx|bank transfer|transfer|online|deposit|cheque|union ?pay|unionpay)/i

export function parsePaymentTypeByDoctor(rows: string[][], fileName: string): ImportRow[] {
  const branch = branchFromFileName(fileName)
  const ym = monthFromName(fileName)
  if (!branch || !ym) return []
  type Doc = { name: string; collected: number; panel: number; byType: Record<string, number> }
  const docs: Doc[] = []
  let cur: Doc | null = null
  for (const r of rows) {
    const a = norm(r[0] ?? '')
    const type = norm(r[1] ?? '')
    const amt = parseAmount(r[2])
    if (a && !type && !/^doctor$/i.test(a) && !/total/i.test(a)) {
      cur = { name: a, collected: 0, panel: 0, byType: {} }
      docs.push(cur)
      continue
    }
    if (!cur || !type || !Number.isFinite(amt) || /total/i.test(type)) continue
    cur.byType[type] = (cur.byType[type] ?? 0) + amt
    if (COLLECTED.test(type)) cur.collected += amt
    else cur.panel += amt
  }
  const label = new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  const out: ImportRow[] = []
  for (const d of docs) {
    const meta = { doctor: d.name, month: ym, by_type: d.byType, source: fileName }
    if (d.collected) {
      out.push({
        source_key: `dp|${branch}|${ym}|${d.name}|collected`.toLowerCase(),
        category: 'cash_in',
        title: `${label} collections — ${d.name}`,
        status: 'paid',
        amount: Math.round(d.collected * 100) / 100,
        due_date: monthEnd(ym),
        branch,
        meta: { ...meta, category: 'Patient collections' },
      })
    }
    if (d.panel) {
      out.push({
        source_key: `dp|${branch}|${ym}|${d.name}|panel`.toLowerCase(),
        category: 'cash_in',
        title: `${label} panel claims — ${d.name}`,
        status: 'waiting',
        amount: Math.round(d.panel * 100) / 100,
        due_date: monthEnd(ym),
        branch,
        meta: { ...meta, category: 'Panel / insurer claims' },
      })
    }
  }
  return out
}
