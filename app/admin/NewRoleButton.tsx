'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { createRole } from './actions'

export default function NewRoleButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()

  if (!open) return <button className="btn ghost" onClick={() => setOpen(true)}>+ New role</button>

  const create = () =>
    start(async () => {
      const r = await createRole(label)
      if (r.ok && r.key) router.push(`/admin/roles/${r.key}`)
      else setMsg(r.message)
    })

  return (
    <div className="btnrow" style={{ alignItems: 'center' }}>
      <input className="login-input mini-input" placeholder="Role name, e.g. Dentist" value={label}
        onChange={e => setLabel(e.target.value)} autoFocus onKeyDown={e => { if (e.key === 'Enter') create() }} />
      <button className="btn" onClick={create} disabled={pending || !label.trim()}>{pending ? '…' : 'Create'}</button>
      <button className="btn ghost" onClick={() => { setOpen(false); setMsg('') }}>Cancel</button>
      {msg ? <span className="toggle-msg">{msg}</span> : null}
    </div>
  )
}
