// SPDX-License-Identifier: AGPL-3.0-only
// Makes the voice samples with Audre's own engine. Usage: node apps/marketing/scripts/samples.ts <model folder>
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { splitSentences, speechText } from '../../../packages/document-format/src/index.ts'
import { ALL_VOICES, KokoroProvider, ModelStore } from '../../../packages/kokoro/src/index.ts'
import { join as concat, tidy } from '../../../packages/narration/src/index.ts'
import { encodeWav } from '../../../packages/tts-contract/src/index.ts'

// Lewis Carroll, Alice's Adventures in Wonderland, 1865. Public domain.
const TEXT = 'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do. Suddenly a White Rabbit with pink eyes ran close by her. There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, “Oh dear! Oh dear! I shall be late!”'
const engine = new KokoroProvider(new ModelStore(process.argv[2]!)), RATE = 24000, BARS = 160, out = join(import.meta.dirname, '../public/samples')
const cuts = splitSentences(TEXT).map(r => TEXT.slice(r.start, r.end)), sentences: string[] = []
for (const c of cuts) { if (/^(Oh dear|I shall)/.test(c)) sentences[sentences.length - 1] += ` ${c}`; else sentences.push(c) }
const voices = []
for (const id of ['audre', 'af_heart', 'af_bella', 'bf_emma', 'am_michael', 'bm_george', 'am_fenrir', 'am_puck']) {
  const parts: Float32Array[] = [], marks: number[][] = []
  let at = 0
  for (const s of sentences) {
    const speech = tidy((await engine.synthesize({ text: speechText(s), voice: id, locale: 'en', rate: 1 })).samples, RATE), pause = new Float32Array(RATE * 0.3)
    marks.push([+(at / RATE).toFixed(2), +((at + speech.length) / RATE).toFixed(2)]); parts.push(speech, pause); at += speech.length + pause.length
  }
  const audio = concat(parts), size = Math.floor(audio.length / BARS)
  const loud = Array.from({ length: BARS }, (_, i) => Math.sqrt(audio.subarray(i * size, (i + 1) * size).reduce((n, x) => n + x * x, 0) / size)), top = Math.max(...loud)
  const r = spawnSync(ffmpeg as unknown as string, ['-loglevel', 'error', '-y', '-i', 'pipe:0', '-af', 'loudnorm=I=-18:TP=-2,aresample=24000,aformat=channel_layouts=mono', '-b:a', '64k', join(out, `${id}.mp3`)], { input: encodeWav(audio, RATE) })
  if (r.status) throw new Error(String(r.stderr))
  const v = ALL_VOICES.find(x => x.id === id)!
  voices.push({ id, name: v.name, description: v.description, seconds: +(at / RATE).toFixed(2), marks, peaks: loud.map(x => +(x / top).toFixed(2)) })
}
writeFileSync(join(import.meta.dirname, '../src/samples.json'), JSON.stringify({ sentences, voices }))
console.log(sentences, voices.map(v => `${v.name} ${v.seconds}s`).join(', '))
