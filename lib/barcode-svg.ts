// Draw our own barcodes as SVG (browser + server safe, no extra packages).
//  • code128Svg: ordinary 1D barcode — every scanner (handheld laser or phone) reads it.
//  • dataMatrixSvg: small square 2D code — holds item + batch + expiry; read by phone
//    cameras and 2D handheld scanners.
import { BarcodeFormat, DataMatrixWriter, EncodeHintType } from '@zxing/library'

// Code 128 bar/space widths for values 0..106 (106 = stop).
const P = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ')

/** Module widths (bar, space, bar, …) for `text` in Code 128 set B (printable ASCII). */
export function code128Widths(text: string): number[] {
  const vals = [104] // Start B
  for (const ch of text) {
    const c = ch.charCodeAt(0)
    if (c < 32 || c > 126) throw new Error('Code 128: only plain letters, numbers and symbols')
    vals.push(c - 32)
  }
  const check = vals.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103
  vals.push(check, 106)
  return vals.flatMap(v => P[v].split('').map(Number))
}

export function code128Svg(text: string, opts: { height?: number; module?: number; quiet?: number } = {}): string {
  const m = opts.module ?? 2, h = opts.height ?? 60, q = (opts.quiet ?? 10) * m
  const widths = code128Widths(text)
  const total = widths.reduce((a, b) => a + b, 0) * m + q * 2
  let x = q, rects = ''
  widths.forEach((w, i) => {
    if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${w * m}" height="${h}"/>`
    x += w * m
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${total}" height="${h}" fill="#fff"/><g fill="#000">${rects}</g></svg>`
}

/** Square DataMatrix as an SVG (1 unit per module, scaled by CSS). */
export function dataMatrixSvg(text: string): string {
  const hints = new Map()
  hints.set(EncodeHintType.DATA_MATRIX_SHAPE, 1) // FORCE_SQUARE
  const bm = new DataMatrixWriter().encode(text, BarcodeFormat.DATA_MATRIX, 0, 0, hints)
  const w = bm.getWidth(), h = bm.getHeight(), q = 2
  let rects = ''
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bm.get(x, y)) rects += `<rect x="${x + q}" y="${y + q}" width="1" height="1"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w + q * 2} ${h + q * 2}" shape-rendering="crispEdges"><rect width="${w + q * 2}" height="${h + q * 2}" fill="#fff"/><g fill="#000">${rects}</g></svg>`
}
