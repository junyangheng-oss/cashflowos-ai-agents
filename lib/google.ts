import 'server-only'
import crypto from 'crypto'

// Read-only access to Google Drive + Sheets as a Google Cloud "service account"
// (a robot Google identity). The robot only sees files someone has SHARED with
// its email address. Key comes from the GOOGLE_SERVICE_ACCOUNT_JSON env var (the
// whole downloaded JSON key, pasted as-is, or base64 of it). Never commit it.

type Key = { client_email: string; private_key: string }

function loadKey(): Key | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (!raw) return null
  try {
    const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
    const k = JSON.parse(text)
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
  const shape = `${t.length} chars, starts with ${t.startsWith('{') ? '{' : 'a non-{ character'}, ends with ${t.endsWith('}') ? '}' : 'a non-} character'}`
  try {
    const k = JSON.parse(t.startsWith('{') ? t : Buffer.from(t, 'base64').toString('utf8'))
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
