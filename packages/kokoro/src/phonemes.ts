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

/** eSpeak drops punctuation, which carries the phrasing, so it is put back. */
export async function toPhonemes(text: string, locale: 'en-US' | 'en-GB'): Promise<string> {
  const clean = text
    .replace(/[‘’]/g, "'").replace(/«/g, '“').replace(/»/g, '”').replace(/\s[-–]\s|--+/g, ' — ')
    .replace(/[[{]/g, '(').replace(/[\]}]/g, ')').replace(/\.{3,}/g, '…')
  const language = locale === 'en-GB' ? 'en' : 'en-us'
  let out = ''
  // Decimal points, thousands and clock times are not phrase breaks.
  for (const part of clean.replace(/(\d)\.(\d)/g, '$1 point $2').replace(/(\d):(\d)/g, '$1 $2').split(PUNCTUATION)) {
    if (!part) continue
    if (PUNCTUATION.test(part)) { out += part.replace(/\s+/g, ' '); continue }
    if (!/[\p{L}\p{N}]/u.test(part)) { out += ' '; continue }
    out += (await phonemize(part, language)).join(' ')
  }
  for (const [from, to] of [...SHARED, ...(locale === 'en-GB' ? GB : US)]) out = out.replace(from, to)
  return out.replace(/\s+/g, ' ').trim()
}
