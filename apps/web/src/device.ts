// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The voices a phone or computer already has, spoken by the browser. Nothing is made or sent by Audre.
 * The choice is kept on this device only, because another one may not have the same voice.
 */
import { isSpeakable, readable, speechText, type SpeechOptions } from '../../../packages/document-format/src/normalize.ts'

const KEY = 'audre.device', heard = new Set<() => void>()
const synth = (): SpeechSynthesis | undefined => 'speechSynthesis' in window ? window.speechSynthesis : undefined
export const chosenHere = (): string => localStorage.getItem(KEY) ?? ''
export const chooseHere = (voice: string): void => { if (voice) localStorage.setItem(KEY, voice); else localStorage.removeItem(KEY); heard.forEach(f => f()) }
export const subscribeHere = (f: () => void) => { heard.add(f); return () => { heard.delete(f) } }

/** Some browsers also list voices that send the text to their maker. Those are left out. */
const local = () => (synth()?.getVoices() ?? []).filter(v => v.localService)
/** Browsers may load the list late, and some never say when. */
export async function deviceVoices(wait = 1500): Promise<SpeechSynthesisVoice[]> {
  const s = synth(); if (!s) return []
  for (const until = Date.now() + wait; !local().length && Date.now() < until;) await new Promise<void>(r => { const t = setTimeout(done, 200); function done() { clearTimeout(t); s!.removeEventListener('voiceschanged', done); r() } s.addEventListener('voiceschanged', done) })
  return local()
}
/** Some systems add the language to the name, which is shown beside it anyway. */
export const shortName = (name: string): string => name.replace(/\s*\(.*$/, '') || name
export const deviceVoiceName = (uri: string): string => shortName(local().find(v => v.voiceURI === uri)?.name ?? 'This device’s voice')
export const deviceLanguage = (uri: string): string | undefined => local().find(v => v.voiceURI === uri)?.lang
export const languageName = (tag: string): string => { try { return new Intl.DisplayNames([navigator.language, 'en'], { type: 'language' }).of(tag.replace('_', '-')) ?? tag } catch { return tag } }

export interface Passage { text: string; kind: string; reference?: boolean; /** A small table, which is read aloud anyway. */ brief?: boolean | undefined; /** Of the columns of its table. */ names?: string | undefined }
export interface Reading extends SpeechOptions { readTables: boolean; readCode: boolean; skipReferences: boolean; skipNotes: boolean; skipFormulas: boolean }
/** Passages the settings leave out. The player goes past these without asking for each one. */
export const leftOut = ({ kind, reference, brief }: Omit<Passage, 'text'>, o: Reading): boolean => (!!reference && o.skipReferences) || (kind === 'note' && o.skipNotes) || (kind === 'formula' && o.skipFormulas) || (kind === 'table' && !brief && !o.readTables) || (kind === 'code' && !o.readCode)
/** What to say, or nothing for a rule, a picture, or anything the reader leaves out. The rules for English are used only with an English voice. */
export const toSay = (passage: Passage, language: string, options: Reading): string => {
  if (leftOut(passage, options)) return ''
  const { text, kind, names } = passage
  const said = speechText(readable(text, kind, names), language, options); return isSpeakable(said) ? said : ''
}

/** Kept here, because some browsers forget what they are saying when nothing else holds on to it. */
let speaking: SpeechSynthesisUtterance | undefined
export function hush(): void { if (speaking) { speaking = undefined; synth()?.cancel() } }
/** Settles when the passage has been said, and says which word it has reached. A newer passage or `hush` ends it with false. */
export async function say(voice: SpeechSynthesisVoice, text: string, rate: number, onWord?: (word: number) => void): Promise<boolean> {
  const s = synth()!; hush()
  const u = speaking = new SpeechSynthesisUtterance(text); u.voice = voice; u.lang = voice.lang; u.rate = rate
  // Without a moment's rest, some browsers drop what is said straight after a stop.
  await new Promise(r => setTimeout(r, 30)); if (speaking !== u) return false
  return new Promise((resolve, reject) => {
    u.onboundary = e => { if (e.name === 'word' && speaking === u) onWord?.(text.slice(0, e.charIndex).match(/\s+/g)?.length ?? 0) }
    u.onend = () => { const mine = speaking === u; if (mine) speaking = undefined; resolve(mine) }
    u.onerror = e => {
      const mine = speaking === u; if (mine) speaking = undefined
      if (!mine) resolve(false); else reject(new Error(e.error === 'not-allowed' ? 'Press play to start listening.' : e.error === 'interrupted' || e.error === 'canceled' ? '' : 'This device could not speak this passage. Try again, or choose another voice.'))
    }
    s.resume(); s.speak(u)
  })
}
