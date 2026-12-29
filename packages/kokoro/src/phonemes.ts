// SPDX-License-Identifier: AGPL-3.0-only
import { phonemize } from 'phonemizer'

/**
 * eSpeak NG writes IPA; Kokoro was trained on the condensed set documented by
 * misaki (Apache-2.0), where diphthongs and affricates are single symbols.
 */
const SHARED: [RegExp, string][] = [
  [/aɪ/g, 'I'], [/aʊ/g, 'W'], [/dʒ/g, 'ʤ'], [/eɪ/g, 'A'], [/tʃ/g, 'ʧ'], [/ɔɪ/g, 'Y'],
  [/əl(?=\s|$)/g, 'ᵊl'], [/ʲ/g, ''], [/r/g, 'ɹ'], [/x/g, 'k'], [/ç/g, 'k'], [/ɐ/g, 'ə'], [/ɬ/g, 'l'], [/\u0303/g, ''], [/\u0329/g, ''],
]
const US: [RegExp, string][] = [[/oʊ/g, 'O'], [/ɚ/g, 'əɹ'], [/ɜː?ɹ?/g, 'ɜɹ'], [/ɪə/g, 'iə'], [/ː/g, ''], [/ɾ/g, 'T']]
const GB: [RegExp, string][] = [[/əʊ/g, 'Q'], [/eə/g, 'ɛː'], [/iə/g, 'ɪə']]

const PUNCTUATION = /(\s*[;:,.!?—…"()“”]+\s*)/

/** Text that remembers, for every character, which word of the original it belongs to. */
class Tracked {
  text = ''; words: number[] = []
  static from(original: string): Tracked { const t = new Tracked(); let word = -1, inside = false; for (const c of original.split('')) { const space = /\s/.test(c); if (!space && !inside) word++; inside = !space; t.add(c, Math.max(0, word)) } return t }
  add(text: string, word: number): void { this.text += text; for (let i = 0; i < text.length; i++) this.words.push(word) }
  /** Like String.replace. New text belongs to the word it replaced. */
  replace(pattern: RegExp, to: string): Tracked {
    const out = new Tracked(); let at = 0
    const keep = (from: number, end: number) => { out.text += this.text.slice(from, end); for (let i = from; i < end; i++) out.words.push(this.words[i]!) }
    for (const m of this.text.matchAll(pattern)) { keep(at, m.index); const first = m.index + Math.max(0, m[0].search(/\S/)); out.add(to.replace(/\$(\d)/g, (_, n: string) => m[+n] ?? ''), this.words[first] ?? 0); at = m.index + m[0].length }
    keep(at, this.text.length); return out
  }
  slice(from: number, end: number): Tracked { const t = new Tracked(); t.text = this.text.slice(from, end); t.words = this.words.slice(from, end); return t }
}

/** Says which word each phoneme came from. eSpeak joins some words ("of the") and spreads others ("21"), so when the counts differ each word is spoken alone and the two are compared. */
async function attribute(part: Tracked, spoken: string, language: string): Promise<number[]> {
  const words = [...part.text.matchAll(/\S+/g)].map(m => ({ text: m[0], word: part.words[m.index]! })), said = [...spoken.matchAll(/\S+/g)], out = new Array<number>(spoken.length).fill(words[0]?.word ?? 0)
  const fill = (from: number, end: number, word: number) => { for (let i = from; i < end; i++) out[i] = word }
  if (words.length === said.length && !/[^\p{L}\s'-]/u.test(part.text)) { said.forEach((m, i) => fill(m.index, m.index + m[0].length, words[i]!.word)); return out }
  const alone: { sound: string; word: number }[] = []
  for (const w of words) if (/[\p{L}\p{N}]/u.test(w.text)) for (const sound of (await phonemize(w.text, language)).join('').replace(/[\sˈˌː]/g, '')) alone.push({ sound, word: w.word })
  const heard: { sound: string; at: number }[] = []; for (let i = 0; i < spoken.length; i++) if (!/[\sˈˌː]/.test(spoken[i]!)) heard.push({ sound: spoken[i]!, at: i })
  if (!alone.length || !heard.length || alone.length * heard.length > 4e6) return out
  // The cheapest way to turn one list of sounds into the other.
  const width = heard.length + 1, cost = new Uint32Array((alone.length + 1) * width)
  for (let i = 0; i <= alone.length; i++) for (let j = 0; j < width; j++) cost[i * width + j] = !i ? j : !j ? i : Math.min(cost[(i - 1) * width + j - 1]! + (alone[i - 1]!.sound === heard[j - 1]!.sound ? 0 : 1), cost[(i - 1) * width + j]! + 1, cost[i * width + j - 1]! + 1)
  let i = alone.length, j = heard.length, word = alone.at(-1)!.word
  while (j > 0) {
    const here = cost[i * width + j]!
    if (i > 0 && here === cost[(i - 1) * width + j - 1]! + (alone[i - 1]!.sound === heard[j - 1]!.sound ? 0 : 1)) { word = alone[i - 1]!.word; out[heard[j - 1]!.at] = word; i--; j-- }
    else if (i > 0 && here === cost[(i - 1) * width + j]! + 1) i--
    else { out[heard[j - 1]!.at] = word; j-- }
  }
  // Stress and length marks go with the sound beside them.
  for (let k = spoken.length - 1; k >= 0; k--) if (/[ˈˌ]/.test(spoken[k]!)) out[k] = out[k + 1] ?? out[k]!
  for (let k = 1; k < spoken.length; k++) if (/[ː\s]/.test(spoken[k]!)) out[k] = out[k - 1]!
  return out
}

/** eSpeak drops punctuation, which carries the phrasing, so it is put back. `words` says which word of the text each character belongs to. */
export async function phonemes(text: string, locale: 'en-US' | 'en-GB'): Promise<{ text: string; words: number[] }> {
  let clean = Tracked.from(text)
  // The last two: decimal points, thousands and clock times are not phrase breaks.
  for (const [from, to] of [[/[‘’]/g, "'"], [/«/g, '“'], [/»/g, '”'], [/\s[-–]\s|--+/g, ' — '], [/[[{]/g, '('], [/[\]}]/g, ')'], [/\.{3,}/g, '…'], [/(\d)\.(\d)/g, '$1 point $2'], [/(\d):(\d)/g, '$1 $2']] as const) clean = clean.replace(from, to)
  const language = locale === 'en-GB' ? 'en' : 'en-us'
  let out = new Tracked(), at = 0
  for (const part of clean.text.split(PUNCTUATION)) {
    const piece = clean.slice(at, at + part.length); at += part.length
    if (!part) continue
    if (PUNCTUATION.test(part)) { const tidy = piece.replace(/\s+/g, ' '); out.text += tidy.text; out.words.push(...tidy.words); continue }
    if (!/[\p{L}\p{N}]/u.test(part)) { out.add(' ', piece.words[0]!); continue }
    const spoken = (await phonemize(part, language)).join(' '); out.text += spoken; out.words.push(...await attribute(piece, spoken, language))
  }
  for (const [from, to] of [...SHARED, ...(locale === 'en-GB' ? GB : US), [/\s+/g, ' '] as const]) out = out.replace(from, to)
  const first = out.text.search(/\S/); return first < 0 ? { text: '', words: [] } : out.slice(first, out.text.trimEnd().length)
}
export const toPhonemes = async (text: string, locale: 'en-US' | 'en-GB'): Promise<string> => (await phonemes(text, locale)).text
