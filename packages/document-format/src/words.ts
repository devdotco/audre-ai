// SPDX-License-Identifier: AGPL-3.0-only
/** Finds each spoken word on the page. What is spoken can differ from what is printed: "Dr." is read as "Doctor", and "[12]" not at all. */
import { readable, speechText, type SpeechOptions } from './normalize.ts'

export interface Place { start: number; end: number }
const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** For every word of the spoken text, its place in `printed`, or null when it cannot be told. */
export function placesOf(printed: string, kind: string, language: string, options: SpeechOptions): (Place | null)[] {
  const page = [...printed.matchAll(/\S+/g)].map(m => ({ word: bare(m[0]), start: m.index, end: m.index + m[0].length })).filter(w => w.word), said = speechText(readable(printed, kind), language, options).split(/\s+/).filter(Boolean).map(bare), out: (Place | null)[] = said.map(() => null)
  if (page.length * said.length > 4e6) return out
  // The longest run of words both have, in order. Everything else lies between two of those.
  const width = said.length + 1, best = new Uint32Array((page.length + 1) * width)
  for (let i = page.length - 1; i >= 0; i--) for (let j = said.length - 1; j >= 0; j--) best[i * width + j] = page[i]!.word === said[j] ? best[(i + 1) * width + j + 1]! + 1 : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!)
  let i = 0, j = 0, fromI = 0, fromJ = 0
  const between = (endI: number, endJ: number) => {
    const printedHere = endI - fromI, saidHere = endJ - fromJ; if (!printedHere || !saidHere) return
    for (let k = 0; k < saidHere; k++) out[fromJ + k] = printedHere === saidHere ? page[fromI + k]! : { start: page[fromI]!.start, end: page[endI - 1]!.end }
  }
  while (i < page.length && j < said.length) {
    if (page[i]!.word === said[j]) { between(i, j); out[j] = page[i]!; i++; j++; fromI = i; fromJ = j }
    else if (best[(i + 1) * width + j]! >= best[i * width + j + 1]!) i++
    else j++
  }
  between(page.length, said.length)
  return out.map(p => p && { start: p.start, end: p.end })
}
