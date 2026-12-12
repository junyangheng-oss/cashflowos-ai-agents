'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BRANCHES } from '@/lib/access'
import { sendPasswordReset, updateStaff } from '../../actions'
import ActiveToggle from '../../ActiveToggle'

type Staff = {
  id: string
  name: string
  branch: string
  staff_code: string
  position: string
  role_key: string
  active: boolean
}

export default function StaffForm({
  staff,
  roles,
  isSelf,
}: {
  staff: Staff
  roles: { key: string; label: string }[]
  isSelf: boolean
}) {
  const router = useRouter()
  const [f, setF] = useState(staff)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()
  const set = (k: keyof Staff) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF(v => ({ ...v, [k]: e.target.value }))

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    start(async () => {
      const r = await updateStaff(staff.id, f)
      setMsg({ ok: r.ok, text: r.message })
      if (r.ok) router.refresh()
    })
  }
  const reset = () =>
    start(async () => {
      const r = await sendPasswordReset(staff.id)
      setMsg({ ok: r.ok, text: r.message })
    })

  return (
    <form onSubmit={save} className="panel auth-form" style={{ maxWidth: 560 }}>
      <label className="field"><span>Full name</span>
        <input className="login-input" value={f.name} onChange={set('name')} required />
      </label>
      <div className="field-row">
        <label className="field"><span>Branch</span>
          <select className="login-input" value={f.branch} onChange={set('branch')}>
            {BRANCHES.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Role</span>
          <select className="login-input" value={f.role_key} onChange={set('role_key')}>
            <option value="">— No role (can&apos;t log in) —</option>
            {roles.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
      </div>
      <div className="field-row">
        <label className="field"><span>Staff code</span>
          <input className="login-input" value={f.staff_code} onChange={set('staff_code')} />
        </label>
        <label className="field"><span>Position</span>
          <input className="login-input" value={f.position} onChange={set('position')} />
        </label>
      </div>

      <div className="btnrow" style={{ alignItems: 'center', marginTop: 4 }}>
        <button className="btn" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        <button className="btn ghost" type="button" onClick={reset} disabled={pending}>Send password reset email</button>
      </div>
      {msg ? <p className={msg.ok ? 'ok-msg' : 'login-error'}>{msg.text}</p> : null}

      <div className="active-line">
        <span>Active (can log in)</span>
        <ActiveToggle id={staff.id} active={staff.active} disabled={isSelf} />
      </div>
      <p className="cap" style={{ margin: 0 }}>Save the role first, then switch Active on. Switching off signs them out straight away.</p>
    </form>
  )
}
