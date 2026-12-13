'use client'

// 📷 Scan station: stock in / stock out by barcode.
//  • Phone camera: the browser's own BarcodeDetector where it exists (Android
//    Chrome), otherwise ZXing (iPhone Safari etc.). Reads EAN/UPC, Code 128 and the
//    small square GS1 DataMatrix on medicines (which also carries batch + expiry).
//  • Handheld USB / Bluetooth scanner: it "types" the code + Enter into the box.
// Scans build a list; nothing is saved until "Save". Every save is re-checked on
// the server (app/inventory/actions.ts).
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BRANCHES } from '@/lib/access'
import { findItem, parseScan, codeToSave, type Scan } from '@/lib/gs1'
import { linkBarcode, scanCommit } from '../actions'

export type ScanItem = { id: number; name: string; unit: string; track_expiry: boolean; barcodes: string[]; sku: string | null; onHand: Record<string, number> }
type Line = { key: string; item_id: number; qty: number; batch_no: string; expiry: string }
type Mode = 'in' | 'use' | 'sell'

const MODES: { key: Mode; label: string; hint: string }[] = [
  { key: 'use', label: '➖ Stock out · used', hint: 'Taken out for treatments' },
  { key: 'sell', label: '🪥 Stock out · sold', hint: 'Sold to a patient' },
  { key: 'in', label: '➕ Stock in', hint: 'Delivery arrived' },
]

function beep(ok: boolean) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = ok ? 1200 : 300
    g.gain.value = 0.08
    o.connect(g); g.connect(ctx.destination)
    o.start(); o.stop(ctx.currentTime + (ok ? 0.09 : 0.25))
    o.onended = () => ctx.close()
  } catch { /* no sound available */ }
  try { navigator.vibrate?.(ok ? 60 : [80, 60, 80]) } catch { /* no vibration */ }
}

