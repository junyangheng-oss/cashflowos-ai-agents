'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import AuthCard from '@/app/_components/AuthCard'

// Where the reset email's link lands. Supabase puts a short-lived recovery
// token in the address after "#"; we read it here and send it with the new
// password to /api/auth/reset.
export default function Reset() {
  const [token, setToken] = useState<string | null>(null)
  const [linkError, setLinkError] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const query = new URLSearchParams(window.location.search)
    const t = hash.get('access_token')
    if (t) {
      setToken(t)
      window.history.replaceState(null, '', '/reset') // keep the token out of history
    } else {
      setLinkError(hash.get('error_description') || query.get('error_description') || 'This reset link is invalid or has expired.')
    }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (password !== confirm) return setError('The two passwords do not match.')
    setBusy(true)
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: token, password }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) setDone(true)
      else setError(body.message || 'Could not change the password. Try again.')
    } catch {
      setError('Something went wrong reaching the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <AuthCard title="Password changed ✅" subtitle="You can now log in with your new password.">
        <div className="auth-links"><Link href="/login">Go to log in</Link></div>
      </AuthCard>
    )
  }

  if (linkError) {
    return (
      <AuthCard title="Link not valid" subtitle={linkError}>
        <div className="auth-links"><Link href="/forgot">Send a new reset link</Link></div>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Choose a new password" subtitle="At least 8 characters.">
      <form onSubmit={submit} className="auth-form">
        <label className="field"><span>New password</span>
          <input className="login-input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required autoFocus />
        </label>
        <label className="field"><span>Confirm new password</span>
          <input className="login-input" type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
        </label>
        {error ? <p className="login-error">{error}</p> : null}
        <button className="btn" type="submit" disabled={busy || !token} style={{ width: '100%', marginTop: 6 }}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
    </AuthCard>
  )
}
