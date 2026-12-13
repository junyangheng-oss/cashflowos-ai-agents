'use client'

// 🏷 Print our own barcode labels.
//  • Item label: Code 128 of the item's own code (SM00006) — any scanner reads it.
//  • Batch label: a square DataMatrix holding item + batch + expiry, so scanning it on
//    stock-in fills batch and expiry (phone camera or a 2D handheld scanner).
// Sizes: 50 × 25 mm thermal label roll, or an A4 sheet of 24 (3 × 8, 70 × 37 mm).
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { code128Svg, dataMatrixSvg, ean13Svg } from '@/lib/barcode-svg'
import { internalCode, isEan13 } from '@/lib/gs1'
import { generateBarcodes } from '../actions'

// The code an item label carries: its EAN-13 (ours or the maker's) if it has one,
// otherwise its own item code (SM00006) as Code 128. Both scan straight in.
// A real EAN-13 first, else the item's own code (e.g. Xilnex RCT0002), else our SM code.
const labelCode = (it: LabelItem) => it.barcodes.find(isEan13) ?? it.barcodes.find(c => /^[\x20-\x7e]{1,40}$/.test(c)) ?? internalCode(it.id)

export type LabelItem = { id: number; name: string; unit: string; category: string; track_expiry: boolean; price: number | null; barcodes: string[] }
type Pick = { copies: number; batch: string; expiry: string }
type Kind = 'item' | 'batch'
type Size = 'roll' | 'a4'

const yymmdd = (iso: string) => (iso ? iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10) : '')
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

