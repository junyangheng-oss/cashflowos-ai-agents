// 👉 /inventory/scan — barcode stock in / stock out (phone camera or handheld scanner).
import Link from 'next/link'
import { requireTab } from '@/lib/auth'
import { BRANCHES } from '@/lib/access'
import { getInv, onHand } from '@/lib/inventory'
import ScanStation, { type ScanItem } from './ScanStation'

export const dynamic = 'force-dynamic'

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ b?: string }> }) {
  const { viewer, level } = await requireTab('inventory')
  const sp = await searchParams
  const data = await getInv()
  const branches = viewer.allBranches ? BRANCHES.map(b => b.code as string) : [viewer.branch]
  const branch = sp.b && branches.includes(sp.b) ? sp.b : viewer.allBranches ? 'HQ' : viewer.branch
  const items: ScanItem[] = data.items.filter(i => i.active).map(i => ({
    id: i.id, name: i.name, unit: i.unit, track_expiry: i.track_expiry, barcodes: i.barcodes, sku: i.sku,
    onHand: Object.fromEntries(branches.map(b => [b, onHand(data.batches, i.id, b)])),
  }))
  return (
    <>
      <p style={{ margin: '0 0 6px' }}><Link href="/inventory">← Inventory</Link></p>
      <h1 className="ph">Scan 📷</h1>
      <p className="cap">Point the phone camera at a barcode, or use a handheld scanner. Medicine codes with batch and expiry fill those in automatically.</p>
      {data.sample ? (
        <div style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview</b> — try it: type <code>9555000000017</code> (gloves) or <code>(01)09555000000031(17)270630(10)LD2291</code> (lidocaine with batch + expiry) and press Enter. Nothing is saved until go-live.
        </div>
      ) : null}
      <ScanStation items={items} branches={branches} branch={branch} canEdit={level === 'edit'} />
    </>
  )
}
