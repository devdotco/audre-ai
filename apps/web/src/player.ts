// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Plays a book sentence by sentence through one audio element, which is what
 * lets playback continue with the screen locked. A few sentences are fetched
 * ahead; the rest of the book is never generated unless it is reached.
 */
import { readWordHeader, wordTimes, type WordTime } from '../../../packages/tts-contract/src/wav.ts'

export interface PlayerSource { count: number; characters: (n: number) => number; url: (n: number) => string; sectionEnd: (n: number) => number }
export interface PlayerState { sentence: number; playing: boolean; waiting: boolean; error: string | undefined; rate: number; sleepAt: number | 'chapter' | undefined; finished: boolean }

const AHEAD = 3
/** Kokoro reads about this many characters a second. Used only for estimates. */
export const CHARACTERS_PER_SECOND = 15.9
type Clip = { url: string; words: WordTime[] } | null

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

  constructor(source: PlayerSource, sentence: number, rate: number) {
    this.#source = source
    this.state = { sentence: Math.min(sentence, Math.max(0, source.count - 1)), playing: false, waiting: false, error: undefined, rate, sleepAt: undefined, finished: false }
    this.audio.preservesPitch = true
    this.audio.addEventListener('ended', () => this.#ended(), { signal: this.#gone.signal })
    // Fires when headphones are unplugged or another app takes over the sound.
    this.audio.addEventListener('pause', () => { if (!this.audio.ended && this.state.playing && !this.state.waiting) this.#set({ playing: false }) }, { signal: this.#gone.signal })
    this.audio.addEventListener('play', () => { if (!this.state.playing) this.#set({ playing: true }) }, { signal: this.#gone.signal })
  }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener) } }
  snapshot = () => this.state
  #set(change: Partial<PlayerState>) { this.state = { ...this.state, ...change }; this.#listeners.forEach(l => l()) }

  #fetch(n: number): Promise<Clip> {
    let entry = this.#clips.get(n)
    if (!entry) {
      const stop = new AbortController()
      const clip = fetch(this.#source.url(n), { signal: stop.signal }).then(async r => {
        if (r.status === 204) return null
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: { message: string } } | null)?.error?.message ?? 'This passage could not be read aloud.')
        const sound = await r.blob()
        return { url: URL.createObjectURL(sound), words: sound.type === 'audio/wav' ? wordTimes(new Uint8Array(await sound.arrayBuffer())) : readWordHeader(r.headers.get('x-audre-words')) }
      }, (error: unknown) => { throw stop.signal.aborted ? error : new Error('Audre could not be reached, and this passage is not saved on this device. Check your connection, then press play.') })
      clip.catch(() => { if (this.#clips.get(n) === entry) this.#clips.delete(n) })
      this.#clips.set(n, entry = { clip, stop })
    }
    return entry.clip
  }
  #drop(keep: (n: number) => boolean) {
    for (const [n, { clip, stop }] of this.#clips) if (!keep(n)) { this.#clips.delete(n); stop.abort(); clip.then(c => c && URL.revokeObjectURL(c.url), () => {}) }
  }

  async play(sentence = this.state.sentence, offset?: number): Promise<void> {
    const turn = ++this.#turn
    if (sentence === this.#loaded && offset === undefined && this.audio.src && !this.audio.ended) {
      this.#set({ playing: true, error: undefined, finished: false })
      await this.audio.play().catch(() => this.#set({ playing: false })); return
    }
    this.audio.pause()
    this.#set({ sentence, playing: true, waiting: true, error: undefined, finished: false })
    this.#drop(n => n >= sentence - 1 && n <= sentence + AHEAD)
    try {
      let n = sentence, clip: Clip = null
      for (; n < this.#source.count; n++) { clip = await this.#fetch(n); if (turn !== this.#turn) return; if (clip) break }
      if (!clip) { this.#set({ playing: false, waiting: false, finished: true }); return }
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
      for (let i = 1; i <= AHEAD && n + i < this.#source.count; i++) this.#fetch(n + i).catch(() => {})
    } catch (error) {
      if (turn !== this.#turn) return
      const blocked = error instanceof DOMException && error.name === 'NotAllowedError'
      this.#set({ playing: false, waiting: false, error: blocked ? 'Press play to start listening.' : error instanceof Error ? error.message : 'This passage could not be read aloud.' })
    }
  }
  /** The word being spoken, counted within the spoken text. Undefined when this voice does not say when. */
  word(): number | undefined { const t = this.audio.currentTime; return this.#loaded === this.state.sentence ? this.#words.findLast(w => w.start <= t)?.word : undefined }
  #ended() {
    const next = this.#loaded + 1
    if (this.state.sleepAt === 'chapter' && this.#loaded >= this.#sleepSection) { this.sleep(undefined); this.#move(Math.min(next, this.#source.count - 1)); return }
    if (next >= this.#source.count) { this.#loaded = -1; this.#set({ playing: false, finished: true }); return }
    void this.play(next)
  }
  #move(sentence: number) { this.#turn++; this.audio.pause(); this.#loaded = -1; this.#set({ sentence, playing: false, waiting: false }) }
  pause() { this.#turn++; this.#set({ playing: false, waiting: false }); this.audio.pause() }
  toggle() { if (this.state.playing) this.pause(); else void this.play(this.state.finished ? 0 : undefined) }
  goTo(sentence: number) { const n = Math.max(0, Math.min(sentence, this.#source.count - 1)); if (this.state.playing) void this.play(n); else { this.#move(n); this.#set({ finished: false, error: undefined }) } }

  /** Exact inside the current sentence, estimated across the ones not made yet. */
  skip(seconds: number) {
    const estimate = (n: number) => this.#source.characters(n) / CHARACTERS_PER_SECOND + 0.3
    const here = this.#loaded === this.state.sentence, length = here && Number.isFinite(this.audio.duration) ? this.audio.duration : estimate(this.state.sentence)
    let n = this.state.sentence, at = (here ? this.audio.currentTime : 0) + seconds * this.state.rate
    if (here && at >= 0 && at < length) { this.audio.currentTime = at; return }
    if (at < 0) { while (at < 0 && n > 0) at += estimate(--n); at = Math.max(0, at) }
    else { at -= length; n++; while (n < this.#source.count && at > estimate(n)) at -= estimate(n++) }
    n = Math.min(n, this.#source.count - 1)
    if (this.state.playing) void this.play(n, at || undefined); else this.goTo(n)
  }
  setRate(rate: number) { this.audio.defaultPlaybackRate = this.audio.playbackRate = rate; this.#set({ rate }) }
  sleep(value: number | 'chapter' | undefined) {
    clearTimeout(this.#sleepTimer)
    if (typeof value === 'number') this.#sleepTimer = setTimeout(() => { this.pause(); this.#set({ sleepAt: undefined }) }, value * 60_000)
    if (value === 'chapter') this.#sleepSection = this.#source.sectionEnd(this.state.sentence)
    this.#set({ sleepAt: typeof value === 'number' ? Date.now() + value * 60_000 : value })
  }
  /** The voice or reading settings changed, so fetched audio is out of date. */
  refresh() { const { playing, sentence } = this.state; this.#drop(() => false); this.#loaded = -1; if (playing) void this.play(sentence); else this.audio.removeAttribute('src') }
  destroy() { this.#gone.abort(); this.#turn++; clearTimeout(this.#sleepTimer); this.audio.pause(); this.#drop(() => false); this.audio.removeAttribute('src'); this.#listeners.clear() }
}