export default function LabelMaker({ items, preselect, canEdit }: { items: LabelItem[]; preselect: number[]; canEdit: boolean }) {
  const router = useRouter()
  const [genMsg, setGenMsg] = useState('')
  const [genBusy, setGenBusy] = useState(false)
  const missing = items.filter(i => !i.barcodes.length).length
  const generate = async () => {
    setGenBusy(true); setGenMsg('')
    const r = await generateBarcodes()
    setGenMsg(r.message); setGenBusy(false)
    if (r.ok) router.refresh()
  }
  const [picks, setPicks] = useState<Record<number, Pick>>(
    Object.fromEntries(preselect.map(id => [id, { copies: 1, batch: '', expiry: '' }])),
  )
  const [kind, setKind] = useState<Kind>('item')
  const [size, setSize] = useState<Size>('roll')
  const [showPrice, setShowPrice] = useState(false)
  const [q, setQ] = useState('')

  const toggle = (id: number) => setPicks(p => {
    const n = { ...p }
    if (n[id]) delete n[id]; else n[id] = { copies: 1, batch: '', expiry: '' }
    return n
  })
  const set = (id: number, patch: Partial<Pick>) => setPicks(p => ({ ...p, [id]: { ...p[id], ...patch } }))

  const labels = useMemo(() => {
    const out: { key: string; item: LabelItem; img: string; code: string; batch: string; expiry: string; square: boolean }[] = []
    for (const it of items) {
      const p = picks[it.id]
      if (!p) continue
      const code = internalCode(it.id)
      let img: string, square = false
      if (kind === 'batch' && (p.batch || p.expiry)) {
        const payload = `(91)${code}${p.expiry ? `(17)${yymmdd(p.expiry)}` : ''}${p.batch ? `(10)${p.batch.trim()}` : ''}`
        img = svgUrl(dataMatrixSvg(payload)); square = true
      } else {
        const c = labelCode(it)
        img = svgUrl(isEan13(c) ? ean13Svg(c, { height: 50 }) : code128Svg(c, { height: 50 }))
        out.push(...Array.from({ length: Math.max(1, Math.min(200, p.copies || 1)) }, (_, i) => ({ key: `${it.id}-${i}`, item: it, img, code: c, batch: '', expiry: '', square: false })))
        continue
      }
      for (let i = 0; i < Math.max(1, Math.min(200, p.copies || 1)); i++) out.push({ key: `${it.id}-${i}`, item: it, img, code, batch: p.batch, expiry: p.expiry, square })
    }
    return out
  }, [items, picks, kind])

  const shown = items.filter(i => !q || i.name.toLowerCase().includes(q.toLowerCase()) || labelCode(i).toLowerCase().includes(q.toLowerCase()))
  const count = Object.keys(picks).length

  const pageCss = size === 'roll'
    ? '@page { size: 50mm 25mm; margin: 0; } .lbl { width: 50mm; height: 25mm; page-break-after: always; break-after: page; }'
    : '@page { size: A4; margin: 10mm 0 0 0; } .lblgrid { display: grid !important; grid-template-columns: repeat(3, 70mm); grid-auto-rows: 37mm; } .lbl { width: 70mm; height: 37mm; }'

  return (
    <>
      <style>{`
        .lbl { box-sizing: border-box; padding: 1.5mm 2.5mm; display: flex; flex-direction: column; justify-content: center; overflow: hidden; background: #fff; color: #000; font-family: Arial, sans-serif; }
        .lbl .nm { font-size: 8pt; font-weight: 700; line-height: 1.1; max-height: 2.2em; overflow: hidden; }
        .lbl .row { display: flex; gap: 2mm; align-items: center; margin-top: 0.8mm; }
        .lbl .bars { height: 11mm; width: 100%; }
        .lbl .sq { height: 15mm; width: 15mm; flex-shrink: 0; }
        .lbl .meta { font-size: 7pt; line-height: 1.25; }
        .lbl .code { font-size: 7pt; letter-spacing: 1px; text-align: center; margin-top: 0.3mm; }
        .preview .lbl { border: 1px dashed #bbb; border-radius: 4px; }
        .preview { display: flex; flex-wrap: wrap; gap: 8px; }
        @media print {
          ${pageCss}
          body * { visibility: hidden; }
          .printarea, .printarea * { visibility: visible; }
          .printarea { position: absolute; left: 0; top: 0; }
          .preview { display: block; gap: 0; }
          .preview .lbl { border: none; border-radius: 0; }
        }
      `}</style>

      <div className="noprint">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0 12px' }}>
          <button className={`btn ${kind === 'item' ? '' : 'ghost'} mini-btn`} style={{ fontSize: 14, padding: '7px 12px' }} onClick={() => setKind('item')}>▮▯▮ Item label</button>
          <button className={`btn ${kind === 'batch' ? '' : 'ghost'} mini-btn`} style={{ fontSize: 14, padding: '7px 12px' }} onClick={() => setKind('batch')}>▦ Batch label (with expiry)</button>
          <select className="mini" style={{ fontSize: 14, padding: '6px 8px' }} value={size} onChange={e => setSize(e.target.value as Size)}>
            <option value="roll">Label printer · 50 × 25 mm roll</option>
            <option value="a4">A4 sticker sheet · 24 per page (70 × 37 mm)</option>
          </select>
          <label style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={showPrice} onChange={e => setShowPrice(e.target.checked)} /> Show selling price
          </label>
        </div>
        <p className="rowedit-msg" style={{ marginBottom: 8 }}>
          {kind === 'item'
            ? 'One label per item type — stick it on the shelf, the box or each unit. Every scanner reads it.'
            : 'Holds the batch and expiry too, so scanning it on stock-in fills them in. Read by phone cameras and 2D handheld scanners (not older 1D laser scanners).'}
        </p>

        {canEdit && missing > 0 ? (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 10px' }}>
            <button className="btn ghost mini-btn" style={{ fontSize: 14, padding: '7px 12px' }} disabled={genBusy} onClick={generate}>⚡ Generate barcodes for {missing} item{missing === 1 ? '' : 's'} without one</button>
            <span className="rowedit-msg">Makes a supermarket-style barcode (EAN-13, starting 20) for each. Items that already have a barcode keep it.</span>
          </div>
        ) : null}
        {genMsg ? <p className="rowedit-msg" style={{ margin: '0 0 8px' }}>{genMsg}</p> : null}
        <input className="mini" style={{ fontSize: 14, padding: '7px 9px', width: 280, marginBottom: 8 }} placeholder="Search items…" value={q} onChange={e => setQ(e.target.value)} />
        <table className="tbl">
          <thead><tr><th></th><th>Item</th><th>Code</th><th>Copies</th>{kind === 'batch' ? <><th>Batch no.</th><th>Expiry</th></> : null}</tr></thead>
          <tbody>
            {shown.map(it => {
              const p = picks[it.id]
              return (
                <tr key={it.id} style={p ? { background: 'rgba(75,122,90,.07)' } : undefined}>
                  <td><input type="checkbox" checked={!!p} onChange={() => toggle(it.id)} style={{ width: 17, height: 17 }} /></td>
                  <td data-label="Item" onClick={() => toggle(it.id)} style={{ cursor: 'pointer' }}>{it.name} <span className="rowedit-msg">{it.unit}</span></td>
                  <td data-label="Code"><code>{kind === 'item' ? labelCode(it) : internalCode(it.id)}</code></td>
                  <td data-label="Copies">{p ? <input className="mini" inputMode="numeric" style={{ width: 56 }} value={p.copies} onChange={e => set(it.id, { copies: Number(e.target.value.replace(/\D/g, '')) || 0 })} /> : '—'}</td>
                  {kind === 'batch' ? (
                    <>
                      <td data-label="Batch">{p ? <input className="mini" style={{ width: 90 }} value={p.batch} onChange={e => set(it.id, { batch: e.target.value })} /> : '—'}</td>
                      <td data-label="Expiry">{p ? <input className="mini" type="date" value={p.expiry} onChange={e => set(it.id, { expiry: e.target.value })} /> : '—'}</td>
                    </>
                  ) : null}
                </tr>
              )
            })}
          </tbody>
        </table>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '14px 0' }}>
          <button className="btn" disabled={!labels.length} onClick={() => window.print()}>🖨 Print {labels.length} label{labels.length === 1 ? '' : 's'}</button>
          <span className="rowedit-msg">{count} item{count === 1 ? '' : 's'} picked. In the print window choose your label printer, set margins to "None" and scale 100%.</span>
        </div>
        {labels.length ? <h2 style={{ fontSize: 16, margin: '8px 0' }}>Preview</h2> : null}
      </div>

      <div className="printarea">
        <div className={`preview ${size === 'a4' ? 'lblgrid' : ''}`}>
          {labels.map(l => (
            <div key={l.key} className="lbl">
              <div className="nm">{l.item.name}</div>
              {l.square ? (
                <div className="row">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="sq" src={l.img} alt={l.code} />
                  <div className="meta">
                    <div><b>{l.code}</b></div>
                    {l.batch ? <div>Batch {l.batch}</div> : null}
                    {l.expiry ? <div>EXP {l.expiry}</div> : null}
                    {showPrice && l.item.price != null ? <div>RM {l.item.price.toFixed(2)}</div> : null}
                  </div>
                </div>
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="bars" src={l.img} alt={l.code} />
                  <div className="code">{l.code}{showPrice && l.item.price != null ? ` · RM ${l.item.price.toFixed(2)}` : ''}</div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
