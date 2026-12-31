// SPDX-License-Identifier: AGPL-3.0-only
import { headingNumeral, spokenEnglish } from './english.ts'
import { sayRow } from './tables.ts'

/**
 * Speech text is derived, never stored over the original. Bump the version
 * whenever output can change: it is part of the audio cache key.
 */
export const NORMALIZER_VERSION = 1

export interface SpeechOptions {
  /** Drop "[12]" style reference markers. */
  skipCitations?: boolean
  skipUrls?: boolean
  /** Whole-word replacements the reader chose, such as names. */
  pronunciations?: { from: string; to: string }[]
}

const TITLES: [RegExp, string][] = [
  [/\bMr\./g, 'Mister'], [/\bMrs\./g, 'Missus'], [/\bMs\./g, 'Miz'], [/\bDr\.(?=\s+[A-Z])/g, 'Doctor'],
  [/\bProf\./g, 'Professor'], [/\bvs\./g, 'versus'], [/\be\.g\./gi, 'for example'], [/\bi\.e\./gi, 'that is'],
  [/\betc\./g, 'etcetera'], [/\bNo\.\s*(?=\d)/g, 'number '], [/\bpp\.\s*(?=\d)/g, 'pages '], [/\bp\.\s*(?=\d)/g, 'page '],
  [/\bFig\.\s*(?=\d)/g, 'figure '], [/\bSt\.(?=\s+[A-Z])/g, 'Saint'],
]
const CURRENCY: Record<string, [string, string, string, string]> = {
  $: ['dollar', 'dollars', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '€': ['euro', 'euros', 'cent', 'cents'],
}

/** "Chapter I" above the title of the chapter. */
const NUMBER_LINE = /^((?:(?:chapter|part|book|section|act|scene|canto|letter|volume|no\.?)\s+)?(?:[ivxlc]{1,8}|\d{1,3}|(?:twenty|thirty|forty|fifty)?[\s-]?(?:one|two|three|four|five|six|seven|eight|nine)|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty))[.:]?\n+/iu
/** Table cells are divided by lines on the page, and by pauses aloud. `names` are those of its columns. The number of a chapter can stand alone in a heading. */
export const readable = (text: string, kind: string, names?: string): string => kind === 'table' ? sayRow(text, names) : kind === 'heading' ? headingNumeral(text.replace(NUMBER_LINE, '$1, ')) : text

const HIGH = '⁰¹²³⁴⁵⁶⁷⁸⁹'
/** Digits as a power: "10" and "-6" make "10⁻⁶". */
export const power = (n: string): string => n.replace(/\d/g, d => HIGH[+d]!).replace(/[-−–]/g, '⁻')

/** "*This*" in typed text. A star after a word leads to a note, and would be read out as "asterisk". "A*" keeps its star. */
const STARRED = /(?<![\p{L}\p{N}*])\*{1,3}(?=[^\s*])([^*\n]{1,200}?)(?<=[^\s*])\*{1,3}(?![\p{L}\p{N}*])/gu
/** Text as it should be spoken. English rules run only for English. */
export function speechText(original: string, language = 'en', options: SpeechOptions = {}): string {
  let text = original.normalize('NFC').replace(/\u00AD/g, '').replace(/[\u200B\u2060\uFEFF\uFFFD]/g, '').replace(/\s?(?:\.\s?){5,}(?=[\p{L}\p{N}])/gu, ', ').replace(/[\uFB00-\uFB06]/g, l => l.normalize('NFKC')).replace(STARRED, '$1').replace(/(?<=\p{L}{2}|[.,;:!?"”’)])\*+(?![\p{L}\p{N}])|(?<![\p{L}\p{N}*]\s?)\*+(?=[\p{L}"“‘])/gu, '')
  if (options.skipCitations) text = text.replace(/\s?\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '')
  if (options.skipUrls) text = text.replace(/https?:\/\/\S+/gi, m => /[.,;:!?)]$/.test(m) ? m.at(-1)! : '')
  for (const { from, to } of options.pronunciations ?? []) {
    if (!from.trim()) continue
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), () => to)
  }
  if (language.toLowerCase().startsWith('en')) {
    for (const [pattern, spoken] of TITLES) text = text.replace(pattern, spoken)
    text = spokenEnglish(text)
    // "$1.2 million" keeps its scale word ahead of the currency.
    text = text.replace(/([$£€])(\d[\d,]*(?:\.\d+)?)\s+(hundred|thousand|million|billion|trillion)\b/gi,
      (_, sign: string, amount: string, scale: string) => `${amount} ${scale} ${CURRENCY[sign]![1]}`)
    // A comma after an amount belongs to the sentence.
    text = text.replace(/([$£€])(\d+(?:,\d+)*)(?:\.(\d{2}))?(?!,?[\d.]*\d)/g, (_, sign: string, whole: string, part?: string) => {
      const [one, many, centOne, centMany] = CURRENCY[sign]!
      const major = `${whole} ${whole === '1' ? one : many}`
      return part && +part ? `${major} and ${+part} ${+part === 1 ? centOne : centMany}` : major
    })
    text = text.replace(/(?<=[\p{L}\p{N})\]}|])(⁻?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu, (_, minus: string, digits: string) => {
      const n = [...digits].map(d => HIGH.indexOf(d)).join('')
      return !minus && n === '2' ? ' squared' : !minus && n === '3' ? ' cubed' : ` to the power of ${minus && 'minus '}${n}`
    })
    text = text.replace(/(\d)\s*%/g, '$1 percent').replace(/\s&\s/g, ' and ')
    text = text.replace(/\b(1[1-9]|20)(\d{2})\s?[–-]\s?(1[1-9]|20)(\d{2})\b/g, '$1$2 to $3$4')
    text = text.replace(/(\d)\s?–\s?(\d)/g, '$1 to $2')
    // "1984" is a year far more often than a count, and either reading is fine.
    text = text.replace(/(?<![\d.,:$£€#-])1([1-9])(\d{2})(?![\d:%-]|[.,]\d|\s(?:dollars?|pounds?|euros?|percent|cents?)\b)/g, (_, century: string, rest: string) =>
      `1${century} ${rest === '00' ? 'hundred' : rest[0] === '0' ? `oh ${rest[1]}` : rest}`)
    // Thousands separators otherwise read as pauses.
    text = text.replace(/\d{1,3}(?:,\d{3})+(?!\d)/g, m => m.replaceAll(',', ''))
  }
  return text.replace(/\s+/g, ' ').trim()
}

/** False for "* * *", rules and lone punctuation, which have no sound. */
export const isSpeakable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)
