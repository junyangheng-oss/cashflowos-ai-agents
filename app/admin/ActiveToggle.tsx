'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { setActive } from './actions'

// The Active switch on each staff row. The server decides (and may refuse,
// e.g. "give them a role first" or "last admin").
export default function ActiveToggle({ id, active, disabled }: { id: string; active: boolean; disabled?: boolean }) {
  const router = useRouter()
  const [on, setOn] = useState(active)
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()

  const flip = () =>
    start(async () => {
      const next = !on
      const r = await setActive(id, next)
      if (r.ok) {
        setOn(next)
        setMsg('')
        router.refresh()
      } else {
        setMsg(r.message)
      }
    })

  return (
    <div className="toggle-wrap">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={on ? 'Active — click to switch off' : 'Inactive — click to switch on'}
        className={`toggle${on ? ' on' : ''}`}
        onClick={flip}
        disabled={pending || disabled}
        title={disabled ? "You can't switch yourself off" : undefined}
      >
        <span className="knob" />
      </button>
      {msg ? <span className="toggle-msg">{msg}</span> : null}
    </div>
  )
}
