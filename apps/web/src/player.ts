// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Plays a book sentence by sentence through one audio element. Over the internet
 * the sentences are joined into one sound (see stream.ts), which is what lets
 * playback continue with the screen of a phone locked. Where the browser cannot
 * do that, and on the computer Audre runs on, each sentence is a sound of its own.
 * A little is fetched ahead; the rest of the book is never generated unless it is reached.
 */
import { CHARACTERS_PER_SECOND } from '../../../packages/document-format/src/segment.ts'
import { readWordHeader, wordTimes, type WordTime } from '../../../packages/tts-contract/src/wav.ts'

import { NAME } from './brand.ts'
import { deviceVoices, hush, say } from './device.ts'
import { canStream, Stream } from './stream.ts'

/** `device` names a voice of this phone or computer, and what it should say. An empty passage is passed over. */
export interface PlayerSource { /** Passages the settings leave out, which are passed over without asking for them. */ leftOut?: (n: number) => boolean; /** Over the internet, an MP3 an eighth of the size is asked for. */ small?: boolean; device?: () => { voice: string; text: (n: number, language: string) => string } | undefined; count: number; characters: (n: number) => number; url: (n: number) => string; sectionEnd: (n: number) => number }
export interface PlayerState { sentence: number; playing: boolean; waiting: boolean; error: string | undefined; rate: number; /** How fast it plays for now, where that is less than `rate`, because the voice is not made as fast as that. */ pace?: number | undefined; sleepAt: number | 'chapter' | undefined; finished: boolean }

const AHEAD = 3
/**
 * Seconds of listening to have ready, so that a slow server or a tunnel is not heard. It begins small and grows while
 * someone listens: what is made counts toward their hours, and who is only looking around should not pay for much.
 */
const FIRST = 30, READY = 120, READY_FAST = 300
/** How a sound that is made more slowly than it is heard lasts: it is played so that this many seconds go by before less than the last few are left. */
const HORIZON = 40, LAST = 25
/**
 * The speed that does not run dry. `supply` is how many seconds of sound come in each second, `left` how many are ready,
 * and `next` how many the sentence has that is being made.
 * It goes up from `now` only when there is a good deal to gain, as each change can be heard. Never slower than speech is, or than was asked for.
 */
export function paceFor(rate: number, supply: number | undefined, left: number, next = 0, now = rate): number {
  if (supply === undefined || rate <= 1) return rate
  // A long sentence must be there before the ones before it end.
  const steady = supply + (left - LAST) / HORIZON, until = next ? (left - 1) / (next / supply) : Infinity
  const best = Math.min(rate, Math.max(1, Math.floor(Math.min(steady, until) * 20) / 20)); return best > now && best < Math.min(rate, now + 0.2) ? now : best
}
/** How long to wait before asking again, in seconds. About two minutes in all, then something is really wrong. */
const AGAIN = [1, 2, 4, 8, 15, 15, 20, 25, 30]
export { CHARACTERS_PER_SECOND }
type Clip = { url: string; words: WordTime[] } | null
type Sound = { blob: Blob; words: WordTime[] } | null
interface Asked { n: number; since: number; stop: AbortController; got?: Sound; came?: number; error?: unknown }

/** One for the whole app. A phone lets the next book start by itself only through sound a person already started. */
let shared: HTMLAudioElement | undefined
export class Player {
  state: PlayerState
  readonly audio = shared ??= new Audio()
  readonly #gone = new AbortController()
  readonly #source: PlayerSource
  readonly #clips = new Map<number, { clip: Promise<Clip>; stop: AbortController }>()
  readonly #listeners = new Set<() => void>()
  #words: WordTime[] = []
  #turn = 0
  #loaded = -1
  #sleepTimer: ReturnType<typeof setTimeout> | undefined
  #sleepSection = -1
  /** Speaking with a voice of this device, and the word it has reached. */
  #aloud = false
  #word: number | undefined
  /** The sentences joined into one sound, and what is on its way to it. */
  #stream: Stream | undefined; #asked: Asked[] = []; #next = 0; #offset: number | undefined; #adding = false; #plain = false
  readonly #said = new Map<number, WordTime[]>()
  /** Sound that came lately, and the time it took, in seconds. What was longer ago counts for less. */
  #came = { sound: 0, time: 0, at: 0 }
  #watch: ReturnType<typeof setInterval> | undefined

