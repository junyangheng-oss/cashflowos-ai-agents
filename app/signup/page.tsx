'use client'
import { useState } from 'react'
import Link from 'next/link'
import AuthCard from '@/app/_components/AuthCard'
import { SIGNUP_BRANCHES } from '@/lib/access'

// New staff request an account. It stays locked until an admin checks the
// details, gives a role and switches it Active in the Admin tab.
export default function Signup() {
  const [f, setF] = useState({ name: '', email: '', password: '', confirm: '', branch: '', staff_code: '', position: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF(v => ({ ...v, [k]: e.target.value }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (f.password !== f.confirm) return setError('The two passwords do not match.')
    setBusy(true)
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(f),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) setDone(true)
      else setError(body.message || 'Could not send your request. Try again.')
    } catch {
      setError('Something went wrong reaching the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <AuthCard title="Request sent ✅" subtitle="Your admin will check your details and switch your account on.">
        <p className="decided">You&apos;ll be able to log in with <b>{f.email}</b> once it&apos;s approved.</p>
        <div className="auth-links"><Link href="/login">Back to log in</Link></div>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Request an account" subtitle="Fill in your details. An admin approves new accounts before you can log in." wide>
      <form onSubmit={submit} className="auth-form">
        <label className="field"><span>Full name</span>
          <input className="login-input" value={f.name} onChange={set('name')} autoComplete="name" required autoFocus />
        </label>
        <label className="field"><span>Work email</span>
          <input className="login-input" type="email" value={f.email} onChange={set('email')} autoComplete="email" required />
        </label>
        <div className="field-row">
          <label className="field"><span>Password (8+ characters)</span>
            <input className="login-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" minLength={8} required />
          </label>
          <label className="field"><span>Confirm password</span>
            <input className="login-input" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" minLength={8} required />
          </label>
        </div>
        <label className="field"><span>Branch</span>
          <select className="login-input" value={f.branch} onChange={set('branch')} required>
            <option value="">Choose your branch…</option>
            {SIGNUP_BRANCHES.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
          </select>
        </label>
        <div className="field-row">
          <label className="field"><span>Staff code (e.g. CHERAS01)</span>
            <input className="login-input" value={f.staff_code} onChange={set('staff_code')} />
          </label>
          <label className="field"><span>Position (e.g. NURSE)</span>
            <input className="login-input" value={f.position} onChange={set('position')} />
          </label>
        </div>
        {error ? <p className="login-error">{error}</p> : null}
        <button className="btn" type="submit" disabled={busy} style={{ width: '100%', marginTop: 6 }}>
          {busy ? 'Sending…' : 'Send request'}
        </button>
      </form>
      <div className="auth-links"><Link href="/login">Already have an account? Log in</Link></div>
    </AuthCard>
  )
}
