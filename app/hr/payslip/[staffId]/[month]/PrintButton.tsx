'use client'
export default function PrintButton() {
  return <button className="btn ghost mini-btn" onClick={() => window.print()}>🖨 Print / save PDF</button>
}
