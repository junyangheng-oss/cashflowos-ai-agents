import { supabase } from '@/lib/supabase'

// TEMPORARY (Worksy move): the Worksy tab posts its export here and it is saved to the
// private "imports" storage bucket. Needs the one-time token in app_settings
// ('worksy_import_token'). Delete this route once the move is done.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const CORS = {
  'Access-Control-Allow-Origin': 'https://app.worksy.io',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-import-token',
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

export async function POST(req: Request) {
  const tok = req.headers.get('x-import-token') || ''
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'worksy_import_token').maybeSingle()
  if (!data?.value || tok.length < 20 || tok !== data.value) return new Response('forbidden', { status: 401, headers: CORS })
  const name = (new URL(req.url).searchParams.get('f') || 'data').replace(/[^a-z0-9_\-]/gi, '').slice(0, 60)
  const body = await req.text()
  const up = await supabase.storage.from('imports').upload(`worksy/${name}.json`, body, { contentType: 'application/json', upsert: true })
  if (up.error) return new Response(up.error.message, { status: 500, headers: CORS })
  return new Response(`ok ${body.length}`, { headers: CORS })
}