export default function ScanStation({ items: initial, branches, branch: startBranch, canEdit }: { items: ScanItem[]; branches: string[]; branch: string; canEdit: boolean }) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [mode, setMode] = useState<Mode>('use')
  const [branch, setBranch] = useState(startBranch)
  const [lines, setLines] = useState<Line[]>([])
  const [code, setCode] = useState('')
  const [unknown, setUnknown] = useState<Scan | null>(null)
  const [linkTo, setLinkTo] = useState('')
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()
  const [camOn, setCamOn] = useState(false)
  const [camErr, setCamErr] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })

  const byId = new Map(items.map(i => [i.id, i]))

  const addLine = useCallback((item: ScanItem, s: Scan) => {
    setLines(prev => {
      const batch = s.batch ?? ''
      const expiry = s.expiry ?? ''
      const key = `${item.id}|${batch}|${expiry}`
      const hit = prev.find(l => l.key === key)
      if (hit) return prev.map(l => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
      return [{ key, item_id: item.id, qty: 1, batch_no: batch, expiry }, ...prev]
    })
  }, [])

  const handle = useCallback((rawCode: string, fromCamera = false) => {
    const s = parseScan(rawCode)
    if (!s.raw) return
    const now = Date.now()
    if (fromCamera && s.raw === lastRef.current.code && now - lastRef.current.at < 1500) return // same code still in front of the camera
    lastRef.current = { code: s.raw, at: now }
    const item = findItem(items, s)
    if (item) {
      addLine(item, s)
      setUnknown(null)
      setFlash({ ok: true, text: `✓ ${item.name}${s.batch ? ` · batch ${s.batch}` : ''}${s.expiry ? ` · exp ${s.expiry}` : ''}` })
      beep(true)
    } else {
      setUnknown(s)
      setLinkTo('')
      setFlash({ ok: false, text: `Unknown barcode ${codeToSave(s)}` })
      beep(false)
    }
  }, [items, addLine])

  // ---- camera ----
  const stopCam = useCallback(() => {
    stopRef.current?.()
    stopRef.current = null
    setCamOn(false)
  }, [])

  const startCam = useCallback(async () => {
    setCamErr('')
    const video = videoRef.current
    if (!video) return
    if (!navigator.mediaDevices?.getUserMedia) { setCamErr('This browser cannot use the camera. Use a handheld scanner or type the code.'); return }
    setCamOn(true)
    try {
      type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
      const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector
      const want = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'data_matrix', 'qr_code', 'itf']
      const supported = BD?.getSupportedFormats ? await BD.getSupportedFormats() : []
      if (BD && supported.includes('data_matrix') && supported.includes('ean_13')) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        video.srcObject = stream
        await video.play()
        const det = new BD({ formats: want.filter(f => supported.includes(f)) })
        let alive = true
        const tick = async () => {
          if (!alive) return
          try {
            const found = await det.detect(video)
            if (found[0]?.rawValue) handle(found[0].rawValue, true)
          } catch { /* frame not ready */ }
          setTimeout(tick, 180)
        }
        tick()
        stopRef.current = () => { alive = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null }
      } else {
        const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
        const hints = new Map()
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39, BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE, BarcodeFormat.ITF,
        ])
        hints.set(DecodeHintType.TRY_HARDER, true)
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 })
        const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video, res => {
          if (res) handle(res.getText(), true)
        })
        stopRef.current = () => controls.stop()
      }
    } catch (e) {
      stopCam()
      const name = (e as Error).name
      setCamErr(name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this site in your browser settings, then try again.' : `Could not start the camera (${(e as Error).message || name}).`)
    }
  }, [handle, stopCam])

  useEffect(() => () => stopRef.current?.(), [])

  // ---- link an unknown barcode to an item ----
  const link = () => {
    if (!unknown || !linkTo) return
    const item = byId.get(Number(linkTo))
    if (!item) return
    const c = codeToSave(unknown)
    start(async () => {
      const r = await linkBarcode(item.id, c)
      // In the preview (nothing saves) still remember it for this visit, so scanning can be tried.
      if (r.ok || r.message.includes('preview')) {
        setItems(prev => prev.map(i => (i.id === item.id ? { ...i, barcodes: [...i.barcodes, c] } : i)))
        addLine(item, unknown)
        setUnknown(null)
        setFlash({ ok: true, text: `✓ ${item.name} — barcode remembered${r.ok ? '' : ' for this visit (preview)'}` })
      } else setMsg(r.message)
    })
  }

  const save = () => {
    start(async () => {
      const r = await scanCommit({ mode, branch, note, lines: lines.map(l => ({ item_id: l.item_id, qty: l.qty, batch_no: l.batch_no, expiry: l.expiry })) })
      setMsg(r.message)
      if (r.ok) { setLines([]); setNote(''); router.refresh() }
      else if (r.saved) setLines(prev => prev.slice(r.saved))
    })
  }

  const setLine = (key: string, patch: Partial<Line>) => setLines(prev => prev.map(l => (l.key === key ? { ...l, ...patch } : l)))
  const total = lines.reduce((s, l) => s + l.qty, 0)
  const box: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 13, padding: 14, margin: '12px 0' }

  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {MODES.filter(m => m.key !== 'in' || canEdit).map(m => (
          <button key={m.key} className={`btn ${mode === m.key ? '' : 'ghost'} mini-btn`} style={{ fontSize: 14, padding: '8px 12px' }}
            onClick={() => { setMode(m.key); setMsg('') }} title={m.hint}>{m.label}</button>
        ))}
        <select className="mini" style={{ fontSize: 14, padding: '7px 8px' }} value={branch} onChange={e => setBranch(e.target.value)}>
          {BRANCHES.filter(b => branches.includes(b.code)).map(b => <option key={b.code} value={b.code}>{b.code === 'HQ' ? 'HQ store' : b.name}</option>)}
        </select>
      </div>

      <div style={box}>
        <div style={{ position: 'relative', background: '#111', borderRadius: 10, overflow: 'hidden', display: camOn ? 'block' : 'none', maxWidth: 520 }}>
          <video ref={videoRef} playsInline muted style={{ width: '100%', display: 'block' }} />
          <div style={{ position: 'absolute', inset: '30% 12%', border: '2px solid rgba(255,255,255,.8)', borderRadius: 10, pointerEvents: 'none' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: camOn ? 10 : 0 }}>
          {camOn
            ? <button className="btn ghost" onClick={stopCam}>■ Stop camera</button>
            : <button className="btn" onClick={startCam}>📷 Scan with camera</button>}
          <form onSubmit={e => { e.preventDefault(); handle(code); setCode('') }} style={{ display: 'flex', gap: 6, flex: 1, minWidth: 240 }}>
            <input ref={inputRef} className="mini" style={{ flex: 1, fontSize: 15, padding: '8px 10px' }} value={code} onChange={e => setCode(e.target.value)}
              placeholder="…or handheld scanner / type the code + Enter" autoFocus autoComplete="off" />
            <button className="btn ghost mini-btn" type="submit">Add</button>
          </form>
        </div>
        {camErr ? <p className="rowedit-msg" style={{ color: 'var(--rust)', marginTop: 8 }}>{camErr}</p> : null}
        {flash ? <p style={{ marginTop: 10, fontWeight: 600, color: flash.ok ? '#2E5A40' : 'var(--rust)' }}>{flash.text}</p> : null}

        {unknown ? (
          <div style={{ marginTop: 8, padding: 10, borderRadius: 10, background: 'rgba(182,128,42,.12)' }}>
            {canEdit ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>Which item is this?</span>
                <select className="mini" value={linkTo} onChange={e => setLinkTo(e.target.value)}>
                  <option value="">— pick the item —</option>
                  {items.map(i => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                </select>
                <button className="btn mini-btn" disabled={!linkTo || pending} onClick={link}>Remember barcode</button>
                <a href="/inventory?s=items" className="rowedit-msg">or add a new item</a>
              </div>
            ) : <span style={{ fontSize: 13 }}>This barcode isn't linked to an item yet — ask a manager to link it (Inventory → scan it once).</span>}
          </div>
        ) : null}
      </div>

      {lines.length ? (
        <div style={box}>
          <b>{mode === 'in' ? '➕ Receiving into' : '➖ Taking out of'} {branch === 'HQ' ? 'HQ store' : BRANCHES.find(b => b.code === branch)?.name} · {lines.length} item{lines.length === 1 ? '' : 's'} · {total} unit{total === 1 ? '' : 's'}</b>
          <table className="tbl" style={{ marginTop: 8 }}>
            <thead><tr><th>Item</th><th>Qty</th>{mode === 'in' ? <><th>Batch</th><th>Expiry</th></> : <th>On hand</th>}<th></th></tr></thead>
            <tbody>
              {lines.map(l => {
                const it = byId.get(l.item_id)
                const have = it?.onHand[branch] ?? 0
                return (
                  <tr key={l.key}>
                    <td data-label="Item">{it?.name}</td>
                    <td data-label="Qty">
                      <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                        <button className="btn ghost mini-btn" onClick={() => setLine(l.key, { qty: Math.max(1, l.qty - 1) })}>−</button>
                        <input className="mini" inputMode="decimal" style={{ width: 54, textAlign: 'center' }} value={l.qty}
                          onChange={e => setLine(l.key, { qty: Number(e.target.value) || 0 })} />
                        <button className="btn ghost mini-btn" onClick={() => setLine(l.key, { qty: l.qty + 1 })}>＋</button>
                        <span className="rowedit-msg">{it?.unit}</span>
                      </span>
                    </td>
                    {mode === 'in' ? (
                      <>
                        <td data-label="Batch"><input className="mini" style={{ width: 90 }} value={l.batch_no} onChange={e => setLine(l.key, { batch_no: e.target.value })} /></td>
                        <td data-label="Expiry"><input className="mini" type="date" value={l.expiry} onChange={e => setLine(l.key, { expiry: e.target.value })}
                          style={it?.track_expiry && !l.expiry ? { borderColor: 'var(--rust)' } : undefined} /></td>
                      </>
                    ) : (
                      <td data-label="On hand" style={have < l.qty ? { color: 'var(--rust)', fontWeight: 600 } : undefined}>{have}{have < l.qty ? ' — not enough' : ''}</td>
                    )}
                    <td><button className="btn ghost mini-btn" onClick={() => setLines(prev => prev.filter(x => x.key !== l.key))}>✕</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
            <input className="mini" style={{ flex: 1, minWidth: 200, fontSize: 14, padding: '7px 9px' }} value={note} onChange={e => setNote(e.target.value)}
              placeholder={mode === 'in' ? 'Note, e.g. supplier invoice no.' : 'Note, e.g. Dr Ong — 3 extractions'} />
            <button className="btn ghost" onClick={() => setLines([])}>Clear</button>
            <button className="btn" disabled={pending} onClick={save}>{pending ? 'Saving…' : `Save ${lines.length} line${lines.length === 1 ? '' : 's'}`}</button>
          </div>
        </div>
      ) : <p className="rowedit-msg" style={{ margin: '6px 2px' }}>Scan items — each scan adds 1. Scanning the same item again adds another.</p>}
      {msg ? <p className="rowedit-msg" style={{ fontSize: 14, marginTop: 6 }}>{msg}</p> : null}
    </>
  )
}
