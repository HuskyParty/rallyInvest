// Copies the text-recognition engine and its English model into public/ocr, so screenshot import
// loads them from Rally's own site instead of a CDN. Runs before `dev` and `build`.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'ocr')
const pkg = (name) => dirname(require.resolve(`${name}/package.json`))

const files = [
  [join(pkg('tesseract.js'), 'dist', 'worker.min.js'), 'worker.min.js'],
  // The worker picks one of these by browser support; LSTM-only builds, as Rally uses that engine.
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'].map((f) => [
    join(pkg('tesseract.js-core'), f),
    f,
  ]),
]

mkdirSync(out, { recursive: true })
for (const [from, to] of files) copyFileSync(from, join(out, to))
// Unzipped, because some servers send a .gz file with Content-Encoding: gzip and the browser
// would unzip it before Tesseract tries to. The host compresses it in transit anyway.
const model = join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int', 'eng.traineddata.gz')
writeFileSync(join(out, 'eng.traineddata'), gunzipSync(readFileSync(model)))
console.log(`OCR assets copied to public/ocr (${files.length + 1} files)`)
