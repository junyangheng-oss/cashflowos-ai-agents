'use client'
import { useState } from 'react'
import Link from 'next/link'
import AuthCard from '@/app/_components/AuthCard'

export default function Forgot() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) setSent(true)
      else setError(body.message || 'Could not send the email. Try again.')
    } catch {
      setError('Something went wrong reaching the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <AuthCard title="Check your email 📬" subtitle="If that email has an account, a reset link is on its way.">
        <p className="decided">Open the link in the email to choose a new password. It can take a few minutes; check spam too.</p>
        <div className="auth-links"><Link href="/login">Back to log in</Link></div>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Forgot password" subtitle="We'll email you a link to set a new password.">
      <form onSubmit={submit} className="auth-form">
        <label className="field"><span>Work email</span>
          <input className="login-input" type="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus />
        </label>
        {error ? <p className="login-error">{error}</p> : null}
        <button className="btn" type="submit" disabled={busy || !email} style={{ width: '100%', marginTop: 6 }}>
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <div className="auth-links"><Link href="/login">Back to log in</Link></div>
    </AuthCard>
  )
}
