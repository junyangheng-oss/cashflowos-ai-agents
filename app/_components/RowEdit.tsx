'use client'

// Inline edit for one record: change its status, and (for Super Admin /
// Manager) move it to another branch. Shown only to roles with "View + Edit"
// on the tab; the server re-checks everything in app/record-actions.ts.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { updateRecord } from '@/app/record-actions'
import { BRANCHES } from '@/lib/access'

export const STATUS_OPTIONS: Record<string, string[]> = {
  cash_in: ['waiting', 'paid', 'overdue', 'unpaid', 'pending'],
  cash_out: ['unpaid', 'paid', 'filed', 'pending'],
  lead: ['new', 'contacted', 'appointment', 'closed', 'nurture'],
  customer: ['active', 'inactive'],
  content: ['draft', 'scheduled', 'posted'],
  task: ['open', 'done'],
}

export default function RowEdit({
  id,
  category,
  status,
  branch,
  canMoveBranch,
}: {
  id: number
  category: string
  status: string
  branch: string
  canMoveBranch: boolean
}) {
  const router = useRouter()
  const [s, setS] = useState((status || '').toLowerCase())
  const [b, setB] = useState(branch || 'HQ')
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()

  const base = STATUS_OPTIONS[category] ?? []
  const options = s && !base.includes(s) ? [s, ...base] : base
  const changed = s !== (status || '').toLowerCase() || b !== (branch || 'HQ')

  const save = () =>
    start(async () => {
      const r = await updateRecord(id, { status: s, ...(canMoveBranch ? { branch: b } : {}) })
      setMsg(r.ok ? '✓ Saved' : r.message)
      if (r.ok) router.refresh()
    })

  return (
    <div className="rowedit">
      <select className="mini" value={s} onChange={e => { setS(e.target.value); setMsg('') }} aria-label="Status">
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      {canMoveBranch ? (
        <select className="mini" value={b} onChange={e => { setB(e.target.value); setMsg('') }} aria-label="Branch">
          {BRANCHES.map(x => <option key={x.code} value={x.code}>{x.code === 'HQ' ? 'HQ' : x.name}</option>)}
        </select>
      ) : null}
      {changed ? (
        <button className="btn mini-btn" onClick={save} disabled={pending}>{pending ? '…' : 'Save'}</button>
      ) : null}
      {msg ? <span className="rowedit-msg">{msg}</span> : null}
    </div>
  )
}
