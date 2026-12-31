// SPDX-License-Identifier: AGPL-3.0-only
import type { AudreDocument } from './types.ts'

/** Sentences that contain these words, without regard to capitals, each cut to a short passage around them. */
export function findIn(doc: AudreDocument, words: string, most: number): { sentence: number; text: string }[] {
  const needle = words.toLowerCase(), found: { sentence: number; text: string }[] = []
  for (const block of doc.sections.flatMap(s => s.blocks)) {
    // Most blocks hold no match, so they are ruled out before their sentences are looked at.
    if (!block.text.toLowerCase().replace(/\s/g, ' ').includes(needle)) continue
    for (const s of block.sentences) {
      const text = block.text.slice(s.start, s.end).replace(/\s/g, ' '), at = text.toLowerCase().indexOf(needle); if (at < 0) continue
      const from = Math.max(0, at - 60), to = at + needle.length + 100
      found.push({ sentence: s.id, text: `${from ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}` }); if (found.length >= most) return found
    }
  }
  return found
}
