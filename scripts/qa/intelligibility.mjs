// SPDX-License-Identifier: AGPL-3.0-only
// Transcribes an export and compares it with the text, to find skipped or repeated words.
// Usage: node scripts/qa/intelligibility.mjs <audio file> <timings.json> <folder with @huggingface/transformers installed> [seconds]
// Whisper is a development tool here. It is not part of Audre.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ffmpeg from 'ffmpeg-static'

const [audio, timingsFile, modules, limit = '300'] = process.argv.slice(2)
const { pipeline, env } = await import(pathToFileURL(createRequire(join(modules, 'x.js')).resolve('@huggingface/transformers')))
env.cacheDir = join(modules, 'models')
const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-t', limit, '-i', audio, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 1e9 }), pcm = new Float32Array(new Uint8Array(raw).buffer)
const listen = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base.en', { dtype: 'q8' })
const words = s => s.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean)
const groups = []
for (const s of JSON.parse(readFileSync(timingsFile)).sentences) {
  if (s.end > +limit) break
  const g = groups.at(-1); if (g && s.end - g.start < 27) { g.end = s.end; g.text += ` ${s.text}` } else groups.push({ start: s.start, end: s.end, text: s.text })
}
let wrong = 0, total = 0, missing = 0, extra = 0
for (const g of groups) {
  const a = words(g.text), b = words((await listen(pcm.slice(Math.max(0, g.start - 0.1) * 16000, (g.end + 0.1) * 16000), g.end - g.start > 28 ? { chunk_length_s: 30, stride_length_s: 5 } : {})).text)
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i ? j ? 0 : i : j))
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1]))
  let i = a.length, j = b.length; const notes = []
  while (i || j) { if (i && j && d[i][j] === d[i - 1][j - 1] + (a[i - 1] !== b[j - 1])) { if (a[i - 1] !== b[j - 1]) notes.unshift(`${a[i - 1]}→${b[j - 1]}`); i--; j-- } else if (i && d[i][j] === d[i - 1][j] + 1) { missing++; notes.unshift(`−${a[--i]}`) } else { extra++; notes.unshift(`+${b[--j]}`) } }
  if (notes.length) console.log(`${g.start.toFixed(0).padStart(5)} s  ${notes.join('  ')}`)
  wrong += d[a.length][b.length]; total += a.length
}
console.log(`${total} words, ${wrong} differences (${(wrong / total * 100).toFixed(1)}%), ${missing} not heard, ${extra} extra`)
