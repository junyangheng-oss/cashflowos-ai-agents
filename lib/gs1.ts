// Barcode helpers (browser + server safe).
//
// Ordinary product barcodes (EAN-13 / UPC / Code 128) are just a number. Medicines
// and many dental supplies carry a GS1 code (often a small square DataMatrix) that
// also holds the batch and expiry, e.g. "(01)09555000000031(17)270630(10)LD2291".
// parseScan() pulls those out so stock-in can fill batch + expiry automatically.

// Our own codes: every item has one, "SM" + its number (SM00006). Printed as a Code 128
// label, or inside a DataMatrix batch label as GS1 company-internal AI (91):
//   (91)SM00006(17)270630(10)LD2291
export const internalCode = (id: number) => `SM${String(id).padStart(5, '0')}`
export const internalId = (code: string) => (/^SM\d{5,}$/i.test(code) ? Number(code.slice(2)) : null)

export type Scan = { raw: string; keys: string[]; gtin?: string; batch?: string; expiry?: string; serial?: string }

const GS = '\u001d'
const FIXED: Record<string, number> = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6 }

function yymmdd(v: string): string | undefined {
  if (!/^\d{6}$/.test(v)) return undefined
  const y = 2000 + Number(v.slice(0, 2))
  const m = Number(v.slice(2, 4))
  let d = Number(v.slice(4, 6))
  if (m < 1 || m > 12) return undefined
  if (d === 0) d = new Date(Date.UTC(y, m, 0)).getUTCDate() // "00" = end of that month
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function parseGs1(s: string): Record<string, string> | null {
  // Human-readable form: (01)...(17)...(10)...
  if (s.startsWith('(')) {
    const out: Record<string, string> = {}
    const re = /\((\d{2,4})\)([^(]*)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(s))) out[m[1]] = m[2].trim()
    return Object.keys(out).length ? out : null
  }
  // Raw form: AIs packed together, variable-length fields end with a GS character.
  let t = s.replace(/^\]([CdQe])\d/, '') // symbology prefix some scanners add
  if (!/^(01|02|00|91)/.test(t)) return null
  const out: Record<string, string> = {}
  while (t.length >= 2) {
    const ai2 = t.slice(0, 2)
    if (FIXED[ai2]) {
      out[ai2] = t.slice(2, 2 + FIXED[ai2])
      t = t.slice(2 + FIXED[ai2])
    } else if (ai2 === '10' || ai2 === '21' || ai2 === '22' || ai2 === '30' || ai2 === '37') {
      const end = t.indexOf(GS, 2)
      out[ai2] = end < 0 ? t.slice(2) : t.slice(2, end)
      t = end < 0 ? '' : t.slice(end + 1)
    } else break // an AI we don't need; stop safely
    if (t.startsWith(GS)) t = t.slice(1)
  }
  return out['01'] || out['02'] || out['91'] ? out : null
}

export function parseScan(input: string): Scan {
  const raw = input.replace(/[\r\n]+/g, '').trim()
  const g = parseGs1(raw)
  const keys = new Set<string>([raw])
  const scan: Scan = { raw, keys: [] }
  if (g) {
    const gtin = g['01'] || g['02']
    scan.gtin = gtin
    scan.batch = g['10'] || undefined
    scan.serial = g['21'] || undefined
    scan.expiry = g['17'] ? yymmdd(g['17']) : undefined
    if (gtin) keys.add(gtin)
    if (g['91']) keys.add(g['91'].trim())
  }
  // The same product may be printed as GTIN-14, EAN-13 or UPC-12: match all of them.
  for (const k of Array.from(keys)) {
    if (/^\d{8,14}$/.test(k)) {
      const bare = k.replace(/^0+/, '')
      keys.add(bare)
      keys.add(bare.padStart(13, '0'))
      keys.add(bare.padStart(14, '0'))
    }
  }
  scan.keys = Array.from(keys).filter(Boolean)
  return scan
}

// The code worth saving on an item: the GTIN when there is one, else what was scanned.
export const codeToSave = (s: Scan) => s.gtin ?? s.raw

export function findItem<T extends { id: number; barcodes: string[]; sku: string | null }>(items: T[], s: Scan): T | undefined {
  for (const k of s.keys) {
    const id = internalId(k)
    if (id != null) { const hit = items.find(i => i.id === id); if (hit) return hit }
  }
  const norm = (c: string) => (/^\d{8,14}$/.test(c) ? c.replace(/^0+/, '') : c.toLowerCase())
  const want = new Set(s.keys.map(norm))
  return items.find(i => i.barcodes.some(b => want.has(norm(b))) || (i.sku ? want.has(norm(i.sku)) : false))
}

// ---- Our own retail barcodes (EAN-13, in-store range) ----
// GS1 keeps prefixes 20–29 for "restricted circulation" — codes a shop makes for
// itself. Ours start with 20, so they never clash with a real product barcode, and
// every scanner and till reads them like any supermarket barcode.
export function ean13CheckDigit(d12: string): number {
  let s = 0
  for (let i = 0; i < 12; i++) s += Number(d12[i]) * (i % 2 ? 3 : 1)
  return (10 - (s % 10)) % 10
}
export const isEan13 = (c: string) => /^\d{13}$/.test(c) && ean13CheckDigit(c.slice(0, 12)) === Number(c[12])
export const isStoreBarcode = (c: string) => isEan13(c) && c.startsWith('20')
export function newStoreBarcode(taken: Iterable<string> = []): string {
  const used = new Set(taken)
  for (;;) {
    const r = new Uint32Array(2)
    globalThis.crypto.getRandomValues(r)
    const d12 = '20' + String(r[0] % 100000).padStart(5, '0') + String(r[1] % 100000).padStart(5, '0')
    const code = d12 + ean13CheckDigit(d12)
    if (!used.has(code)) return code
  }
}
