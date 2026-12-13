'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import MoreSheet, { type MoreTab } from './MoreSheet'

// 👉 The phone bottom bar (shown ≤768px). Up to four thumb-size primary tabs + a
//    "More" button that opens the slide-up sheet with everything else (and Log
//    out). Only tabs in `allowed` (this person's role) are shown. Keep the tab
//    list in sync with Nav.tsx.
const ALL: MoreTab[] = [
  { href: '/', label: 'Dashboard', ico: '🏠' },
  { href: '/clock', label: 'Clock in', ico: '⏱' },
  { href: '/cash-in', label: 'Collection', ico: '💰' },
  { href: '/cash-out', label: 'Expenditure', ico: '🧾' },
  { href: '/approvals', label: 'Approvals', ico: '🙋' },
  { href: '/leads', label: 'Leads', ico: '🧲' },
  { href: '/customers', label: 'Customers', ico: '🧑‍🤝‍🧑' },
  { href: '/content', label: 'Content', ico: '📣' },
  { href: '/tasks', label: 'Tasks', ico: '✅' },
  { href: '/hr', label: 'HR', ico: '👥' },
  { href: '/inventory', label: 'Inventory', ico: '📦' },
  { href: '/employees', label: 'AI Employees', ico: '🤖' },
  { href: '/vault', label: 'Vault', ico: '🗄️' },
  { href: '/admin', label: 'Admin', ico: '⚙️' },
]

export default function BottomNav({ allowed, userLine }: { allowed: string[]; userLine: string }) {
  const path = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const mine = ALL.filter(t => allowed.includes(t.href))
  const primary = mine.slice(0, 4)
  const more = mine.slice(4)
  const isActive = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(href + '/'))
  const moreActive = more.some(t => isActive(t.href))
  return (
    <>
      <nav className="bottomnav">
        {primary.map(t => (
          <Link
            key={t.href}
            href={t.href}
            className={isActive(t.href) ? 'active' : ''}
            onClick={() => setMoreOpen(false)}
          >
            <span className="ico" aria-hidden="true">{t.ico}</span>
            {t.label}
          </Link>
        ))}
        <button
          type="button"
          className={`bn-more${moreActive ? ' active' : ''}`}
          onClick={() => setMoreOpen(v => !v)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
        >
          <span className="ico" aria-hidden="true">⋯</span>
          More
        </button>
      </nav>
      <MoreSheet tabs={more} open={moreOpen} onClose={() => setMoreOpen(false)} userLine={userLine} />
    </>
  )
}
