// SPDX-License-Identifier: AGPL-3.0-only
import { listSentences } from './build.ts'
import type { AudreDocument } from './types.ts'

/** Whether a new reading of the same file should take the place of the old one. Pages read as pictures are kept: a plain reading would lose them. */
export const improves = (old: AudreDocument, next: AudreDocument): boolean => old.revision !== next.revision && next.sentenceCount > 0 && !old.warnings.some(w => /^Read \d+ scanned page/.test(w))

/** A web page may have changed since, and pasted text has no file to read. */
export const canReread = (b: { sourceName: string; sourceUrl: string | null }): boolean => !b.sourceUrl && b.sourceName !== 'pasted.txt'

/** Where each sentence of the old reading is in the new one: the same words nearest to the same place, or else the same way through the text. */
export function movesTo(old: AudreDocument, next: AudreDocument): (sentence: number) => number {
  const from = listSentences(old), to = listSentences(next), same = new Map<string, number[]>(), starts: number[] = []; let total = 0
  for (const s of to) { const at = same.get(s.text); if (at) at.push(s.id); else same.set(s.text, [s.id]); starts.push(total); total += s.text.length }
  const before = [0]; for (const s of from) before.push(before.at(-1)! + s.text.length)
  return sentence => {
    const i = Math.max(0, Math.min(sentence, from.length - 1)); if (!from.length || !to.length) return 0
    const place = before[i]! / (before.at(-1)! || 1) * total, near = (a: number, b: number) => Math.abs(starts[b]! - place) < Math.abs(starts[a]! - place) ? b : a, match = same.get(from[i]!.text)
    if (match) return match.reduce(near)
    let low = 0, high = to.length - 1; while (low < high) { const mid = Math.ceil((low + high) / 2); if (starts[mid]! <= place) low = mid; else high = mid - 1 }
    return low
  }
}
