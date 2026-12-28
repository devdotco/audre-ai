// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sentence boundaries, as offsets into the original text.
 *
 * Intl.Segmenter does the language work. It breaks after abbreviations, so
 * boundaries that follow one are merged back together.
 */
const ABBREVIATION =
  /(?:^|[\s("'“‘[])(?:mr|mrs|ms|dr|prof|rev|hon|st|sr|jr|gen|col|capt|lt|sgt|gov|sen|rep|vs|etc|e\.g|i\.e|cf|al|fig|figs|eq|no|nos|vol|vols|pp|p|ch|sec|ed|eds|approx|dept|inc|ltd|co|corp|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\.\s*$/i
/** Initials: "J. R. Miller". Lowercase letters do end sentences: "plan b. Then". */
const INITIAL = /(?:^|[\s("'“‘[.])\p{Lu}\.\s*$/u
/** These also end sentences often, so a following capital means a real break. */
const MAY_END = /(?:etc|inc|ltd|co|corp|jr|sr|al)\.\s*$/i
/** "I" as a pronoun ends sentences: "So do I. Then…" */
const PRONOUN_I = /[a-z,]\s+I\.\s*$/

export function splitSentences(text: string, language = 'en'): { start: number; end: number }[] {
  let segmenter: Intl.Segmenter
  try { segmenter = new Intl.Segmenter(language, { granularity: 'sentence' }) }
  catch { segmenter = new Intl.Segmenter('en', { granularity: 'sentence' }) }

  const out: { start: number; end: number }[] = []
  for (const { index, segment } of segmenter.segment(text)) {
    const previous = out.at(-1)
    if (previous && !endsSentence(text.slice(previous.start, previous.end), segment)) {
      previous.end = index + segment.length
    } else out.push({ start: index, end: index + segment.length })
  }
  // Trim whitespace out of the ranges and drop ranges with nothing in them.
  return out.flatMap(({ start, end }) => {
    while (start < end && /\s/.test(text[start]!)) start++
    while (end > start && /\s/.test(text[end - 1]!)) end--
    return end > start ? [{ start, end }] : []
  })
}

function endsSentence(before: string, after: string): boolean {
  // A single newline inside a block is a wrapped line, not a boundary.
  if (/[^.!?…。！？:;"'”’)\]]\s*$/.test(before) && /\n\s*$/.test(before)) return false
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
    for (const pause of [/[;:.!?—]\s+/g, /,\s+/g, /\s+/g]) {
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
