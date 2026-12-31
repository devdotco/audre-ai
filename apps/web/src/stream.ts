// SPDX-License-Identifier: AGPL-3.0-only
/**
 * One sound without an end, to which sentences are added while it plays.
 *
 * A phone with its screen locked lets a page go on only while it plays something. Chrome on Android takes a sound of
 * less than five seconds for a signal and not for something to listen to, and an iPhone may refuse to begin another file.
 * So nothing may end between two sentences, and nothing may be silent for want of the next one: until it comes,
 * silence is added.
 */
interface Source extends EventTarget { readyState: string; addSourceBuffer(type: string): SourceBuffer; endOfStream(): void; duration: number }
type Maker = { new (): Source; isTypeSupported(type: string): boolean }
const TYPE = 'audio/mpeg'
const maker = (): Maker | undefined => { const g = globalThis as unknown as Record<string, Maker | undefined>; return [g['ManagedMediaSource'], g['MediaSource']].find(m => m?.isTypeSupported(TYPE)) }
export const canStream = (): boolean => !!maker()

export interface Piece { sentence: number; start: number; end: number }

const BITRATES = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]] as const
const RATES = [44100, 48000, 32000]
/** Silence in the same form as an MP3 that is already playing, about half a second of it: frames that say they hold nothing. */
export function silenceLike(mp3: Uint8Array): Uint8Array | undefined {
  let at = 0
  // A label can come first.
  if (mp3[0] === 0x49 && mp3[1] === 0x44 && mp3[2] === 0x33) at = 10 + ((mp3[6]! & 127) << 21 | (mp3[7]! & 127) << 14 | (mp3[8]! & 127) << 7 | mp3[9]! & 127)
  const [a, b, c, d] = mp3.subarray(at, at + 4); if (a !== 0xff || b === undefined || (b & 0xe6) !== 0xe2 || c === undefined || d === undefined) return undefined
  const version = b >> 3 & 3, half = version !== 3, rate = (RATES[c >> 2 & 3] ?? 0) / (version === 3 ? 1 : version === 2 ? 2 : 4), kbps = BITRATES[half ? 1 : 0][c >> 4]
  if (!rate || !kbps || version === 1) return undefined
  const length = Math.floor((half ? 72 : 144) * kbps * 1000 / rate), frames = Math.ceil(0.5 * rate / (half ? 576 : 1152)), out = new Uint8Array(length * frames)
  // No checksum and no padding, and every count of what follows is zero.
  for (let i = 0; i < frames; i++) out.set([0xff, b | 1, c & ~2, d], i * length)
  return out
}

export class Stream {
  readonly url: string
  /** What was added, in order. The last word on where in the book the sound is. */
  readonly pieces: Piece[] = []
  readonly #source: Source; readonly #ready: Promise<SourceBuffer>
  #buffer: SourceBuffer | undefined; #line: Promise<unknown> = Promise.resolve(); #quiet: Uint8Array | undefined; #closed = false

  constructor(audio: HTMLAudioElement) {
    const Made = maker()!; this.#source = new Made(); this.url = URL.createObjectURL(this.#source as unknown as Blob)
    this.#ready = new Promise((resolve, reject) => this.#source.addEventListener('sourceopen', () => {
      try { const b = this.#buffer = this.#source.addSourceBuffer(TYPE); b.mode = 'sequence'; resolve(b) } catch (e) { reject(e) }
    }, { once: true })); this.#ready.catch(() => {})
    // An iPhone gives this kind of sound only to pages that do without AirPlay for it.
    if ('ManagedMediaSource' in globalThis) audio.disableRemotePlayback = true
  }
  get closed(): boolean { return this.#closed }
  /** Where the sound that was added ends, in seconds. */
  get end(): number { const r = this.#buffer?.buffered; return r?.length ? r.end(r.length - 1) : 0 }
  /** Where the sound that is still here begins. */
  get begin(): number { const r = this.#buffer?.buffered; return r?.length ? r.start(0) : 0 }
  at(time: number): Piece | undefined { return this.pieces.findLast(p => p.start <= time + 0.01) }
  /** The place of a sentence, if it can still be played. */
  of(sentence: number): Piece | undefined { const p = this.pieces.find(p => p.sentence === sentence); return p && p.start >= this.begin - 0.05 ? p : undefined }

  #change(act: (b: SourceBuffer) => void): Promise<void> {
    const mine = this.#line.then(async () => {
      const b = await this.#ready; if (this.#closed) return
      await new Promise<void>((resolve, reject) => {
        const done = (e: Event) => { b.removeEventListener('updateend', done); b.removeEventListener('error', done); if (e.type === 'error') reject(new Error('This sound could not be added.')); else resolve() }
        b.addEventListener('updateend', done); b.addEventListener('error', done)
        try { act(b); if (!b.updating) b.dispatchEvent(new Event('updateend')) } catch (e) { b.removeEventListener('updateend', done); b.removeEventListener('error', done); reject(e) }
      })
    })
    this.#line = mine.catch(() => {}); return mine
  }
  /** Adds a sentence, or silence when there is none to add yet. */
  async add(mp3: Uint8Array | undefined, sentence: number): Promise<Piece | undefined> {
    if (mp3) this.#quiet ??= silenceLike(mp3)
    const data = mp3 ?? this.#quiet; if (!data) return
    let start = 0; await this.#change(b => { start = this.end; b.appendBuffer(data as Uint8Array<ArrayBuffer>) }); if (this.#closed) return
    const piece = { sentence: mp3 ? sentence : -1, start, end: this.end }; this.pieces.push(piece); return piece
  }
  /** Lets go of what was played long ago. */
  async forget(before: number): Promise<void> { if (this.begin < before - 30) { await this.#change(b => b.remove(0, before)); const first = this.pieces.findIndex(p => p.end > this.begin); this.pieces.splice(0, Math.max(0, first)) } }
  /** Nothing comes after this. */
  async finish(): Promise<void> { await this.#line; if (!this.#closed && this.#source.readyState === 'open') this.#source.endOfStream() }
  close(): void { this.#closed = true; URL.revokeObjectURL(this.url) }
}
