// Reads the text in an image on this device with Tesseract.js. The image is never uploaded:
// the browser only downloads the engine and its English model, from Rally's own site
// (public/ocr, copied there by scripts/copy-ocr-assets.mjs), and caches the model.

import { rowsFromLines } from '@/domain/screenshot'

/** 0 to 1 while the engine loads and reads */
export type OcrProgress = (share: number) => void

/** Line height, in pixels, that the engine reads most reliably (tested on mock screenshots). */
const GOOD_LINE_PX = 60

type Version = 'grey' | 'bw' | 'plain'

/**
 * The screenshot as dark text on light (dark-mode apps are flipped), scaled by `scale`. The
 * engine misses different things in each version, so all are read:
 * - 'grey' keeps everything; thin and coloured type read best here.
 * - 'bw' cuts to pure black and white, which brings out values printed on coloured badges.
 * - 'plain' also drops coloured pixels to background, removing sparklines and red/green
 *   changes that otherwise get read as letters or hide the text beside them.
 */
function render(bitmap: ImageBitmap, scale: number, version: Version): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = pixels.data
  const n = d.length / 4
  const grey = new Uint8ClampedArray(n)
  const coloured = new Uint8Array(n)
  let sum = 0
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2]
    grey[p] = 0.299 * r + 0.587 * g + 0.114 * b
    sum += grey[p]
    const max = Math.max(r, g, b)
    if (max > 70 && (max - Math.min(r, g, b)) / max > 0.38) coloured[p] = 1
  }
  const dark = sum / n < 128
  if (dark) for (let p = 0; p < n; p++) grey[p] = 255 - grey[p]

  if (version === 'grey') {
    for (let p = 0, i = 0; p < n; p++, i += 4) d[i] = d[i + 1] = d[i + 2] = grey[p]
  } else {
    const drop = version === 'plain'
    const histogram = new Array<number>(256).fill(0)
    let counted = 0
    for (let p = 0; p < n; p++) if (!(drop && coloured[p])) (histogram[grey[p]]++, counted++)
    const cut = otsu(histogram, counted)
    for (let p = 0, i = 0; p < n; p++, i += 4) d[i] = d[i + 1] = d[i + 2] = (drop && coloured[p]) || grey[p] > cut ? 255 : 0
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}

/** The grey level that best splits text from background (Otsu's method). */
function otsu(histogram: number[], total: number): number {
  let sumAll = 0
  for (let i = 0; i < 256; i++) sumAll += i * histogram[i]
  let sumBack = 0
  let weightBack = 0
  let best = 0
  let cut = 128
  for (let t = 0; t < 256; t++) {
    weightBack += histogram[t]
    if (!weightBack) continue
    const weightFore = total - weightBack
    if (!weightFore) break
    sumBack += t * histogram[t]
    const between = weightBack * weightFore * (sumBack / weightBack - (sumAll - sumBack) / weightFore) ** 2
    if (between > best) {
      best = between
      cut = t
    }
  }
  return cut
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
}

/** Largest image read, in pixels: beyond this, reads get slow without getting better. */
const MAX_PIXELS = 8e6

let reportProgress: OcrProgress | undefined
let recognizing: ((share: number) => void) | undefined
let warming: Promise<import('tesseract.js').Worker> | null = null

/**
 * Starts loading the engine and its model (about 9 MB the first time, cached after). Called
 * when the person opens the file picker, so the download overlaps with choosing a file.
 */
export function warmUp(): Promise<import('tesseract.js').Worker> {
  warming ??= import('tesseract.js').then(async ({ createWorker, PSM }) => {
    const worker = await createWorker('eng', 1, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr',
      langPath: '/ocr',
      gzip: false,
      workerBlobURL: false,
      logger: (m) => {
        if (m.status === 'recognizing text') recognizing?.(m.progress)
        else if (m.status.startsWith('loading')) reportProgress?.(0.03 + 0.22 * m.progress)
      },
    }, { load_system_dawg: '0', load_freq_dawg: '0' })
    // Automatic layout: Tesseract.js defaults to reading one block of text, which drops whole
    // columns of a holdings list.
    // debug_file keeps the engine's notes ("Estimating resolution as ...") out of the console.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, debug_file: '/dev/null' })
    return worker
  })
  warming.catch(() => (warming = null))
  return warming
}

/**
 * The text in the image as visual rows (see rowsFromLines), once per read. The first read also
 * measures the text: when it is small (a desktop screenshot, or one shrunk by a chat app), the
 * image is enlarged for the other two.
 */
export async function readText(image: Blob, onProgress?: OcrProgress): Promise<string[]> {
  reportProgress = onProgress
  onProgress?.(0.03)
  const passes = 3
  let pass = 0
  recognizing = (share) => onProgress?.(0.25 + (0.75 * (pass + share)) / passes)
  const bitmap = await createImageBitmap(image)
  const worker = await warmUp()
  try {
    const read = async (canvas: HTMLCanvasElement) => {
      const { data } = await worker.recognize(canvas, {}, { text: false, blocks: true })
      pass++
      return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({ text: l.text, bbox: l.bbox }))
    }

    const fit = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)))
    const first = await read(render(bitmap, fit, 'grey'))
    const lineHeight = median(first.filter((l) => l.text.trim().length > 1).map((l) => l.bbox.y1 - l.bbox.y0))
    const enlarge = lineHeight > 0 && lineHeight < GOOD_LINE_PX * 0.7 ? GOOD_LINE_PX / lineHeight : 1
    const scale = Math.max(fit, Math.min(fit * enlarge, 3, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height))))
    // Three reads in all: when the text was small, the enlarged image in grey and plain;
    // otherwise black and white and plain at the first read's size.
    const next: Version[] = scale > fit ? ['grey', 'plain'] : ['bw', 'plain']
    const texts = [rowsFromLines(first)]
    for (const version of next) texts.push(rowsFromLines(await read(render(bitmap, scale, version))))
    return texts
  } finally {
    bitmap.close()
    reportProgress = recognizing = undefined
    // Free the engine's memory (well over 100 MB on a phone); the model stays in the browser cache.
    warming = null
    await worker.terminate()
  }
}
