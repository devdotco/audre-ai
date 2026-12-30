// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Finds the list of works at the end of a paper or a chapter, which is made for the eye. Worked out from
 * the text each time, so books added earlier have it too. When in doubt, it is not a list, and is read.
 */
import type { AudreDocument, Block } from './types.ts'

const TITLE = /^(?:\d{1,2}\.?\s+|[IVX]{1,5}\.\s+)?(?:selected\s+)?(?:references|bibliography|works cited|cited works|literature cited|references cited|reference list|references and notes)\s*[:.]?$/i
/** What often comes after the list without a heading a program can see. */
const AFTER = /^(?:[A-Z]\.?\s+|\d{1,2}\.?\s+)?(?:appendix|appendices|supplement|acknowledge?ments?|about the authors?|index)\b/i
/** A year, a number in front, or an address. */
const ENTRY = /(?<!\d)(?:1[5-9]|20)\d\d[a-z]?(?!\d)|^\s*(?:\[[^\]\s]{1,12}\]|\(?\d{1,3}[.)])\s|\bdoi\b|https?:\/\//i
/** This many blocks in a row that do not look like entries end the list. */
const GAP = 4

const found = new WeakMap<AudreDocument, ReadonlySet<number>>()
/** The numbers of the blocks that make up lists of references. The heading above is not one of them. */
export function referenceBlocks(document: AudreDocument): ReadonlySet<number> {
  let all = found.get(document); if (all) return all
  const out = new Set<number>()
  document.sections.forEach((section, at) => { for (let i = 0; i < section.blocks.length; i++) {
    const start = section.blocks[i]!
    if ((start.kind !== 'heading' && start.kind !== 'paragraph') || !TITLE.test(start.text.trim())) continue
    const blocks = section.blocks.slice(i + 1)
    // A list ends with its chapter, unless the next one plainly starts in the middle of it.
    for (const next of document.sections.slice(at + 1)) { if (!/^\[[^\]\s]{1,12}\]\s/.test(next.blocks[0]?.text ?? '')) break; blocks.push(...next.blocks) }
    const list: Block[] = []; let last = 0, entries = 0
    for (const b of blocks) {
      if (b.kind === 'heading' && (start.kind !== 'heading' || (b.level ?? 1) <= (start.level ?? 1))) break
      if (b.text.length < 80 && AFTER.test(b.text.trim())) break
      list.push(b)
      if (b.kind !== 'heading' && ENTRY.test(b.text)) { last = list.length; entries++ } else if (list.length - last >= GAP) break
    }
    const kept = list.slice(0, last)
    if (entries >= 3 && entries * 2 >= kept.length) for (const b of kept) out.add(b.id)
    i += last
  } })
  found.set(document, all = out); return all
}
