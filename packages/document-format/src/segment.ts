// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sentence boundaries, as offsets into the original text.
 *
 * Intl.Segmenter does the language work. It breaks after abbreviations, so
 * boundaries that follow one are merged back together.
 */
const ABBREVIATION =
  /(?:^|--|[\s("'“‘[—–])(?:mr|mrs|ms|mme|mlle|messrs|mt|maj|adm|cmdr|dr|prof|rev|hon|st|sr|jr|gen|col|capt|lt|sgt|gov|sen|rep|vs|etc|e\.g|i\.e|cf|al|fig|figs|eq|no|nos|vol|vols|pp|p|ch|sec|ed|eds|approx|dept|inc|ltd|co|corp|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\.\s*$/i
/** Initials: "J. R. Miller". Lowercase letters do end sentences: "plan b. Then". */
const INITIAL = /(?:^|[\s("'“‘[.—–])\p{Lu}\.\s*$/u
/** These also end sentences often, so a following capital means a real break. */
const MAY_END = /(?:etc|inc|ltd|co|corp|jr|sr|al)\.\s*$/i
/** "I" as a pronoun ends sentences: "So do I. Then…" */
const PRONOUN_I = /[a-z,]\s+I\.\s*$/

/** The number of a source or footnote straight after a full stop belongs to the sentence it follows: "It works.[1] Then…" */
const NUMBERS = String.raw`(?:\[\d+(?:\s*[,–-]\s*\d+)*\])+`
/** The number of a list item: "1. Mix the flour". */
const ITEM = /^\(?(?:(?:\d{1,3}\.)*\d{1,3}|[a-z]|[ivxlc]{1,6})[.)]\s*$/i
const MARK = new RegExp(`([.!?…。！？]["”’'»)]*)${NUMBERS}`, 'g'), MARK_END = new RegExp(`${NUMBERS}\\s*$`)

export function splitSentences(text: string, language = 'en'): { start: number; end: number }[] {
  let segmenter: Intl.Segmenter
  try { segmenter = new Intl.Segmenter(language, { granularity: 'sentence' }) }
  catch { segmenter = new Intl.Segmenter('en', { granularity: 'sentence' }) }

  // Left alone, a sentence would end inside the brackets, and the number would be read out.
  const marks = [...text.matchAll(MARK)].map(m => ({ from: m.index + m[1]!.length, to: m.index + m[0].length })); let m = 0
  const cuts: number[] = []
  for (const { index } of segmenter.segment(text)) {
    while (m < marks.length && marks[m]!.to < index) m++
    const mark = marks[m], cut = mark && index >= mark.from ? mark.to : index
    if (cut < text.length && cut !== cuts.at(-1)) cuts.push(cut)
  }
  const out: { start: number; end: number }[] = []
  for (const [i, index] of cuts.entries()) {
    const segment = text.slice(index, cuts[i + 1])
    const previous = out.at(-1)
    // Only the end is looked at, and a sentence stops growing, or a text made of "Mr. Mr. Mr." would keep Audre busy for minutes.
    if (previous && previous.end - previous.start < LONGEST && !endsSentence(ending(text, previous), segment, previous.start === 0)) {
      previous.end = index + segment.length
    } else out.push({ start: index, end: index + segment.length })
  }
  // Trim whitespace out of the ranges and drop ranges with nothing in them.
  return out.flatMap(({ start, end }) => breathe(text.slice(start, end)).flatMap(part => {
    let from = start, to = start += part.length
    while (from < to && /\s/.test(text[from]!)) from++
    while (to > from && /\s/.test(text[to - 1]!)) to--
    return to > from ? [{ start: from, end: to }] : []
  }))
}

const LONGEST = 5000, TAIL = 80
/** The mark in front says that the sentence began earlier. */
const ending = (text: string, { start, end }: { start: number; end: number }) => end - start <= TAIL ? text.slice(start, end) : `x${text.slice(end - TAIL, end)}`

/** Above this many characters, a sentence is read in parts so that it starts sooner. */
const LONG = 300
// Chinese and Japanese put no space after a pause. Arabic, Persian and Urdu have marks of their own.
const PAUSE = /(?:[;:,]*—|[;:,،؛][”’"')\]»]*(?=\s)|[，；：、][”’」』）]*)\s*/g
/**
 * Divides a very long sentence where a reader would take a breath. A sentence with no
 * such place stays whole. Joining the parts always gives back the input.
 */
function breathe(text: string): string[] {
  if (text.length <= LONG) return [text]
  // A comma is a weaker pause, and often sits inside a list or an aside.
  const pauses = [...text.matchAll(PAUSE)].map(m => ({ at: m.index + m[0].length, weak: /^[,،，、]/.test(m[0]) && !m[0].includes('—') ? 70 : 0 }))
  const parts: string[] = [], todo: [from: number, to: number][] = [[0, text.length]]
  while (todo.length) {
    const [from, to] = todo.pop()!, length = to - from, aim = from + length / Math.ceil(length / LONG)
    let best = 0, least = Infinity
    if (length > LONG) for (let i = after(pauses, from + 59); i < pauses.length; i++) {
      const { at, weak } = pauses[i]!
      if (to - at < 60 || at - aim > least) break
      const cost = Math.abs(at - aim) + weak
      if (cost < least) { least = cost; best = at }
    }
    if (best) todo.push([best, to], [from, best]); else parts.push(text.slice(from, to))
  }
  return parts
}
/** The first pause past this place. They are in order. */
function after(pauses: { at: number }[], place: number): number { let low = 0, high = pauses.length; while (low < high) { const middle = (low + high) >> 1; if (pauses[middle]!.at > place) high = middle; else low = middle + 1 } return low }

function endsSentence(before: string, after: string, first: boolean): boolean {
  before = before.replace(MARK_END, '')
  if (first && ITEM.test(before)) return false
  // A single newline inside a block is a wrapped line, not a boundary.
  if (/[^\s.!?…。！？:;"'”’)\]]\s*$/.test(before) && /\n\s*$/.test(before)) return false
  // A lowercase start continues the sentence: “Stop!” she said.
  if (/^\s*[a-z]/.test(after) && /(?:\.|["”’'])\s*$/.test(before)) return false
  if (PRONOUN_I.test(before) || !(ABBREVIATION.test(before) || INITIAL.test(before))) return true
  return MAY_END.test(before) && /^["'“‘(]?[A-Z]/.test(after)
}

/**
 * Split text that is too long for one synthesis call, at the best available
 * pause. Concatenating the parts always gives back the input.
 */
export function splitLong(text: string, max: number): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let cut = -1
    for (const pause of [/[;:.!?—؛؟]\s+|[；：。！？]\s*/g, /[,،]\s+|[，、]\s*/g, /\s+/g]) {
      for (const match of window.matchAll(pause)) {
        const end = match.index + match[0].length
        if (end > max * 0.4) cut = end
      }
      if (cut > 0) break
    }
    if (cut <= 0) {
      cut = max
      // Never cut a surrogate pair in half.
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1]!)) cut--
    }
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) parts.push(rest)
  return parts
}

/** Kokoro reads about this many characters a second at normal speed. Used only for estimates. */
export const CHARACTERS_PER_SECOND = 15.9
