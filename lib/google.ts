import 'server-only'
import crypto from 'crypto'

// Read-only access to Google Drive + Sheets as a Google Cloud "service account"
// (a robot Google identity). The robot only sees files someone has SHARED with
// its email address. Key comes from the GOOGLE_SERVICE_ACCOUNT_JSON env var (the
// whole downloaded JSON key, pasted as-is, or base64 of it). Never commit it.

type Key = { client_email: string; private_key: string }

// The first complete {...} object in s (string-aware), so a key pasted twice,
// or with stray text after it, still loads.
function firstObject(s: string): string {
  let depth = 0, inStr = false, esc = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return s.slice(0, i + 1)
  }
  return s
}

function parseKeyText(raw: string): Record<string, unknown> {
  const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  try { return JSON.parse(text) } catch { return JSON.parse(firstObject(text.trim())) }
}

function loadKey(): Key | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (!raw) return null
  try {
    const k = parseKeyText(raw) as { client_email?: string; private_key?: string }
    if (!k.client_email || !k.private_key) return null
    return { client_email: k.client_email, private_key: String(k.private_key).replace(/\\n/g, '\n') }
  } catch {
    return null
  }
}

export const googleConfigured = () => loadKey() !== null

// Why the key failed to load, without revealing any of it (length + shape only).
export function keyProblem(): string {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (raw === undefined) return 'GOOGLE_SERVICE_ACCOUNT_JSON is not set'
  const t = raw.trim()
  if (!t) return 'GOOGLE_SERVICE_ACCOUNT_JSON is empty'
  const copies = (t.match(/"private_key_id"/g) || []).length
  const shape = `${t.length} chars, ${copies} key id field(s), starts with ${t.startsWith('{') ? '{' : 'a non-{ character'}, ends with ${t.endsWith('}') ? '}' : 'a non-} character'}`
  try {
    const k = parseKeyText(t) as { client_email?: string; private_key?: string }
    if (!k.client_email || !k.private_key) return `GOOGLE_SERVICE_ACCOUNT_JSON is JSON but has no client_email/private_key (${shape})`
    return ''
  } catch {
    return `GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (${shape})`
  }
}
export const robotEmail = () => loadKey()?.client_email ?? null

let cached: { token: string; exp: number } | null = null

async function accessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const key = loadKey()
  if (!key) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set or not valid JSON')
  const now = Math.floor(Date.now() / 1000)
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned =
    b64({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    b64({
      iss: key.client_email,
      scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`Google sign-in failed: ${body.error_description || body.error || res.status}`)
  cached = { token: body.access_token, exp: Date.now() + body.expires_in * 1000 }
  return cached.token
}

async function gget(url: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Google API ${res.status}: ${body?.error?.message || 'error'}`)
  return body
}

export type DriveFile = { id: string; name: string; modifiedTime: string }

// Google Sheets the robot can see whose name contains `text`.
export async function findSheets(text: string): Promise<DriveFile[]> {
  const q = `name contains '${text.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`
  const out: DriveFile[] = []
  let pageToken = ''
  do {
    const url =
      'https://www.googleapis.com/drive/v3/files?' +
      new URLSearchParams({
        q,
        fields: 'nextPageToken, files(id, name, modifiedTime)',
        pageSize: '200',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        ...(pageToken ? { pageToken } : {}),
      })
    const body = await gget(url)
    out.push(...(body.files ?? []))
    pageToken = body.nextPageToken || ''
  } while (pageToken)
  return out
}

// Every Google Sheet inside a folder and its subfolders (walks the tree, so it
// works the moment a folder is shared, without waiting for Drive's search index).
// Returns null if the robot cannot open the folder at all (not shared yet).
export async function sheetsInFolder(rootId: string, maxFolders = 400): Promise<DriveFile[] | null> {
  try {
    await gget(`https://www.googleapis.com/drive/v3/files/${rootId}?fields=id&supportsAllDrives=true`)
  } catch {
    return null
  }
  const FOLDER = 'application/vnd.google-apps.folder'
  const SHEET = 'application/vnd.google-apps.spreadsheet'
  const out: DriveFile[] = []
  const listFolder = async (folder: string): Promise<string[]> => {
    const sub: string[] = []
    let pageToken = ''
    do {
      const body = await gget(
        'https://www.googleapis.com/drive/v3/files?' +
          new URLSearchParams({
            // only folders and sheets: skips the thousands of receipts/PDFs/photos
            q: `'${folder}' in parents and trashed = false and (mimeType = '${FOLDER}' or mimeType = '${SHEET}')`,
            fields: 'nextPageToken, files(id, name, mimeType, modifiedTime)',
            pageSize: '1000',
            supportsAllDrives: 'true',
            includeItemsFromAllDrives: 'true',
            ...(pageToken ? { pageToken } : {}),
          }),
      )
      for (const f of body.files ?? []) {
        if (f.mimeType === FOLDER) sub.push(f.id)
        else out.push({ id: f.id, name: f.name, modifiedTime: f.modifiedTime })
      }
      pageToken = body.nextPageToken || ''
    } while (pageToken)
    return sub
  }
  // breadth-first, 10 folders at a time
  let level = [rootId]
  let seen = 0
  while (level.length && seen < maxFolders) {
    const next: string[] = []
    for (let i = 0; i < level.length && seen < maxFolders; i += 10) {
      const batch = level.slice(i, i + 10)
      seen += batch.length
      for (const sub of await Promise.all(batch.map(listFolder))) next.push(...sub)
    }
    level = next
  }
  return out
}

// Tab names of a spreadsheet.
export async function sheetTabs(id: string): Promise<string[]> {
  const body = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=sheets.properties.title`)
  return (body.sheets ?? []).map((s: any) => s.properties.title as string)
}

// All cells of one tab as text, exactly as shown in Sheets ("RM 1,234.00", "05/11/2026").
export async function sheetValues(id: string, tab: string): Promise<string[][]> {
  const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'`)
  const body = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}?valueRenderOption=FORMATTED_VALUE`)
  return (body.values ?? []).map((r: any[]) => r.map(c => (c == null ? '' : String(c))))
}
