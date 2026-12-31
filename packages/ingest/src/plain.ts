// SPDX-License-Identifier: AGPL-3.0-only
/** Text without markup: files that end in .txt, and the parts of old web pages that were typed line by line. */
import type { RawBlock } from '@audre/document-format'

/**
 * Joins two lines where the first ends in a hyphen. "won-" and "derful" are one word, "well-" and "known" are two.
 * The rest of the text tells: whichever form it uses elsewhere is right. When it uses neither, `keep` decides.
 */
export function hyphens(lines: Iterable<string>, keep: boolean): (a: string, b: string) => string {
  const whole = new Set<string>(), divided = new Set<string>()
  for (const l of lines) for (const [w] of l.toLowerCase().matchAll(/\p{L}+(?:-\p{L}+)*/gu)) (w.includes('-') ? divided : whole).add(w)
  return (a, b) => {
    // Only the end is looked at. Going through all of a long paragraph for each of its lines would take minutes.
    const start = /(\p{L}+)-$/u.exec(a.slice(-60))?.[1], end = /^\p{L}+/u.exec(b)?.[0]
    if (!start || !end) return `${a} ${b}`
    const [x, y] = [start.toLowerCase(), end.toLowerCase()]
    if (whole.has(x + y)) return a.slice(0, -1) + b
    // "rock-" and "and-roll": what follows has a hyphen of its own.
    if (divided.has(`${x}-${y}`) || keep || /^(?:and|or|in|of|to|the|by|on|up|at|a|as|for)-\p{L}/iu.test(b)) return a + b
    // A hyphen before a capital can be a dash: "in the shade- Once".
    return /^\p{Lu}/u.test(end) ? `${a} ${b}` : a.slice(0, -1) + b
  }
}

