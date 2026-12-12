'use client'
import { useState } from 'react'
import Link from 'next/link'
import AuthCard from '@/app/_components/AuthCard'

// Staff login: work email + password. This page is EXCLUDED from the gate in
// proxy.ts (you can't log in through a locked login page).
export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) {
        window.location.href = '/'
        return
      }
      setError(body.message || 'Could not log in. Try again.')
    } catch {
      setError('Something went wrong reaching the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard title="Log in" subtitle="Use your work email and password.">
      <form onSubmit={submit} className="auth-form">
        <label className="field">
          <span>Work email</span>
          <input className="login-input" type="email" autoComplete="email" value={email}
            onChange={e => setEmail(e.target.value)} autoFocus required />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="login-input" type="password" autoComplete="current-password" value={password}
            onChange={e => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="login-error">{error}</p> : null}
        <button className="btn" type="submit" disabled={busy || !email || !password} style={{ width: '100%', marginTop: 6 }}>
          {busy ? 'Checking…' : 'Log in'}
        </button>
      </form>
      <div className="auth-links">
        <Link href="/forgot">Forgot password?</Link>
        <Link href="/signup">New staff? Request an account</Link>
      </div>
    </AuthCard>
  )
}
