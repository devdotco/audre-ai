// SPDX-License-Identifier: AGPL-3.0-only
/** Finds the parts of a book that a question is about, by its words. Runs wherever the book is, and asks no one. */
import type { AudreDocument } from './types.ts'

export interface Passage { sentence: number; endSentence: number; chapter: string; text: string }
const LENGTH = 700
/** A book in parts of a few sentences, never across chapters. Both ends of the range are included. */
export function passagesOf(document: AudreDocument, from = 0, to = Infinity): Passage[] {
  const out: Passage[] = []
  for (const s of document.sections) {
    let open: Passage | undefined
    for (const b of s.blocks) for (const r of b.sentences) {
      if (r.id < from || r.id > to) continue
      const text = b.text.slice(r.start, r.end).trim(); if (!text) continue
      if (open && open.text.length + text.length <= LENGTH * 1.5) { open.text += ` ${text}`; open.endSentence = r.id } else { open = { sentence: r.id, endSentence: r.id, chapter: s.title, text }; out.push(open) }
      if (open.text.length >= LENGTH) open = undefined
    }
  }
  return out
}

/** Words that say how a question is asked, not what it is about. */
const ASKING = new Set('a about all an and any are as at author be been book but by can chapter could describe did do does explain far for from give had has have he her him his how i in is it its list main me mean my of on or part passage please point say said she should so story summarize summary tell text than that the their them then there these they thing this to us was we were what when where which who whom whose why will with would you your'.split(' '))
/** Written without spaces between words, so pairs of characters stand in for them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/u
const pairs = (w: string) => { const c = [...w]; return c.length < 2 ? c : c.slice(1).map((x, i) => c[i]! + x) }
const stem = (w: string) => w.length > 4 ? w.replace(/ies$/, 'i').replace(/(ing|ed|es|s|e)$/, '').replace(/y$/, 'i') : w
const wordsOf = (text: string) => (text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).flatMap(w => UNSPACED.test(w) ? pairs(w) : [w])

/** The passages to read for an answer, in the order of the book, within a number of characters. Everything, if it fits. */
export function pickPassages(all: Passage[], question: string, room: number): Passage[] {
  if (all.reduce((n, p) => n + p.text.length, 0) <= room) return all
  const asked = new Set(wordsOf(question).filter(w => !ASKING.has(w)).map(stem)), counts = all.map(p => { const m = new Map<string, number>(); let length = 0; for (const w of wordsOf(p.text)) { const s = stem(w); length++; if (asked.has(s)) m.set(s, (m.get(s) ?? 0) + 1) } return { m, length } })
  const mean = counts.reduce((n, c) => n + c.length, 0) / all.length, rare = new Map([...asked].map(w => { const n = counts.filter(c => c.m.has(w)).length; return [w, n ? Math.log(1 + (all.length - n + 0.5) / (n + 0.5)) : 0] }))
  const score = counts.map(({ m, length }) => { let n = 0; for (const [w, k] of m) n += rare.get(w)! * k * 2.2 / (k + 1.2 * (0.25 + 0.75 * length / mean)); return n })
  const found = all.map((_, i) => i).filter(i => score[i]! > 0).sort((a, b) => score[b]! - score[a]! || a - b)
  // A question like "What is this about?" names nothing to look for, so parts from beginning to end are read.
  const fit = Math.max(1, Math.floor(room / (all.reduce((n, p) => n + p.text.length, 0) / all.length))), order = found.length ? found : Array.from({ length: Math.min(fit, all.length) }, (_, i, n = Math.min(fit, all.length)) => n === 1 ? 0 : Math.round(i * (all.length - 1) / (n - 1)))
  const chosen: number[] = []; let left = room
  for (const i of order) { const n = all[i]!.text.length; if (n > left) { if (chosen.length) continue; return [{ ...all[i]!, text: all[i]!.text.slice(0, room) }] } chosen.push(i); left -= n; if (left < 80) break }
  return chosen.sort((a, b) => a - b).map(i => all[i]!)
}
