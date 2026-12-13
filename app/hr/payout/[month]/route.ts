import { getViewer } from '@/lib/auth'
import { branchName } from '@/lib/access'
import { getPayrollData } from '@/lib/payroll-data'

// ⬇ Bank payout list for the month's CONFIRMED payslips (admins only).
// Bank name / account come from the staff form answers.
export const dynamic = 'force-dynamic'

const pick = (details: Record<string, string>, re: RegExp, not?: RegExp) =>
  Object.entries(details ?? {}).find(([k]) => re.test(k) && !(not && not.test(k)))?.[1] ?? ''
const csv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

export async function GET(_req: Request, { params }: { params: Promise<{ month: string }> }) {
  const viewer = await getViewer()
  if (!viewer?.isAdmin) return new Response('forbidden', { status: 403 })
  const { month } = await params
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response('bad month', { status: 400 })
  const d = await getPayrollData(month)
  const rows = d.payslips.filter(p => p.status === 'confirmed')
  const lines = [['Name', 'Branch', 'Bank', 'Account number', 'Net pay (RM)', 'Pay date'].map(csv).join(',')]
  for (const p of rows) {
    const s = d.staff.find(x => x.id === p.staff_id)
    if (!s) continue
    lines.push([s.name, branchName(s.branch), pick(s.details, /bank/i, /account|no\b|number/i), pick(s.details, /account (no|number)|bank account/i), Number(p.net).toFixed(2), p.pay_date ?? ''].map(csv).join(','))
  }
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="payout-${month}.csv"`, 'cache-control': 'no-store' },
  })
}