  constructor(source: PlayerSource, sentence: number, rate: number) {
    this.#source = source
    this.state = { sentence: Math.min(sentence, Math.max(0, source.count - 1)), playing: false, waiting: false, error: undefined, rate, sleepAt: undefined, finished: false }
    this.audio.preservesPitch = true
    this.audio.addEventListener('ended', () => this.#ended(), { signal: this.#gone.signal })
    // Fires when headphones are unplugged or another app takes over the sound.
    this.audio.addEventListener('pause', () => { if (!this.audio.ended && this.state.playing && (this.#stream || !this.state.waiting)) this.#set({ playing: false, waiting: false }) }, { signal: this.#gone.signal })
    this.audio.addEventListener('play', () => { if (!this.state.playing) this.#set({ playing: true }) }, { signal: this.#gone.signal })
    for (const e of ['timeupdate', 'waiting', 'playing']) this.audio.addEventListener(e, () => { if (this.#stream) { this.#follow(); this.#pump() } }, { signal: this.#gone.signal })
    this.audio.addEventListener('error', () => { if (this.#stream) this.#separate() }, { signal: this.#gone.signal })
  }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener) } }
  snapshot = () => this.state
  #set(change: Partial<PlayerState>) { this.state = { ...this.state, ...change }; this.#listeners.forEach(l => l()) }

  /** `patient` asks again when the connection or the server is gone for a while. */
  async #load(n: number, signal: AbortSignal, patient = false): Promise<Sound> {
    for (let tries = 0; ; tries++) {
      // Someone who is looking is told at once that there is no connection.
      const last = !patient || tries >= AGAIN.length || (!navigator.onLine && document.visibilityState === 'visible')
      let r: Response | undefined
      try {
        r = await fetch(this.#source.url(n), { signal, ...(this.#source.small ? { headers: { accept: 'audio/mpeg' } } : {}) })
        if (r.status === 204) return null
        if (r.ok) { const blob = await r.blob(); return { blob, words: blob.type === 'audio/wav' ? wordTimes(new Uint8Array(await blob.arrayBuffer())) : readWordHeader(r.headers.get('x-audre-words')) } }
      } catch (error) { if (signal.aborted) throw error; if (last) throw new Error(`${NAME} could not be reached, and this passage is not saved on this device. Check your connection, then press play.`) }
      if (r && !r.ok && (last || (r.status < 500 && r.status !== 429))) throw new Error(((await r.json().catch(() => null)) as { error?: { message: string } } | null)?.error?.message ?? 'This passage could not be read aloud.')
      await new Promise<void>(done => { const t = setTimeout(done, AGAIN[tries]! * 1000); signal.addEventListener('abort', () => { clearTimeout(t); done() }, { once: true }) }); signal.throwIfAborted()
    }
  }
  #fetch(n: number): Promise<Clip> {
    let entry = this.#clips.get(n)
    if (!entry) {
      const stop = new AbortController()
      const clip = this.#load(n, stop.signal).then(s => s && { url: URL.createObjectURL(s.blob), words: s.words })
      clip.catch(() => { if (this.#clips.get(n) === entry) this.#clips.delete(n) })
      this.#clips.set(n, entry = { clip, stop })
    }
    return entry.clip
  }
  #drop(keep: (n: number) => boolean) {
    for (const [n, { clip, stop }] of this.#clips) if (!keep(n)) { this.#clips.delete(n); stop.abort(); clip.then(c => c && URL.revokeObjectURL(c.url), () => {}) }
  }

  /** The nearest passage that is read, in one direction. `count` or -1 when there is none. */
  #heard(n: number, by: 1 | -1): number { while (n >= 0 && n < this.#source.count && this.#source.leftOut?.(n)) n += by; return n }
  #seconds(n: number): number { return this.#source.leftOut?.(n) ? 0 : this.#source.characters(n) / CHARACTERS_PER_SECOND + 0.3 }

  /** Plays from a sentence in the joined sound, or begins a new one there. */
  async #flow(turn: number, sentence: number, offset: number | undefined): Promise<void> {
    const piece = this.#stream?.of(sentence)
    if (piece) {
      const at = this.audio.currentTime, goesOn = offset === undefined && sentence === this.#loaded && at >= piece.start && at < piece.end
      if (!goesOn) this.audio.currentTime = offset === undefined ? piece.start : offset < 0 ? Math.max(piece.start, piece.end + offset) : piece.start + Math.min(offset, Math.max(0, piece.end - piece.start - 0.05))
    } else {
      this.#leave(); const s = this.#stream = new Stream(this.audio); this.#next = sentence; this.#offset = offset
      this.audio.src = s.url; this.#keepPace()
    }
    this.#loaded = sentence; this.#set({ sentence, playing: true, waiting: !piece, error: undefined, finished: false }); this.#guard(); this.#pump()
    // Asked for at once, while the press that caused it still counts.
    try { await this.audio.play() } catch (e) {
      if (turn !== this.#turn || !this.#stream || (e instanceof DOMException && e.name === 'AbortError')) return
      if (e instanceof DOMException && e.name === 'NotAllowedError') this.#set({ playing: false, waiting: false, error: 'Press play to start listening.' }); else this.#separate()
    }
  }
  /** Keeps enough on its way, and adds what has come in the order of the book. */
  #pump(): void {
    const s = this.#stream; if (!s || s.closed) return
    const at = this.audio.currentTime, left = s.end - at, far = Math.min(this.state.rate > 1 ? READY_FAST : READY, FIRST + at) * Math.max(1, this.state.rate)
    let ahead = left + this.#asked.reduce((n, a) => n + this.#seconds(a.n), 0)
    while (this.#asked.length < 3 && ahead < far && (this.#next = this.#heard(this.#next, 1)) < this.#source.count) {
      const mine: Asked = { n: this.#next++, since: performance.now(), stop: new AbortController() }; this.#asked.push(mine); ahead += this.#seconds(mine.n)
      this.#load(mine.n, mine.stop.signal, s.pieces.length > 0).then(got => { mine.got = got; mine.came = performance.now() }, error => { mine.error = error }).finally(() => { if (this.#stream === s) this.#pump() })
    }
    if (this.#adding) return
    const first = this.#asked[0]
    if (first?.got !== undefined) { this.#asked.shift(); void this.#put(s, first.n, first.got, first) }
    // What is ready is still heard to its end before anything is said about what is missing.
    else if (first?.error !== undefined) { if (left < 0.4) { const text = first.error instanceof Error ? first.error.message : 'This passage could not be read aloud.'; this.#leave(); this.#turn++; this.#loaded = -1; this.#set({ sentence: first.n, playing: false, waiting: false, error: text }) } }
    else if (!first && this.#next >= this.#source.count) { if (s.pieces.length) void s.finish(); else { this.#leave(); this.#finish() } }
    // The sound must not stop, or a locked phone puts the page to sleep.
    else if (this.state.playing && s.pieces.length && left < 1.2) void this.#put(s, -1, undefined)
  }
  async #put(s: Stream, n: number, sound: Sound | undefined, asked?: Asked): Promise<void> {
    if (sound === null) { this.#pump(); return }
    if (sound && sound.blob.type !== 'audio/mpeg') { this.#separate(); return }
    this.#adding = true
    try {
      if (sound) this.#said.set(n, sound.words)
      const began = !s.pieces.length, piece = await s.add(sound && new Uint8Array(await sound.blob.arrayBuffer()), n)
      if (s !== this.#stream) return
      if (piece && began && this.#offset) { const o = this.#offset; this.audio.currentTime = o < 0 ? Math.max(piece.start, piece.end + o) : Math.min(piece.start + o, piece.end - 0.05) }
      if (began) this.#offset = undefined
      if (piece && asked?.came) { const c = this.#came, time = Math.max(0, asked.came - Math.max(asked.since, c.at)) / 1000; this.#came = { sound: c.sound * 0.8 + piece.end - piece.start, time: c.time * 0.8 + time, at: asked.came } }
      if (piece) this.#keepPace()
    } catch { if (s === this.#stream) { this.#adding = false; this.#separate() } return } finally { if (s === this.#stream) this.#adding = false }
    this.#follow(); this.#pump()
  }
  /** Plays a little slower rather than stop, when the voice is made more slowly than it is heard. */
  #keepPace(): void {
    const s = this.#stream, { sound, time } = this.#came, all = this.#next >= this.#source.count && !this.#asked.length
    const pace = s && !all && time > 0 ? paceFor(this.state.rate, sound / time, s.end - this.audio.currentTime, this.#asked[0] && this.#seconds(this.#asked[0].n), this.state.pace) : this.state.rate
    if (this.audio.playbackRate !== pace) this.audio.defaultPlaybackRate = this.audio.playbackRate = pace
    const shown = pace < this.state.rate ? pace : undefined; if (shown !== this.state.pace) this.#set({ pace: shown })
  }
  /** Where in the book the sound is now. */
  #follow(): void {
    const s = this.#stream, piece = s?.at(this.audio.currentTime); if (!s || !piece || !this.state.playing) return
    if (piece.sentence < 0 || this.audio.currentTime >= s.end - 0.02) { if (!this.state.waiting && !this.audio.ended && !(this.#next >= this.#source.count && !this.#asked.length)) this.#set({ waiting: true }); if (piece.sentence < 0) return }
    else if (this.state.waiting) this.#set({ waiting: false })
    if (piece.sentence === this.#loaded) return
    if (this.state.sleepAt === 'chapter' && piece.sentence > this.#sleepSection) { this.sleep(undefined); this.#move(piece.sentence); this.audio.currentTime = piece.start; return }
    this.#loaded = piece.sentence; this.#set({ sentence: piece.sentence }); this.#keepPace(); void s.forget(this.audio.currentTime - 90).catch(() => {})
    if (this.#said.size > 400) for (const n of this.#said.keys()) if (!s.of(n)) this.#said.delete(n)
  }
  /** If the joined sound will not play, although there is some, each sentence becomes a sound of its own again. */
  #guard(): void {
    clearInterval(this.#watch); let last = -1, still = 0
    this.#watch = setInterval(() => {
      const s = this.#stream, at = this.audio.currentTime; if (!s) { clearInterval(this.#watch); return }
      still = this.state.playing && !this.audio.paused && s.end - at > 1 && at === last ? still + 1 : 0; last = at
      if (still >= 3) this.#separate(); else this.#pump()
    }, 2000)
  }
  #separate(): void { const { playing, sentence } = this.state; this.#plain = true; this.#leave(); this.#loaded = -1; if (playing) void this.play(sentence) }
  /** Lets go of the joined sound and of what was on its way to it. */
  #leave(): void { clearInterval(this.#watch); const s = this.#stream; this.#stream = undefined; this.#adding = false; for (const a of this.#asked.splice(0)) a.stop.abort(); this.#said.clear(); s?.close(); if (this.state.pace) this.#set({ pace: undefined }) }

  #finish() { this.#aloud = false; this.#loaded = -1; this.#set({ sentence: Math.max(0, this.#source.count - 1), playing: false, waiting: false, finished: true }) }

  async play(sentence = this.state.sentence, offset?: number): Promise<void> {
    const asked = sentence; sentence = this.#heard(sentence, 1); if (sentence !== asked) offset = undefined
    if (sentence >= this.#source.count) { this.#turn++; this.#quiet(); this.audio.pause(); this.#finish(); return }
    const turn = ++this.#turn, device = this.#source.device?.()
    if (device) return this.#speak(turn, sentence, device)
    if (this.#source.small && !this.#plain && canStream()) return this.#flow(turn, sentence, offset)
    if (sentence === this.#loaded && offset === undefined && this.audio.src && !this.audio.ended) {
      this.#set({ playing: true, error: undefined, finished: false })
      await this.audio.play().catch(() => this.#set({ playing: false })); return
    }
    this.audio.pause()
    this.#set({ sentence, playing: true, waiting: true, error: undefined, finished: false })
    this.#drop(n => n >= sentence - 1 && n <= sentence + AHEAD)
    try {
      let n = sentence, clip: Clip = null
      for (; n < this.#source.count; n = this.#heard(n + 1, 1)) { clip = await this.#fetch(n); if (turn !== this.#turn) return; if (clip) break }
      if (!clip) { this.#finish(); return }
      this.audio.src = clip.url; this.#loaded = n; this.#words = clip.words
      this.audio.defaultPlaybackRate = this.audio.playbackRate = this.state.rate
      if (offset) {
        await new Promise(r => { this.audio.addEventListener('loadedmetadata', r, { once: true }); this.audio.addEventListener('error', r, { once: true }) })
        if (turn !== this.#turn) return
        this.audio.currentTime = offset < 0 ? Math.max(0, this.audio.duration + offset) : Math.min(offset, Math.max(0, this.audio.duration - 0.05))
      }
      this.#set({ sentence: n, waiting: false })
      await this.audio.play()
      // Queue what comes next only after this sentence is underway, so it is never delayed.
      for (let i = 1, next = this.#heard(n + 1, 1); i <= AHEAD && next < this.#source.count; i++, next = this.#heard(next + 1, 1)) this.#fetch(next).catch(() => {})
    } catch (error) {
      if (turn !== this.#turn) return
      const blocked = error instanceof DOMException && error.name === 'NotAllowedError'
      this.#set({ playing: false, waiting: false, error: blocked ? 'Press play to start listening.' : error instanceof Error ? error.message : 'This passage could not be read aloud.' })
    }
  }
  async #speak(turn: number, sentence: number, { voice: uri, text }: NonNullable<ReturnType<NonNullable<PlayerSource['device']>>>): Promise<void> {
    this.audio.pause(); hush(); this.#leave(); this.#drop(() => false); this.#loaded = -1; this.#aloud = true
    this.#set({ sentence, playing: true, waiting: true, error: undefined, finished: false })
    try {
      const voice = (await deviceVoices()).find(v => v.voiceURI === uri); if (turn !== this.#turn) return
      if (!voice) throw new Error('The voice you chose is not on this device any more. Choose another voice.')
      for (let n = sentence; n < this.#source.count; n++) {
        const words = text(n, voice.lang); if (!words) continue
        this.#word = undefined; this.#set({ sentence: n, waiting: false })
        const said = await say(voice, words, this.state.rate, w => { this.#word = w }); if (turn !== this.#turn) return
        // Something else took over the voice, such as a sample.
        if (!said) { this.#aloud = false; this.#set({ playing: false }); return }
        if (this.state.sleepAt === 'chapter' && this.#heard(n + 1, 1) > this.#sleepSection) { this.sleep(undefined); this.#move(Math.min(n + 1, this.#source.count - 1)); return }
      }
      this.#finish()
    } catch (e) { if (turn === this.#turn) { this.#aloud = false; this.#set({ playing: false, waiting: false, error: e instanceof Error && e.message ? e.message : undefined }) } }
  }
  #quiet() { if (this.#aloud) { this.#aloud = false; hush() } }
  /** The word being spoken, counted within the spoken text. Undefined when this voice does not say when. */
  word(): number | undefined { if (this.#aloud) return this.#word; if (this.#stream) { this.#follow(); const p = this.#stream.at(this.audio.currentTime), at = this.audio.currentTime - (p?.start ?? 0); return p && p.sentence === this.state.sentence ? this.#said.get(p.sentence)?.findLast(w => w.start <= at)?.word : undefined } const t = this.audio.currentTime; return this.#loaded === this.state.sentence ? this.#words.findLast(w => w.start <= t)?.word : undefined }
  #ended() {
    if (this.#stream) { this.#leave(); this.#finish(); return }
    const next = this.#loaded + 1
    if (this.state.sleepAt === 'chapter' && this.#heard(next, 1) > this.#sleepSection) { this.sleep(undefined); this.#move(Math.min(next, this.#source.count - 1)); return }
    if (next >= this.#source.count) { this.#loaded = -1; this.#set({ playing: false, finished: true }); return }
    void this.play(next)
  }
  #move(sentence: number) { this.#turn++; this.#quiet(); this.audio.pause(); this.#loaded = -1; this.#set({ sentence, playing: false, waiting: false }) }
  pause() { this.#turn++; this.#quiet(); this.#set({ playing: false, waiting: false }); this.audio.pause() }
  toggle() { if (this.state.playing) this.pause(); else void this.play(this.state.finished ? 0 : undefined) }
  goTo(sentence: number) { const n = Math.max(0, Math.min(sentence, this.#source.count - 1)); if (this.state.playing) void this.play(n); else { this.#move(n); this.#set({ finished: false, error: undefined }) } }

  /** The passage before or after this one, going past any that are not read. */
  step(by: 1 | -1) { const n = this.#heard(this.state.sentence + by, by); if (n >= 0 && n < this.#source.count) this.goTo(n) }

  /** Exact inside the current sentence, estimated across the ones not made yet. */
  skip(seconds: number) {
    const estimate = (n: number) => this.#seconds(n), s = this.#stream
    if (s && this.#loaded === this.state.sentence) {
      const to = this.audio.currentTime + seconds * this.state.rate, there = to >= s.begin && to < s.end - 0.1 ? s.at(to) : undefined
      if (there && there.sentence >= 0) { this.audio.currentTime = to; this.#loaded = there.sentence; this.#set({ sentence: there.sentence }); return }
    }
    const piece = s?.of(this.state.sentence), here = this.#loaded === this.state.sentence && (!s || !!piece), length = piece ? piece.end - piece.start : here && Number.isFinite(this.audio.duration) ? this.audio.duration : estimate(this.state.sentence)
    let n = this.state.sentence, at = (here ? this.audio.currentTime - (piece?.start ?? 0) : 0) + seconds * this.state.rate
    if (here && at >= 0 && at < length) { this.audio.currentTime = at + (piece?.start ?? 0); return }
    if (at < 0) { while (at < 0 && n > 0) at += estimate(--n); at = Math.max(0, at); if (this.#heard(n, -1) < 0) n = this.#heard(0, 1) }
    else { at -= length; n++; while (n < this.#source.count && at >= estimate(n)) at -= estimate(n++) }
    if (n >= this.#source.count) { n = Math.max(0, this.#heard(this.#source.count - 1, -1)); at = 0 }
    if (this.state.playing) void this.play(n, at || undefined); else this.goTo(n)
  }
  setRate(rate: number) { this.#set({ rate }); if (this.#stream) this.#keepPace(); else this.audio.defaultPlaybackRate = this.audio.playbackRate = rate; if (this.#aloud && this.state.playing) void this.play() }
  sleep(value: number | 'chapter' | undefined) {
    clearTimeout(this.#sleepTimer)
    if (typeof value === 'number') this.#sleepTimer = setTimeout(() => { this.pause(); this.#set({ sleepAt: undefined }) }, value * 60_000)
    if (value === 'chapter') this.#sleepSection = this.#source.sectionEnd(this.state.sentence)
    this.#set({ sleepAt: typeof value === 'number' ? Date.now() + value * 60_000 : value })
  }
  /** The voice or reading settings changed, so fetched audio is out of date. */
  refresh() { const { playing, sentence } = this.state; this.#came = { sound: 0, time: 0, at: 0 }; this.#quiet(); this.audio.pause(); this.#leave(); this.#drop(() => false); this.#loaded = -1; if (playing) void this.play(sentence); else this.audio.removeAttribute('src') }
  destroy() { this.#gone.abort(); this.#turn++; this.#quiet(); clearTimeout(this.#sleepTimer); this.audio.pause(); this.#leave(); this.#drop(() => false); this.audio.removeAttribute('src'); this.#listeners.clear() }
}
