// SPDX-License-Identifier: AGPL-3.0-only
// Is a voice that speaks faster as clear as one that is played faster? Whisper writes down both, and also how long each takes.
// Usage: node scripts/qa/fast.ts <folder with @huggingface/transformers and ffmpeg-static> <voice> <speed heard> <speeds of the voice, by commas>
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { KokoroProvider, ModelStore } from '../../packages/kokoro/src/index.ts'
import { trim } from '../../packages/narration/src/index.ts'

const [modules, voice, heard, made] = process.argv.slice(2) as [string, string, string, string], need = createRequire(join(modules, 'x.js')), root = new URL('../..', import.meta.url).pathname
const { pipeline, env } = await import(pathToFileURL(need.resolve('@huggingface/transformers')).href); env.cacheDir = join(modules, 'models')
const TEXT = [
  'I went to the woods because I wished to live deliberately, to front only the essential facts of life.', 'See if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.', 'I did not wish to live what was not life, living is so dear.', 'Our life is frittered away by detail.', 'An honest man has hardly need to count more than his ten fingers, or in extreme cases he may add his ten toes, and lump the rest.',
  'The mass of men lead lives of quiet desperation.', 'What is called resignation is confirmed desperation.', 'From the desperate city you go into the desperate country, and have to console yourself with the bravery of minks and muskrats.', 'Time is but the stream I go fishing in.', 'I drink at it, but while I drink I see the sandy bottom and detect how shallow it is.', 'Its thin current slides away, but eternity remains.', 'If a man does not keep pace with his companions, perhaps it is because he hears a different drummer.', 'Let him step to the music which he hears, however measured or far away.',
  'We need the tonic of wildness, to wade sometimes in marshes where the bittern and the meadow hen lurk.', 'Rather than love, than money, than fame, give me truth.', 'The sun is but a morning star.', 'Near the end of March, I borrowed an axe and went down to the woods by the pond.', 'It was a pleasant hillside where I worked, covered with pine woods.',
]
const engine = new KokoroProvider(new ModelStore(join(root, '.data/models/kokoro-v1.0')), { threads: 2 }), listen = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base.en', { dtype: 'q8' })
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean)
const differ = (a: string[], b: string[]) => { let row = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + +(a[i - 1] !== b[j - 1])); row = next } return row[b.length]! }
let plain = 0
for (const rate of [1, ...made.split(',').map(Number)].filter((r, i, all) => all.indexOf(r) === i)) {
  let seconds = 0, wrong = 0, total = 0, work = 0; const takes: Float32Array[] = []
  for (const text of TEXT) { const r = await engine.synthesize({ text, voice, locale: 'en', rate }); work += r.generationMs ?? 0; const t = trim(text, r.samples, r.sampleRate); takes.push(t.samples); seconds += t.samples.length / r.sampleRate }
  if (rate === 1) plain = seconds
  // Both are heard at the same speed in the end.
  const faster = plain / seconds, tempo = +heard / faster
  for (const [i, samples] of takes.entries()) {
    const pcm = execFileSync(need('ffmpeg-static'), ['-loglevel', 'error', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', '-', '-af', `atempo=${tempo.toFixed(4)},adelay=200,apad=pad_dur=0.3`, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], { input: Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength), maxBuffer: 1e8 })
    const want = words(TEXT[i]!), got = words((await listen(new Float32Array(new Uint8Array(pcm).buffer))).text); wrong += differ(want, got); total += want.length
  }
  console.log(`${voice}, heard at ${heard}: voice at ${rate} is ${faster.toFixed(2)} times as fast, played at ${tempo.toFixed(2)}. ${wrong} of ${total} words differ (${(100 * wrong / total).toFixed(1)}%). Made in ${(work / 1000).toFixed(1)} s`)
}
