'use client'

// The big Clock in / Clock out button. Reads GPS (if the phone allows it), sends
// it to the server, and only if the server says so, asks for a selfie.
import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { clockIn, clockOut, type ClockRes } from './actions'

type Pos = { lat: number | null; lng: number | null; accuracy: number | null }

function getPos(): Promise<Pos> {
  return new Promise(resolve => {
    if (!('geolocation' in navigator)) return resolve({ lat: null, lng: null, accuracy: null })
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => resolve({ lat: null, lng: null, accuracy: null }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    )
  })
}

// Shrink the selfie to ~640px JPEG so it uploads fast on clinic data.
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * scale)
      c.height = Math.round(img.height * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/jpeg', 0.7))
      URL.revokeObjectURL(img.src)
    }
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

export default function ClockButton({ clockedIn }: { clockedIn: boolean }) {
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [needSelfie, setNeedSelfie] = useState(false)
  const [pending, start] = useTransition()
  const pos = useRef<Pos>({ lat: null, lng: null, accuracy: null })
  const file = useRef<HTMLInputElement>(null)

  const act = (photo?: string) =>
    start(async () => {
      setMsg(photo ? 'Sending selfie…' : 'Checking your location…')
      if (!photo) pos.current = await getPos()
      const fn = clockedIn ? clockOut : clockIn
      const r: ClockRes = await fn({ ...pos.current, photo: photo ?? null })
      setMsg(r.message)
      setNeedSelfie(!!r.needSelfie)
      if (r.ok) router.refresh()
    })

  return (
    <div style={{ textAlign: 'center', margin: '18px 0' }}>
      <button
        className={`btn${clockedIn ? ' danger' : ''}`}
        disabled={pending}
        onClick={() => act()}
        style={{ fontSize: 20, padding: '22px 40px', borderRadius: 999, minWidth: 240 }}
      >
        {pending ? '…' : clockedIn ? '⏹ Clock out' : '▶ Clock in'}
      </button>
      {msg ? <p className="cap" style={{ marginTop: 12 }}>{msg}</p> : null}
      {needSelfie ? (
        <div style={{ marginTop: 10 }}>
          <input
            ref={file}
            type="file"
            accept="image/*"
            capture="user"
            style={{ display: 'none' }}
            onChange={async e => {
              const f = e.target.files?.[0]
              if (f) act(await shrink(f))
              e.target.value = ''
            }}
          />
          <button className="btn ghost" disabled={pending} onClick={() => file.current?.click()}>📸 Take selfie and {clockedIn ? 'clock out' : 'clock in'}</button>
        </div>
      ) : null}
      <p className="cap" style={{ marginTop: 14, fontSize: 12 }}>
        Your phone will ask to share your location — tap Allow. It's only checked at the moment you tap the button.
      </p>
    </div>
  )
}
