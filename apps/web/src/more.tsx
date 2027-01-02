// SPDX-License-Identifier: AGPL-3.0-only
/** What can be done with a book besides reading it: keep it on this device, line up what comes next, and save its words. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, message, type AudreDocument, type DocumentSummary, type Settings } from './api.ts'
import { NAME } from './brand.ts'
import type { Shared } from './library.tsx'
import { isFor, keep, KEPT_BYTES_PER_SECOND, needsKeeping, snapshot, stopKeeping, subscribe, unkeep } from './offline.ts'
import { CHARACTERS_PER_SECOND } from './player.ts'
import { Dialog, duration, Icon, megabytes, voiceName } from './ui.tsx'

export function saveText(name: string, text: string): void {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })); a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').trim(); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
/** Names we made up for untitled parts ("Section 3") are left out. */
export const plainText = (d: AudreDocument, title: string) => [title, ...d.sections.flatMap(s => [...(s.title && s.title !== title && s.title !== `Section ${s.id + 1}` ? [`\n${s.title}`] : []), ...s.blocks.filter(b => b.kind !== 'image' && b.text.replace(/\s+/g, ' ') !== s.title).map(b => b.text)])].join('\n\n') + '\n'

/** Up next, in Settings, so it is the same on every device with this library. */
export const setQueue = async ({ settings, refresh }: Pick<Shared, 'settings' | 'refresh'>, queue: string[]) => { await api.patch<Settings>('/settings', { queue: [...new Set(queue)].slice(0, 100) }); await refresh(); return settings }
export function UpNext({ settings, refresh, current, onClose }: Pick<Shared, 'settings' | 'refresh'> & { current?: string; onClose: () => void }) {
  const [books, setBooks] = useState<DocumentSummary[]>(), [error, setError] = useState('')
  useEffect(() => { api.get<DocumentSummary[]>('/documents').then(setBooks, e => setError(message(e))) }, [])
  const queue = settings.queue.flatMap(id => books?.find(b => b.id === id) ?? []), ids = queue.map(b => b.id), save = (next: string[]) => void setQueue({ settings, refresh }, next).catch(e => setError(message(e)))
  const rest = (books ?? []).filter(b => b.id !== current && !ids.includes(b.id))
  return <Dialog side title="Up next" onClose={onClose}><p className="muted">When a book ends, the next one starts by itself.</p>{error && <p className="error" role="alert">{error}</p>}
    {books && !queue.length && <p>Nothing is lined up.</p>}
    <ol className="jobs">{queue.map((b, i) => <li key={b.id}><div><strong>{b.title}</strong> <span className="muted">about {duration(b.characterCount * (1 - (b.sentenceCount > 1 ? b.position / (b.sentenceCount - 1) : 0)) / CHARACTERS_PER_SECOND)}</span></div>
      <button className="icon" aria-label={`Move ${b.title} up`} disabled={!i} onClick={() => save([...ids.slice(0, i - 1), b.id, ids[i - 1]!, ...ids.slice(i + 1)])}><Icon name="up" size={17} /></button><button className="icon" aria-label={`Take ${b.title} off the list`} onClick={() => save(ids.filter(x => x !== b.id))}><Icon name="close" size={17} /></button></li>)}</ol>
    {rest.length > 0 && <form onSubmit={e => { e.preventDefault(); save([...ids, String(new FormData(e.currentTarget).get('book'))]) }}><label>Add a book<div className="join"><select name="book">{rest.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select><button>Add</button></div></label></form>}
  </Dialog>
}

export function KeepHere({ summary, doc, starts, count, section, status, settings }: Pick<Shared, 'status' | 'settings'> & { summary: DocumentSummary; doc: AudreDocument; starts: number[]; count: number; section: number }) {
  const { kept, keeping } = useSyncExternalStore(subscribe, snapshot), [error, setError] = useState(''), [scope, setScope] = useState('all'), [room, setRoom] = useState<number>()
  useEffect(() => { void navigator.storage?.estimate?.().then(e => setRoom((e.quota ?? 0) - (e.usage ?? 0)), () => {}) }, [])
  if (!needsKeeping(!!status.hosted)) return null
  const have = kept[summary.id], mine = keeping?.id === summary.id ? keeping : undefined, from = scope === 'all' ? 0 : starts[section]!, to = scope === 'all' ? count : starts[section + 1] ?? count
  const characters = doc.sections.flatMap((s, i) => scope === 'all' || i === section ? s.blocks : []).reduce((n, b) => n + (b.kind === 'image' ? 0 : b.text.length), 0), seconds = characters / CHARACTERS_PER_SECOND, size = seconds * KEPT_BYTES_PER_SECOND
  const start = () => { setError(''); keep(summary.id, summary.title, doc, Array.from({ length: to - from }, (_, i) => from + i), settings).catch(e => setError(message(e))) }
  return <section className="keep"><h3>Listen without a connection</h3>
    {mine && !mine.error ? <><p role="status">Saving to this device: {mine.done.toLocaleString()} of {mine.total.toLocaleString()} sentences. Keep {NAME} open until it is done.</p><progress value={mine.done} max={mine.total || 1} aria-label="Saving" /><button onClick={stopKeeping}>Stop</button></>
      : <>{have && <p role="status">{have.done >= have.total ? 'Saved on this device' : `Partly saved on this device: ${have.done.toLocaleString()} of ${have.total.toLocaleString()} sentences`}.{!isFor(have, settings) && ` It was saved with another voice or pace. Choose ${voiceName(have.voice.split('|')[1] ?? '')} again to hear it without a connection.`}</p>}
        {(mine?.error || error) && <p className="error" role="alert">{mine?.error ?? error}</p>}
        {doc.sections.length > 1 && <label>Save<select value={scope} onChange={e => setScope(e.target.value)}><option value="all">The whole book</option><option value="chapter">This chapter: {doc.sections[section]!.title.slice(0, 50)}</option></select></label>}
        <p className="muted">About {megabytes(size)} for {duration(seconds)}, in {voiceName(settings.voice)}’s voice.{status.hosted && settings.provider === 'audre-cloud' && ` Speech that is not made yet counts toward this month’s hours. You have ${duration(Math.max(0, status.hosted.hours - status.hosted.hoursUsed) * 3600)} left.`}{settings.remoteProviders.some(p => p.id === settings.provider) && ` Up to ${characters.toLocaleString()} characters will be sent to ${settings.remoteProviders.find(p => p.id === settings.provider)!.name}, which may charge you.`} Anyone who can use this browser can open what is saved in it.</p>
        {room !== undefined && room < size * 1.1 && <p className="error">This device may not have enough room.</p>}
        <div className="row"><button className="primary" onClick={start}>{have ? 'Save again' : 'Save to this device'}</button>{have && <button onClick={() => void unkeep(summary.id)}>Remove from this device</button>}</div></>}
  </section>
}
const KEYS = [['Space or K', 'Play or pause'], ['← →', 'Previous or next sentence'], ['J', 'Back 15 seconds'], ['L', 'Forward 30 seconds'], ['B', 'Add a bookmark'], ['H', 'Highlight'], ['/', 'Search in this book'], ['C', 'Contents'], ['A', 'Ask about this book'], ['?', 'This list']] as const
export const Shortcuts = ({ ask, onClose }: { ask: boolean; onClose: () => void }) => <Dialog title="Keyboard shortcuts" onClose={onClose}><dl className="keys">{KEYS.filter(([k]) => ask || k !== 'A').map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}</dl></Dialog>
