import { getViewer } from '@/lib/auth'
import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

// Shown to someone whose role currently opens no tabs at all.
export default async function NoAccess() {
  const viewer = await getViewer()
  if (!viewer) redirect('/login')
  return (
    <>
      <h1 className="ph">No tabs yet</h1>
      <p className="cap">Hi {viewer.name} — your role ({viewer.roleLabel}) doesn&apos;t open any tabs yet. Ask your admin to update it.</p>
    </>
  )
}
