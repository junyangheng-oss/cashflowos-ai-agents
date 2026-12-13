// 👉 /inventory/labels — print our own barcode labels (item codes, or batch + expiry).
import Link from 'next/link'
import { requireTab } from '@/lib/auth'
import { getInv } from '@/lib/inventory'
import LabelMaker, { type LabelItem } from './LabelMaker'

export const dynamic = 'force-dynamic'

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  await requireTab('inventory')
  const sp = await searchParams
  const data = await getInv()
  const items: LabelItem[] = data.items.filter(i => i.active).map(i => ({ id: i.id, name: i.name, unit: i.unit, category: i.category, track_expiry: i.track_expiry, price: i.price }))
  const preselect = (sp.ids ?? '').split(',').map(Number).filter(n => items.some(i => i.id === n))
  return (
    <>
      <p className="noprint" style={{ margin: '0 0 6px' }}><Link href="/inventory">← Inventory</Link> · <Link href="/inventory/scan">📷 Scan</Link></p>
      <h1 className="ph noprint">Barcode labels 🏷</h1>
      <p className="cap noprint">Every item has its own code (SM + number). Print labels for things that have no barcode — bulk stock you repack, your own kits — and the Scan page recognises them straight away.</p>
      {data.sample ? (
        <div className="noprint" style={{ background: 'rgba(182,128,42,.14)', border: '1px solid rgba(182,128,42,.4)', borderRadius: 13, padding: '10px 14px', margin: '10px 0', fontSize: 14 }}>
          🧪 <b>Preview</b> with SAMPLE items. The codes become your real ones after go-live.
        </div>
      ) : null}
      <LabelMaker items={items} preselect={preselect} />
    </>
  )
}