const NUMERAL = /^(?:[IVXLC]{1,8}|\d{1,3})\.?(?:\s[^\p{Ll}]{3,70})?$/u, ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 }
const valueOf = (s: string) => /^\d/.test(s) ? Number.parseInt(s, 10) : [.../^[IVXLC]+/.exec(s)![0]].reduce((n, c, i, all) => n + (ROMAN[all[i + 1]!]! > ROMAN[c]! ? -1 : 1) * ROMAN[c]!, 0)
/** Chapters that have only a number, with or without a title in capitals. They count up, and there are several. */
function numbered(chunks: string[]): Set<string> {
  let next = 1; const found: string[] = []
  for (const c of chunks) if (NUMERAL.test(c)) { const n = valueOf(c); if (n === next || n === 1) { found.push(c); next = n + 1 } }
  return new Set(found.length >= 3 ? found : [])
}
const COUNT = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twenty|thirty|forty|fifty)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?'
/** "Chapter 2", "CHAPTER II." or "Chapter Two: The Lake", and nothing else on the line. A sentence can begin that way too: "Chapter 2 was long." */
const ONLY = new RegExp(`^chapter\\s(?:\\d{1,3}|[ivxlc]{1,8}|${COUNT})(?:[.:]?$|\\s?[.:—–-]\\s?\\S.{0,80}$)`, 'iu')
export const isChapter = (text: string): boolean => text.length < 120 && ONLY.test(text)
const RULE = /^[-=_~*\s]{3,}$/
const CHAPTER = (line: string) => line.length < 160 && /^(?:[\p{L}’' ]{1,20}:\s)?(?:chapter|canto|stave|letter|sonnet|act|scene)\s(?:\d{1,3}|[ivxlc]{1,8})(?:[.:]?$|(?:[.:]|\s?[—–-])\s?\S)/iu.test(line) || /^(chapter|part|book|prologue|epilogue)\b.{0,80}$/i.test(line) && !/[.!?]$/.test(line.replace(/^(chapter|part|book)\s+[\divxlc]+\./i, '')) && !/^(part|book)\s+(of|one's|a|the|is|was)\b/i.test(line)
const ITEM = /^(?:\(?(\d{1,3})[.)]|[-*•])\s+(?=\S)/

/** Paragraphs are divided by empty lines. Lines of verse, addresses and lists stay lines. Everything else was cut to fit a page, and is joined again. */
export function plainBlocks(text: string, headings = true): RawBlock[] {
  // Typed text has no italics, so it says _this_.
  const source = text.replace(/\r\n?/g, '\n').replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]{1,400}?)(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, '$1')
  let chunks = source.split(/\n[^\S\n]*\n+/).map(c => c.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)).filter(c => c.length)
  // One paragraph per line is common when there are no blank lines at all.
  if (chunks.length === 1 && chunks[0]!.length > 1 && chunks[0]!.some(l => l.length > 100)) chunks = chunks[0]!.map(l => [l])
  const inside = chunks.filter(c => c.length > 1).flatMap(c => c.slice(0, -1).map(l => l.length)).sort((a, b) => a - b), width = inside[Math.floor(inside.length * 0.9)] ?? 0
  const join = hyphens(function* () { for (const c of chunks) yield* c }(), true), flow = (all: string[]) => { let out = ''; for (let i = 0; i < all.length; i++) { const next = all[i + 1], line = all[i]!; out += next === undefined ? line : join(line, next).slice(0, -next.length) } return out }
  const lines = (c: string[]) => {
    const all = c.slice(0, -1); if (!all.length) return false
    // A word cut in two was cut to fit.
    if (all.some((l, i) => /\p{L}-$/u.test(l) && /^\p{Ll}/u.test(c[i + 1]!))) return false
    const mean = all.reduce((n, l) => n + l.length, 0) / all.length, capitals = c.filter(l => /^["“‘'([]*\p{Lu}/u.test(l)).length / c.length
    return (width >= 60 && mean < width * 0.72) || (mean < 45 && capitals > 0.6) || (c.length > 2 && capitals > 0.85)
  }
  const chapters = headings ? numbered(chunks.filter(c => c.length < 3).map(c => c.join(' '))) : new Set<string>()
  const cited = new Set([...source.matchAll(/[^\s[]\s?\[(\d{1,3})\]/g)].map(m => m[1]!))
  return chunks.flatMap((c): RawBlock[] => {
    // A line drawn under a title makes it a heading. Anywhere else it only divides.
    if (headings && c.length === 2 && c[0]!.length < 80 && RULE.test(c[1]!) && /\p{L}/u.test(c[0]!)) return [{ kind: 'heading', level: 3, text: c[0]! }]
    if (c.length > 1) c = c.filter(l => !RULE.test(l)); if (!c.length) return []
    const line = c.join(' ')
    if (headings && (CHAPTER(line) || chapters.has(line))) return [{ kind: 'heading', level: 2, text: line }]
    if (/^\[Illustration\]$/i.test(line)) return []
    const note = /^\[(?:Footnote\s)?(\d{1,3})(?:\]|:)\s/i.exec(line)
    if (note && (/^\[F/i.test(line) || cited.has(note[1]!))) return [{ kind: 'note', text: flow(c) }]
    // A list has two items or more, and numbers that count up.
    const at = c.flatMap((l, i) => ITEM.test(l) ? [i] : []), n = at.map(i => +(ITEM.exec(c[i]!)![1] ?? 0))
    if (at.length > 1 && at[0] === 0 && n.every((x, i) => !i || x === (n[0] ? n[i - 1]! + 1 : 0))) return at.map((from, i) => { const t = flow(c.slice(from, at[i + 1])); return { kind: 'listItem', text: n[0] ? t : t.replace(ITEM, '') } })
    return [{ kind: 'paragraph', text: lines(c) ? c.join('\n') : flow(c) }]
  })
}

/** Whether text typed line by line is something to read, such as a poem, and not a program, a drawing or a table. */
export function isProse(text: string): boolean {
  const lines = text.split('\n').filter(l => l.trim()), solid = text.replace(/\s/g, ''), count = (r: RegExp) => solid.match(r)?.length ?? 0
  return count(/\p{L}/gu) > solid.length * 0.75 && count(/[{}<>=$#\\|`~^@+]/g) < solid.length * 0.01 && (text.match(/\p{L}{2,}/gu)?.length ?? 0) > 5
    && lines.some(l => /^\s*["“‘'([]*\p{Lu}/u.test(l)) && lines.some(l => /[\p{L}\])][.,;:!?—]["”’')]*\s*$/u.test(l)) && lines.filter(l => /\S(?: {3,}|\t)\S/.test(l)).length < lines.length * 0.3
}
