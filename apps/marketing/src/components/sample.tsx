// SPDX-License-Identifier: AGPL-3.0-only
'use client'
import { useEffect, useRef, useState } from 'react'
import data from '../samples.json'

const time = (s: number) => `0:${String(Math.floor(s)).padStart(2, '0')}`
/** Real audio from Audre's own engine, with the sentence times it reported. */
export function Sample({ large = false }: { large?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null), [index, setIndex] = useState(0), [playing, setPlaying] = useState(false), [at, setAt] = useState(0), [failed, setFailed] = useState(false), resume = useRef<number | undefined>(undefined)
  const voice = data.voices[index]!, started = at > 0 || playing, sentence = started ? Math.max(0, voice.marks.findLastIndex(m => at >= m[0]!)) : -1
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => { if (audio.current) setAt(audio.current.currentTime); frame = requestAnimationFrame(tick) }
    tick(); return () => cancelAnimationFrame(frame)
  }, [playing])
  const play = () => { setFailed(false); void audio.current!.play().catch((e: Error) => { if (e.name !== 'AbortError') setFailed(true) }) }
  const seek = (to: number) => { audio.current!.currentTime = to; setAt(to) }
  // A new voice carries on from the same sentence.
  const choose = (i: number) => { resume.current = data.voices[i]!.marks[Math.max(0, sentence)]![0]!; setIndex(i); setAt(resume.current); setPlaying(true) }
  const loaded = () => { if (resume.current === undefined) return; seek(resume.current); resume.current = undefined; play() }
  return <div className={large ? 'sample large' : 'sample'}>
    <p className="passage">{data.sentences.map((s, i) => <span key={s}><span className={i === sentence ? 'now' : undefined} onClick={() => { seek(voice.marks[i]![0]!); play() }}>{s}</span> </span>)}</p>
    <div className="transport">
      <button className="play" aria-label={playing ? 'Pause' : `Play the sample, read by ${voice.name}`} onClick={() => { if (audio.current!.paused) play(); else audio.current!.pause() }}><svg viewBox="0 0 24 24" aria-hidden="true">{playing ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5l12 7-12 7z" />}</svg></button>
      <div className="wave"><svg viewBox="0 0 640 60" preserveAspectRatio="none" aria-hidden="true">{voice.peaks.map((p, i) => { const h = Math.max(2, p * 56); return <rect key={i} x={i * 4 + .8} width="2.4" y={30 - h / 2} height={h} className={i / voice.peaks.length < at / voice.seconds ? 'past' : undefined} /> })}</svg>
        <input type="range" aria-label="Position in the sample" aria-valuetext={`${time(at)} of ${time(voice.seconds)}`} min={0} max={voice.seconds} step={.1} value={at} onChange={e => seek(+e.target.value)} /></div>
      <span className="clock">{time(at)} / {time(voice.seconds)}</span>
    </div>
    <div className="cast" role="group" aria-label="Voice">{data.voices.map((v, i) => <button key={v.id} aria-pressed={i === index} onClick={() => choose(i)}><b>{v.name}</b> <span>{v.description}</span></button>)}</div>
    <p className="credit" role={failed ? 'alert' : undefined}>{failed ? 'The sample could not be played. Check your connection and try again.' : <>Synthetic voices, made by Audre with <a href="/kokoro-text-to-speech">Kokoro</a>. From <cite>Alice’s Adventures in Wonderland</cite>, 1865, shortened.</>}</p>
    <audio ref={audio} src={`/samples/${voice.id}.mp3`} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setAt(0); audio.current!.currentTime = 0 }} onLoadedMetadata={loaded} onError={() => { setFailed(true); setPlaying(false) }} />
    {resume.current !== undefined && <Load audio={audio} source={voice.id} />}
  </div>
}
/** With preload off, a changed source has to be loaded by hand. */
function Load({ audio, source }: { audio: React.RefObject<HTMLAudioElement | null>; source: string }) { useEffect(() => { audio.current?.load(); if (audio.current) audio.current.preload = 'auto' }, [audio, source]); return null }
