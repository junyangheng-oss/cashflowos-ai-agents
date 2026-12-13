// 💵 One person's pay setup (admins only): pay type, tax details, fixed items, payslips.
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { getPayrollData } from '@/lib/payroll-data'
import type { Staff } from '@/lib/hr'
import { DeleteFixed, FixedItemForm, PaySettingsForm } from '../../PayrollForms'

export default async function PaySection({ s }: { s: Staff }) {
  const thisMonth = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7)
  const pd = await getPayrollData(thisMonth)
  const me = pd.staff.find(x => x.id === s.id)
  const fixed = pd.fixed.filter(x => x.staff_id === s.id)
  const slips = pd.sample ? [] : ((await supabase.from('hr_payroll').select('month, net, status').eq('staff_id', s.id).order('month', { ascending: false }).limit(12)).data ?? [])
  return (
    <>
      <h2 style={{ margin: '22px 0 6px', fontSize: 17 }}>💵 Pay (admins only)</h2>
      <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14 }}>
        <PaySettingsForm staffId={s.id} basic={s.basic_salary} pay={me?.pay ?? {}} />
      </div>
      <h3 style={{ margin: '16px 0 6px', fontSize: 15 }}>Fixed allowances / deductions</h3>
      {fixed.length ? (
        <table className="tbl"><thead><tr><th>Item</th><th>Amount</th><th>From</th><th>Until</th><th></th></tr></thead><tbody>
          {fixed.map(x => (
            <tr key={x.id}>
              <td data-label="Item">{pd.items.find(i => i.code === x.code)?.name ?? x.code}</td>
              <td data-label="Amount">RM {Number(x.amount).toFixed(2)}</td>
              <td data-label="From">{x.start_month}</td>
              <td data-label="Until">{x.end_month ?? 'no end'}</td>
              <td>{pd.sample ? null : <DeleteFixed id={x.id} />}</td>
            </tr>
          ))}
        </tbody></table>
      ) : <p className="cap">None yet.</p>}
      <FixedItemForm staffId={s.id} items={pd.items} month={thisMonth} />
      <h3 style={{ margin: '16px 0 6px', fontSize: 15 }}>Payslips</h3>
      {pd.sample ? <p className="cap"><Link href={`/hr/payslip/${s.id}/${thisMonth}`}>Preview this month&apos;s payslip →</Link></p>
        : slips.length ? <p className="cap">{slips.map(p => <span key={p.month} style={{ marginRight: 12 }}><Link href={`/hr/payslip/${s.id}/${p.month}`}>{p.month}</Link> RM {Number(p.net).toFixed(2)} ({p.status})</span>)}</p>
        : <p className="cap">No payslips yet.</p>}
    </>
  )
}
