'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

// 👉 The desktop sidebar tabs, grouped under micro-cap section labels.
//    Adding a tab? Add ONE line to the right group here, add the SAME tab to
//    BottomNav.tsx (bottom bar or the More sheet, so it shows on phones too),
//    and create app/<name>/page.tsx.
//    See docs/add-a-tab-prompt.md for the copy-paste prompt that does all three.
export const NAV_GROUPS: { label: string; tabs: { href: string; label: string }[] }[] = [
  { label: 'Overview', tabs: [
    { href: '/', label: 'Dashboard' },
  ] },
  { label: 'Money', tabs: [
    { href: '/cash-in', label: 'Collection' },
    { href: '/cash-out', label: 'Expenditure' },
  ] },
  { label: 'Pipeline', tabs: [
    { href: '/leads', label: 'Leads' },
    { href: '/customers', label: 'Customers' },
  ] },
  { label: 'Work', tabs: [
    { href: '/content', label: 'Content' },
    { href: '/tasks', label: 'Tasks' },
  ] },
  { label: 'People', tabs: [
    { href: '/clock', label: 'Clock in' },
    { href: '/hr', label: 'HR' },
  ] },
  { label: 'Clinic', tabs: [
    { href: '/inventory', label: 'Inventory' },
  ] },
  { label: 'Robot', tabs: [
    { href: '/approvals', label: 'Approvals' },
    { href: '/employees', label: 'AI Employees' },
    { href: '/vault', label: 'Vault' },
  ] },
  { label: 'Settings', tabs: [
    { href: '/admin', label: 'Admin' },
  ] },
]

// Flat list kept for anything that wants every tab in one array.
export const TABS = NAV_GROUPS.flatMap(g => g.tabs)

// `pendingCount` is an optional seam: pass it (from a server component that
// already knows the number) to show the clay 🙋 badge on Approvals. We never
// fetch here — a client nav must stay free of its own server round-trips.
// `allowed` = the hrefs this person's role may open (computed on the server);
// tabs not in it are simply not shown, and empty groups disappear.
export default function Nav({ pendingCount, allowed }: { pendingCount?: number; allowed: string[] }) {
  const path = usePathname()
  const isActive = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(href + '/'))
  const groups = NAV_GROUPS
    .map(g => ({ ...g, tabs: g.tabs.filter(t => allowed.includes(t.href)) }))
    .filter(g => g.tabs.length > 0)
  return (
    <nav className="nav">
      {groups.map(group => (
        <div className="nav-group" key={group.label}>
          <p className="nav-label">{group.label}</p>
          {group.tabs.map(t => (
            <Link key={t.href} href={t.href} className={isActive(t.href) ? 'active' : ''}>
              <span>{t.label}</span>
              {t.href === '/approvals' && pendingCount ? (
                <span className="nav-badge" aria-label={`${pendingCount} pending`}>{pendingCount}</span>
              ) : null}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  )
}
