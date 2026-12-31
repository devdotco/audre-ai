// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { referenceBlocks } from './references.ts'
import { splitSentences } from './segment.ts'
import { rowRanges } from './tables.ts'
import { FORMAT_VERSION, type AudreDocument, type Block, type RawDocument, type Section } from './types.ts'

export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** Canonical document: stable ids and sentence ranges over untouched text. */
export function buildDocument(raw: RawDocument): AudreDocument {
  const language = raw.language?.trim() || 'en'
  let sentenceId = 0, blockId = 0, characterCount = 0
  const sections: Section[] = []
  for (const section of raw.sections) {
    const blocks: Block[] = []
    for (const rawBlock of section.blocks) {
      if (!rawBlock.text.trim() && rawBlock.kind !== 'image') continue
      // Images are shown, and their alt text is not read as if it were prose.
      const ranges = rawBlock.kind === 'image' ? [] : rawBlock.kind === 'table' ? rowRanges(rawBlock.text) : splitSentences(rawBlock.text, language)
      characterCount += rawBlock.kind === 'image' ? 0 : rawBlock.text.length
      blocks.push({ ...rawBlock, id: blockId++, sentences: ranges.map(range => ({ id: sentenceId++, ...range })) })
    }
    if (blocks.length) sections.push({ id: sections.length, title: section.title.replace(/\s+/g, ' ').trim() || `Section ${sections.length + 1}`, blocks })
  }
  const revision = sha256(JSON.stringify([FORMAT_VERSION, language, sections]))
  return {
    formatVersion: FORMAT_VERSION, revision, title: raw.title.trim() || 'Untitled',
    ...(raw.author?.trim() ? { author: raw.author.trim() } : {}),
    language, sections, sentenceCount: sentenceId, characterCount, warnings: raw.warnings ?? [],
  }
}

export interface SentenceRef { id: number; section: Section; block: Block; start: number; text: string; endsBlock: boolean; /** In a list of references, such as at the end of a paper. */ reference: boolean }

/** Every sentence in reading order; index equals sentence id. */
export function listSentences(doc: AudreDocument): SentenceRef[] {
  const references = referenceBlocks(doc)
  return doc.sections.flatMap(section => section.blocks.flatMap(block => block.sentences.map((s, i) => ({
    id: s.id, section, block, start: s.start, text: block.text.slice(s.start, s.end), endsBlock: i === block.sentences.length - 1, reference: references.has(block.id),
  }))))
}

const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0
/** Whether something from outside, such as a backup, has the shape of a book: every sentence inside its own text, numbered in order. */
export function isDocument(x: unknown): x is AudreDocument {
  const d = x as Partial<AudreDocument> | null; let next = 0
  return !!d && typeof d === 'object' && typeof d.revision === 'string' && typeof d.title === 'string' && typeof d.language === 'string' && whole(d.characterCount) && Array.isArray(d.warnings) && d.warnings.every(w => typeof w === 'string') && Array.isArray(d.sections)
    && d.sections.every(s => !!s && whole(s.id) && typeof s.title === 'string' && Array.isArray(s.blocks) && s.blocks.every(b => !!b && whole(b.id) && typeof b.kind === 'string' && typeof b.text === 'string' && (b.asset === undefined || typeof b.asset === 'string') && Array.isArray(b.sentences)
      && b.sentences.every((r, i) => !!r && r.id === next++ && whole(r.start) && whole(r.end) && r.start < r.end && r.end <= b.text.length && (!i || r.start >= b.sentences[i - 1]!.end))))
    && d.sentenceCount === next
}
