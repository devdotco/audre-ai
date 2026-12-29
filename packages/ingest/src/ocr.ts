// SPDX-License-Identifier: AGPL-3.0-only
/** Reads the words in a picture of a page, on this computer, with Tesseract. */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gunzipSync } from 'node:zlib'

export interface Seen { text: string; x: number; y: number; width: number; size: number }
interface Core { FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void }; TessBaseAPI: new () => Api; destroy(o: unknown): void }
interface Api { Init(path: string | null, language: string, mode: number): number; SetPageSegMode(mode: number): void; SetVariable(name: string, value: string): boolean; SetImageFile(exif: number, angle: number): number; Recognize(monitor: null): number; GetTSVText(page: number): string; Clear(): void; End(): void }

/** How sure the recognizer must be, out of 100. Stains and picture edges look like stray marks. Anything like a word is kept, because a wrong word is easier to notice than a missing one. */
const sure = (text: string) => /\p{L}{2}|\d/u.test(text) ? 5 : 35
export class Recognizer {
  readonly #core: Core; readonly #api: Api
  private constructor(core: Core, api: Api) { this.#core = core; this.#api = api }
  static async open(): Promise<Recognizer> {
    const require = createRequire(import.meta.url), core: Core = await require('tesseract.js-core/tesseract-core-simd-lstm.js')(), data = gunzipSync(await readFile(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')))
    core.FS.writeFile('eng.traineddata', data); const api = new core.TessBaseAPI(); if (api.Init(null, 'eng', 1)) throw new Error('The text recognizer did not start.')
    api.SetPageSegMode(3); return new Recognizer(core, api)
  }
  /** `scale` is how many pixels one point of the page takes. Places are in points, from the bottom left, as in a PDF. */
  read(png: Uint8Array, scale: number, height: number): Seen[] {
    this.#core.FS.writeFile('/input', png)
    try { if (this.#api.SetImageFile(1, 0) || this.#api.Recognize(null)) return []; return fromTsv(this.#api.GetTSVText(0), scale, height) } finally { this.#api.Clear(); this.#core.FS.unlink('/input') }
  }
  close(): void { this.#api.End(); this.#core.destroy(this.#api) }
}

/** Tab separated: level, page, block, paragraph, line, word, left, top, width, height, confidence, text. */
export function fromTsv(tsv: string, scale: number, height: number): Seen[] {
  const rows = tsv.split('\n').map(l => l.split('\t')).filter(r => r.length >= 11), lines = new Map<string, { bottom: number; tall: number }>(), key = (r: string[]) => r.slice(1, 5).join('.')
  for (const r of rows) if (r[0] === '4') lines.set(key(r), { bottom: +r[7]! + +r[9]!, tall: +r[9]! })
  const words = rows.filter(r => r[0] === '5' && r[11]?.trim() && +r[10]! >= sure(r[11]) && lines.has(key(r)))
  // A line with no tall or hanging letters measures smaller. Lines near the usual height are the same size of type.
  const usual = [...new Set(words.map(key))].map(k => lines.get(k)!.tall).sort((a, b) => a - b), middle = usual[usual.length >> 1] ?? 1
  return words.map(r => { const l = lines.get(key(r))!, tall = l.tall > middle * 0.6 && l.tall < middle * 1.4 ? middle : l.tall; return { text: r[11]!.trim(), x: +r[6]! / scale, y: height - l.bottom / scale, width: +r[8]! / scale, size: tall / scale * 0.8 } })
}
