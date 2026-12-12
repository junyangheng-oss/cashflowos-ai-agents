import './globals.css'
import type { Metadata, Viewport } from 'next'
import Nav from './_components/Nav'
import BottomNav from './_components/BottomNav'
import ConnStatus from './_components/ConnStatus'
import { getPendingCount } from '@/lib/records'
import { getViewer } from '@/lib/auth'
import { allowedHrefs, branchName, levelOf } from '@/lib/access'

export const metadata: Metadata = {
  title: 'Smileage Dental',
  description: 'Smileage Dental — smile at all ages.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/logo.png', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Smileage Dental', statusBarStyle: 'default' },
}

// theme-color drives the phone status-bar tint when installed to the home screen.
export const viewport: Viewport = {
  themeColor: '#FAF7F2',
  width: 'device-width',
  initialScale: 1,
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer()

  // Not logged in (login / sign-up / reset screens): no sidebar, no tabs.
  if (!viewer) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    )
  }

  const allowed = allowedHrefs(viewer)
  const pending = levelOf(viewer.perms, 'approvals') !== 'hidden' ? await getPendingCount() : 0
  const where = viewer.allBranches ? 'All branches' : branchName(viewer.branch)

  return (
    <html lang="en">
      <body>
        <div className="app">
          {/* Desktop sidebar — hidden on phones (BottomNav takes over ≤768px). */}
          <aside className="side">
            <div className="brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="logo-img" src="/icons/logo.png" alt="" aria-hidden="true" />
              <span className="brand-text">Smileage Dental<span className="tagline">smile at all ages</span></span>
            </div>
            <Nav pendingCount={pending} allowed={allowed} />
            <div className="me">
              <p className="me-name">{viewer.name}</p>
              <p className="me-role">{viewer.roleLabel} · {where}</p>
              <form action="/api/auth/logout" method="post">
                <button className="me-logout" type="submit">Log out</button>
              </form>
            </div>
          </aside>
          <main className="main"><ConnStatus />{children}</main>
        </div>
        {/* Phone bottom bar — hidden on desktop. */}
        <BottomNav allowed={allowed} userLine={`${viewer.name} · ${viewer.roleLabel}`} />
      </body>
    </html>
  )
}
