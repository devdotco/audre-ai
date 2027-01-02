// SPDX-License-Identifier: AGPL-3.0-only
import { placesOf } from '../../../packages/document-format/src/words.ts'
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Ask, canAsk, type Turn } from './ask.tsx'
import { api, ApiError, message, type Annotation, type AudreDocument, type DocumentSummary, type ExportInfo, type Settings, type VoiceGroup } from './api.ts'
import { NAME } from './brand.ts'
import { chooseHere, chosenHere, deviceLanguage, deviceVoiceName, deviceVoices, hush, languageName, leftOut, say as speak, shortName, subscribeHere, toSay } from './device.ts'
import { referenceBlocks } from '../../../packages/document-format/src/references.ts'
import { columnNames, tableRows } from '../../../packages/document-format/src/tables.ts'
import { ModelNotice, type Shared } from './library.tsx'
import { KeepHere, plainText, saveText, setQueue, Shortcuts, UpNext } from './more.tsx'
import { pendingPlace, savePlace } from './offline.ts'
import { CHARACTERS_PER_SECOND, Player } from './player.ts'
import { Dialog, duration, Icon, megabytes, plural, voiceName } from './ui.tsx'

const Pages = lazy(() => import('./pages.tsx'))
type Block = AudreDocument['sections'][number]['blocks'][number]
interface Flat { section: number; block: Block; start: number; text: string; before: number; reference: boolean }
const unread = (f: Flat, settings: Settings) => leftOut({ kind: f.block.kind, brief: f.block.brief, reference: f.reference }, settings)
interface Look { size: number; font: 'serif' | 'sans' | 'clear' | 'dyslexic'; leading: number; width: number; spaced: boolean; theme: 'auto' | 'light' | 'sepia' | 'dark'; follow: boolean; words: boolean }
const DEFAULT_LOOK: Look = { size: 20, font: 'serif', leading: 1.65, width: 38, spaced: false, theme: 'auto', follow: true, words: true }
const readLook = (): Look => { try { return { ...DEFAULT_LOOK, ...JSON.parse(localStorage.getItem('audre.look') ?? '{}') } } catch { return DEFAULT_LOOK } }
export const applyTheme = (theme: Look['theme']) => { if (theme === 'auto') delete document.documentElement.dataset['theme']; else document.documentElement.dataset['theme'] = theme }
applyTheme(readLook().theme)
const RATES = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

export function Reader({ id, start = false, to, ...shared }: Shared & { id: string; /** Open at this sentence, because a search found it. */ to?: number | undefined; /** Begin by itself, because the book before it ended. */ start?: boolean }) {
  const [book, setBook] = useState<{ summary: DocumentSummary; document: AudreDocument; annotations: Annotation[] }>(), [error, setError] = useState('')
  useEffect(() => { let live = true; api.get<NonNullable<typeof book>>(`/documents/${id}`).then(b => { if (live) setBook(b) }, e => { if (live) setError(message(e)) }); return () => { live = false } }, [id])
  if (error) return <main className="signin"><p role="alert">{error}</p><a href="#/">Back to the library</a></main>
  return book ? <OpenBook {...book} start={start} to={to} {...shared} /> : <main className="signin" aria-busy="true"><p className="muted">Opening…</p></main>
}

function OpenBook({ summary, document: doc, annotations: saved, start, to, status, settings, refresh }: Shared & { to: number | undefined; summary: DocumentSummary; document: AudreDocument; annotations: Annotation[]; start: boolean }) {
  const flat = useMemo(() => { const out: Flat[] = [], references = referenceBlocks(doc); let before = 0; for (const s of doc.sections) for (const block of s.blocks) for (const r of block.sentences) { const text = block.text.slice(r.start, r.end); out.push({ section: s.id, block, start: r.start, text, before, reference: references.has(block.id) }); before += text.length } return out }, [doc])
  const starts = useMemo(() => doc.sections.map(s => s.blocks.flatMap(b => b.sentences)[0]?.id ?? 0), [doc])
  const voice = useRef(settings); voice.current = settings
  const [player, setPlayer] = useState<Player>()
  useEffect(() => {
    const p = new Player({
      device: () => { const here = chosenHere(); return here ? { voice: here, text: (n, language) => toSay({ text: flat[n]!.text, kind: flat[n]!.block.kind, brief: flat[n]!.block.brief, reference: flat[n]!.reference, names: columnNames(flat[n]!.block, flat[n]!.start) }, language, voice.current) } : undefined },
      leftOut: n => unread(flat[n]!, voice.current),
      count: flat.length, characters: n => flat[n]!.text.length, sectionEnd: n => (starts.find(s => s > n) ?? flat.length) - 1,
      small: !!status.hosted, url: n => { const { provider, voice: v, generationRate } = voice.current; return `/api/v1/documents/${summary.id}/sentences/${n}/audio?${new URLSearchParams({ provider, voice: v, rate: String(generationRate) })}` },
    }, pendingPlace(summary.id) ?? summary.position, Number(localStorage.getItem('audre.rate')) || 1)
    setPlayer(p); if (start) { history.replaceState(null, '', `#/book/${summary.id}`); void p.play(p.state.sentence >= flat.length - 1 ? 0 : undefined) } if (to !== undefined) { history.replaceState(null, '', `#/book/${summary.id}`); if (to < flat.length) p.goTo(to) } return () => p.destroy()
  }, [flat, starts, summary.id, summary.position, start, to])
  return player ? <BookView {...{ player, summary, doc, flat, starts, saved, status, settings, refresh }} /> : null
}

interface Peek { from: number; to: number }
type Panel = 'ask' | 'more' | 'next' | 'keys' | 'contents' | 'search' | 'notes' | 'look' | 'voice' | 'export' | 'sleep'
function BookView({ player, summary, doc, flat, starts, saved, status, settings, refresh }: Shared & { player: Player; summary: DocumentSummary; doc: AudreDocument; flat: Flat[]; starts: number[]; saved: Annotation[] }) {
  const state = useSyncExternalStore(player.subscribe, player.snapshot), current = flat[state.sentence], section = current?.section ?? 0
  const [viewing, setViewing] = useState(section), [panel, setPanel] = useState<Panel>(), [notes, setNotes] = useState(saved), [look, setLook] = useState(readLook), [toast, setToast] = useState(''), [original, setOriginal] = useState(false)
  // A passage someone went to look at, while their place stays where it was.
  const [turns, setTurns] = useState<Turn[]>([]), [peek, setPeek] = useState<Peek>(), mayAsk = canAsk(status)
  const here = useSyncExternalStore(subscribeHere, chosenHere)
  const text = useRef<HTMLElement>(null), say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 3500) }, [])
  const saveLook = (c: Partial<Look>) => { const next = { ...look, ...c }; setLook(next); localStorage.setItem('audre.look', JSON.stringify(next)); applyTheme(next.theme) }

  useEffect(() => { document.title = `${summary.title} · ${NAME}` }, [summary.title])
  // The page follows the voice into a new chapter only while it is speaking.
  useEffect(() => { setViewing(section) }, [section])
  useEffect(() => { window.scrollTo(0, 0) }, [viewing])
  useEffect(() => {
    if (!look.follow || peek !== undefined) return
    const el = text.current?.querySelector(`[data-s="${state.sentence}"]`); if (!el) return
    const r = el.getBoundingClientRect()
    if (r.top < 90 || r.bottom > innerHeight - 170) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [state.sentence, viewing, look.follow, peek])
  useEffect(() => { if (peek !== undefined) text.current?.querySelector(`[data-s="${peek.from}"]`)?.scrollIntoView({ block: 'center' }) }, [peek, viewing])

  // Marks the word being spoken. The browser paints it over the text, so the page itself never changes.
  useEffect(() => {
    if (!look.words || !state.playing || state.waiting || !current || !('highlights' in CSS)) return
    const node = text.current?.querySelector(`[data-s="${state.sentence}"]`)?.firstChild; if (!(node instanceof Text)) return
    const places = placesOf(current.text, current.block.kind, here ? deviceLanguage(here) ?? doc.language : doc.language, settings); let frame = 0, last: number | undefined
    const paint = () => {
      frame = requestAnimationFrame(paint); const word = player.word(); if (word === last) return; last = word
      const place = word === undefined ? null : places[word]; if (!place || place.end > node.length) { CSS.highlights.delete('word'); return }
      const range = new Range(); range.setStart(node, place.start); range.setEnd(node, place.end); CSS.highlights.set('word', new Highlight(range))
    }
    paint(); return () => { cancelAnimationFrame(frame); CSS.highlights.delete('word') }
  }, [look.words, state.playing, state.waiting, state.sentence, viewing, current, doc.language, settings, here, player])

  // Save the place soon after it changes, and once more when the page closes.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const save = (keepalive: boolean) => savePlace(summary.id, state.sentence, keepalive)
    const t = setTimeout(() => save(false), 400), leave = () => save(true)
    addEventListener('pagehide', leave); return () => { clearTimeout(t); removeEventListener('pagehide', leave); save(true) }
  }, [state.sentence, summary.id])

  const voiceKey = here || `${settings.provider}|${settings.voice}|${settings.generationRate}`, lastVoice = useRef(voiceKey)
  useEffect(() => { if (lastVoice.current !== voiceKey) { lastVoice.current = voiceKey; player.refresh() } }, [voiceKey, player])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    session.metadata = new MediaMetadata({ title: doc.sections[section]?.title ?? summary.title, artist: summary.author, album: summary.title, ...(summary.hasCover ? { artwork: [{ src: `/api/v1/documents/${summary.id}/cover` }] } : {}) })
    const on: [MediaSessionAction, MediaSessionActionHandler][] = [['play', () => void player.play()], ['pause', () => player.pause()], ['seekbackward', () => player.skip(-15)], ['seekforward', () => player.skip(30)], ['previoustrack', () => player.goTo(starts.findLast(s => s < player.state.sentence) ?? 0)], ['nexttrack', () => player.goTo(starts.find(s => s > player.state.sentence) ?? player.state.sentence)]]
    for (const [a, h] of on) { try { session.setActionHandler(a, h) } catch { /* not supported here */ } }
    return () => { for (const [a] of on) { try { session.setActionHandler(a, null) } catch { /* same */ } } }
  }, [player, section, summary, doc, starts])
  useEffect(() => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused' }, [state.playing])

  const mark = useCallback(async (kind: 'bookmark' | 'highlight') => {
    let from = player.state.sentence, to = from
    const selection = getSelection()
    if (selection && !selection.isCollapsed && text.current) {
      const ids = [...text.current.querySelectorAll<HTMLElement>('[data-s]')].filter(e => selection.containsNode(e, true)).map(e => Number(e.dataset['s']))
      if (ids.length) { from = ids[0]!; to = ids.at(-1)! }
    }
    if (kind === 'bookmark') to = from
    try { const a = await api.post<Annotation>(`/documents/${summary.id}/annotations`, { kind, sentence: from, endSentence: to }); setNotes(n => [...n, a].sort((x, y) => x.sentence - y.sentence)); selection?.removeAllRanges(); say(kind === 'bookmark' ? 'Bookmark added.' : 'Highlighted.') } catch (e) { say(message(e)) }
  }, [player, summary.id, say])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      const act: Record<string, () => void> = { ' ': () => player.toggle(), k: () => player.toggle(), ArrowLeft: () => player.step(-1), ArrowRight: () => player.step(1), j: () => player.skip(-15), l: () => player.skip(30), b: () => void mark('bookmark'), h: () => void mark('highlight'), '/': () => setPanel('search'), '?': () => setPanel('keys'), c: () => setPanel('contents'), ...(mayAsk ? { a: () => setPanel('ask') } : {}) }
      if (e.key === ' ' && /^(BUTTON|A)$/.test(t.tagName)) return
      if (act[e.key]) { e.preventDefault(); act[e.key]!() }
    }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [player, mark, mayAsk])

  const lit = useMemo(() => { const s = new Set<number>(); for (const a of notes) if (a.kind === 'highlight') for (let i = a.sentence; i <= a.endSentence; i++) s.add(i); return s }, [notes])
  const quiet = useMemo(() => flat.reduce((n, f, i) => i > state.sentence && unread(f, settings) ? n + f.text.length : n, 0), [flat, settings, state.sentence])
  const total = summary.characterCount || 1, done = current ? current.before : 0, remaining = (total - done - quiet) / CHARACTERS_PER_SECOND / state.rate
  const show = (from: number, to: number) => { setOriginal(false); setViewing(flat[from]!.section); setPeek({ from, to }); setPanel(undefined) }, back = () => { setPeek(undefined); setViewing(section); requestAnimationFrame(() => text.current?.querySelector(`[data-s="${state.sentence}"]`)?.scrollIntoView({ block: 'center' })) }
  const go = (n: number) => { setPeek(undefined); player.goTo(n); setViewing(flat[n]!.section); setPanel(undefined) }
  const printed = flat.some(f => f.block.page) && /\.pdf$/i.test(summary.sourceName), pageAt = (n: number) => flat[n]?.block.page ?? 1
  // The next book on the list, once this one has ended.
  const upNext = settings.queue.filter(x => x !== summary.id)[0]
  useEffect(() => { if (state.finished && upNext) void setQueue({ settings, refresh }, settings.queue.filter(x => x !== upNext && x !== summary.id)).then(() => { location.hash = `#/book/${upNext}/play` }, e => say(message(e))) }, [state.finished])
  const notesText = () => `# ${summary.title}\n${summary.author ? `\n${summary.author}\n` : ''}${notes.map(a => `\n## ${doc.sections[flat[a.sentence]!.section]!.title}\n\n> ${flat.slice(a.sentence, a.endSentence + 1).map(f => f.text).join(' ')}\n${a.note ? `\n${a.note}\n` : ''}`).join('')}`
  const references = referenceBlocks(doc), page = doc.sections[viewing], selected = status.providers.find(p => p.id === settings.provider)
  const press = (e: React.MouseEvent) => { if (!getSelection()?.isCollapsed) return; const s = (e.target as HTMLElement).closest<HTMLElement>('[data-s]')?.dataset['s']; if (s) { setPeek(undefined); void player.play(Number(s)) } }

  return <div className="reader">
    <header className="top" aria-label="Book"><a className="icon" href="#/" aria-label="Back to the library"><Icon name="back" /></a><div className="now"><strong>{summary.title}</strong><span>{page?.title}</span></div>
      <button className="icon" aria-label="Contents" onClick={() => setPanel('contents')}><Icon name="list" /></button><button className="icon" aria-label="Search in this book" onClick={() => setPanel('search')}><Icon name="search" /></button><button className="icon" aria-label="Bookmarks and notes" onClick={() => setPanel('notes')}><Icon name="bookmark" /></button><button className="icon" aria-label="Text and display" onClick={() => setPanel('look')}><Icon name="type" /></button><button className="icon" aria-label="Export audio" onClick={() => setPanel('export')}><Icon name="download" /></button><button className="icon" aria-label="More" onClick={() => setPanel('more')}><Icon name="more" /></button></header>
    {!here && settings.provider === 'kokoro-local' && !status.model.ready && <div className="reader-notice"><ModelNotice status={status} refresh={refresh} /></div>}
    {original && <main className="original" aria-label="Pages"><Suspense fallback={<p className="muted">Opening the pages…</p>}><Pages id={summary.id} title={summary.title} page={pageAt(state.sentence)} onListen={p => { const n = flat.findIndex(f => (f.block.page ?? 0) >= p); if (n >= 0) void player.play(n) }} /></Suspense></main>}
    {!original && <main ref={text} aria-label="Text" className={`text ${look.font}${look.spaced ? ' spaced' : ''}`} lang={doc.language} style={{ fontSize: look.size, lineHeight: look.leading, maxWidth: `${look.width}em` }} onClick={press}>
      {viewing === 0 && doc.warnings.map(w => <p key={w} className="warning">{w}</p>)}
      {page?.blocks.map((b, i) => <Fragment key={b.id}>{settings.skipReferences && references.has(b.id) && !references.has(page.blocks[i - 1]?.id ?? -1) && <p className="warning">This list of references is not read aloud. You can change that in <a href="#/settings">Settings</a>.</p>}<BlockView block={b} id={summary.id} current={state.sentence} lit={lit} peek={peek} quiet={kind => leftOut({ kind, brief: b.brief }, settings)} /></Fragment>)}
      <nav className="turn" aria-label="Chapters">{viewing > 0 && <button onClick={() => setViewing(viewing - 1)}><Icon name="back" size={16} />{doc.sections[viewing - 1]!.title}</button>}<div className="spacer" />{viewing < doc.sections.length - 1 && <button onClick={() => setViewing(viewing + 1)}>{doc.sections[viewing + 1]!.title}<Icon name="next" size={16} /></button>}</nav>
    </main>}
    <footer className="player" aria-label="Player">
      {state.error && <p className="error" role="alert">{state.error}</p>}
      {(viewing !== section || peek !== undefined) && <button className="return" onClick={back}>Return to where you are</button>}
      <input className="seek" type="range" min={0} max={Math.max(0, flat.length - 1)} value={state.sentence} onChange={e => player.goTo(+e.target.value)} aria-label="Position in book" aria-valuetext={`${Math.round(done / total * 100)}%, ${doc.sections[section]?.title}`} style={{ '--at': `${flat.length > 1 ? state.sentence / (flat.length - 1) * 100 : 0}%` } as React.CSSProperties} />
      <div className="controls"><div className="left"><button className="text-button" onClick={() => setPanel('voice')}>{here ? deviceVoiceName(here) : voiceName(settings.voice)}{!here && selected && !selected.local && !status.hosted && <span className="badge">Online</span>}</button><span className="muted time">{Math.round(done / total * 100)}% · about {duration(remaining)} left{state.pace && state.playing ? ` · ${state.pace}× for now` : ''}</span></div>
        <div className="middle"><button className="icon" aria-label="Back 15 seconds" onClick={() => player.skip(-15)}><b>−15</b></button><button className="play" aria-label={state.playing ? 'Pause' : 'Play'} aria-busy={state.waiting} onClick={() => player.toggle()}><Icon name={state.playing ? 'pause' : 'play'} size={26} />{state.waiting && <i className="spin" />}</button><button className="icon" aria-label="Forward 30 seconds" onClick={() => player.skip(30)}><b>+30</b></button></div>
        <div className="right"><button className="icon" aria-label="Add a bookmark here" onClick={() => void mark('bookmark')}><Icon name="bookmark" /></button><button className="icon" aria-label="Highlight this passage" onClick={() => void mark('highlight')}><Icon name="pen" /></button><button className={state.sleepAt ? 'icon on' : 'icon'} aria-label="Sleep timer" onClick={() => setPanel('sleep')}><Icon name="moon" /></button>
          <select aria-label="Playback speed" value={state.rate} onChange={e => { player.setRate(+e.target.value); localStorage.setItem('audre.rate', e.target.value) }}>{RATES.map(r => <option key={r} value={r}>{r}×</option>)}</select></div></div>
    </footer>
    <div className="toast" role="status">{toast}</div>

    {panel === 'contents' && <Dialog side title="Contents" onClose={() => setPanel(undefined)}><ol className="contents">{doc.sections.map((s, i) => { const length = ((starts[i + 1] !== undefined ? flat[starts[i + 1]!]!.before : total) - (flat[starts[i]!]?.before ?? 0)) / CHARACTERS_PER_SECOND; return <li key={s.id}><button aria-current={i === section || undefined} onClick={() => go(starts[i]!)}><span>{s.title}</span><small>{duration(length)}</small></button></li> })}</ol></Dialog>}
    {panel === 'search' && <Search flat={flat} doc={doc} onGo={go} onClose={() => setPanel(undefined)} />}
    {panel === 'notes' && <Dialog side title="Bookmarks and notes" onClose={() => setPanel(undefined)}>{notes.length > 0 && <p><button onClick={() => saveText(`${summary.title} notes.md`, notesText())}>Save as a file</button></p>}{!notes.length && <p className="muted">Nothing yet. While reading, press B to add a bookmark or H to highlight. Select text first to highlight a longer passage.</p>}<ul className="notes">{notes.map(a => <li key={a.id}><button className="passage" onClick={() => go(a.sentence)}><small>{a.kind === 'bookmark' ? 'Bookmark' : 'Highlight'} · {doc.sections[flat[a.sentence]!.section]!.title}</small>{flat.slice(a.sentence, a.endSentence + 1).map(f => f.text).join(' ').slice(0, 240)}</button>
      <textarea rows={1} aria-label="Note" placeholder="Add a note" defaultValue={a.note} onBlur={e => { const note = e.target.value; if (note !== a.note) api.patch(`/documents/${summary.id}/annotations/${a.id}`, { note }).then(() => setNotes(n => n.map(x => x.id === a.id ? { ...x, note } : x)), x => say(message(x))) }} /><button className="icon" aria-label="Delete" onClick={() => void api.delete(`/documents/${summary.id}/annotations/${a.id}`).then(() => setNotes(n => n.filter(x => x.id !== a.id)), x => say(message(x)))}><Icon name="trash" size={17} /></button></li>)}</ul></Dialog>}
    {panel === 'look' && <Dialog side title="Text and display" onClose={() => setPanel(undefined)}><div className="form">
      <label>Text size<input type="range" min={14} max={36} value={look.size} onChange={e => saveLook({ size: +e.target.value })} /></label><label>Line spacing<input type="range" min={1.3} max={2.4} step={0.05} value={look.leading} onChange={e => saveLook({ leading: +e.target.value })} /></label><label>Line length<input type="range" min={24} max={56} value={look.width} onChange={e => saveLook({ width: +e.target.value })} /></label>
      <label>Typeface<select value={look.font} onChange={e => saveLook({ font: e.target.value as Look['font'] })}><option value="serif">Serif</option><option value="sans">Sans serif</option><option value="clear">Atkinson Hyperlegible, made for low vision</option><option value="dyslexic">OpenDyslexic</option></select></label><label>Theme<select value={look.theme} onChange={e => saveLook({ theme: e.target.value as Look['theme'] })}><option value="auto">Match this device</option><option value="light">Light</option><option value="sepia">Sepia</option><option value="dark">Dark</option></select></label>
      <label className="check"><input type="checkbox" checked={look.spaced} onChange={e => saveLook({ spaced: e.target.checked })} />Wider letter and word spacing</label><label className="check"><input type="checkbox" checked={look.follow} onChange={e => saveLook({ follow: e.target.checked })} />Scroll along with the voice</label>{'highlights' in CSS && (here || selected?.timestamps === 'word') && <label className="check"><input type="checkbox" checked={look.words} onChange={e => saveLook({ words: e.target.checked })} />Mark each word as it is spoken</label>}</div></Dialog>}
    {panel === 'voice' && <VoicePicker language={doc.language} settings={settings} onClose={() => setPanel(undefined)} onPick={async (provider, v) => { try { await api.patch('/settings', { provider, voice: v }); await refresh() } catch (e) { say(message(e)) } }} />}
    {panel === 'sleep' && <Dialog title="Stop playing after" onClose={() => setPanel(undefined)}><div className="choices">{[10, 20, 30, 45, 60].map(m => <button key={m} onClick={() => { player.sleep(m); setPanel(undefined) }}>{m} minutes</button>)}<button onClick={() => { player.sleep('chapter'); setPanel(undefined) }}>This chapter</button>{state.sleepAt && <button onClick={() => { player.sleep(undefined); setPanel(undefined) }}>Turn off timer</button>}</div></Dialog>}
    {panel === 'more' && <Dialog side title="More" onClose={() => setPanel(undefined)}><div className="menu">{printed && <button onClick={() => { setOriginal(!original); setPanel(undefined) }}><Icon name="pages" />{original ? 'Show the text' : 'Show the original pages'}</button>}{mayAsk && <button onClick={() => setPanel('ask')}><Icon name="ask" />Ask about this book</button>}<button onClick={() => setPanel('next')}><Icon name="list" />Up next{upNext ? ` (${settings.queue.filter(x => x !== summary.id).length})` : ''}</button><button onClick={() => saveText(`${summary.title}.txt`, plainText(doc, summary.title))}><Icon name="download" />Save the text</button><button onClick={() => setPanel('keys')}><Icon name="type" />Keyboard shortcuts</button></div><KeepHere {...{ summary, doc, starts, section, status, settings }} count={flat.length} /></Dialog>}
    {panel === 'next' && <UpNext settings={settings} refresh={refresh} current={summary.id} onClose={() => setPanel(undefined)} />}
    {panel === 'ask' && <Ask id={summary.id} sentence={state.sentence} chapter={doc.sections[section]?.title ?? ''} {...{ settings, turns }} onTurns={setTurns} onShow={show} onClose={() => setPanel(undefined)} />}
    {panel === 'keys' && <Shortcuts ask={mayAsk} onClose={() => setPanel(undefined)} />}
    {panel === 'export' && <ExportDialog summary={summary} doc={doc} section={section} status={status} settings={settings} onClose={() => setPanel(undefined)} />}
  </div>
}

/** Each paragraph finds its own direction, so an Arabic quotation in an English book reads from the right, and the other way round. */
function BlockView({ block, id, current, lit, peek, quiet }: { /** Whether notes, formulas or tables are left out. */ quiet: (kind: Block['kind']) => boolean; block: Block; id: string; current: number; lit: Set<number>; peek: Peek | undefined }) {
  if (block.kind === 'image') return <figure><img src={`/api/v1/documents/${id}/assets/${encodeURIComponent(block.asset!)}`} alt={block.text} loading="lazy" /></figure>
  const marks = (id: number) => ({ 'data-s': id, className: `${id === current ? 'current' : ''}${lit.has(id) ? ' lit' : ''}${peek && id >= peek.from && id <= peek.to ? ' found' : ''}`, 'aria-current': id === current || undefined })
  const rows = block.kind === 'table' && tableRows(block)
  if (rows) {
    const [names, body] = block.header ? [rows[0], rows.slice(1)] : [undefined, rows]
    return <div className="table" role="group" aria-label="Table" tabIndex={0}><small>{quiet('table') ? 'Table, not read aloud' : 'Table'}</small><table>{names && <thead><tr {...marks(names.id)}>{names.cells.map((c, i) => c ? <th key={i} scope="col" dir="auto">{c}</th> : <td key={i} />)}</tr></thead>}<tbody>{body.map(r => <tr key={r.id} {...marks(r.id)}>{r.cells.map((c, i) => <td key={i} dir="auto">{c}</td>)}</tr>)}</tbody></table></div>
  }
  const parts: React.ReactNode[] = []
  let at = 0
  for (const s of block.sentences) {
    if (s.start > at) parts.push(block.text.slice(at, s.start))
    parts.push(<span key={s.id} {...marks(s.id)}>{block.text.slice(s.start, s.end)}</span>); at = s.end
  }
  if (at < block.text.length) parts.push(block.text.slice(at))
  switch (block.kind) {
    case 'heading': { const Tag = (['h1', 'h2', 'h3', 'h4'] as const)[Math.min(block.level ?? 1, 4) - 1]!; return <Tag dir="auto">{parts}</Tag> }
    case 'quote': return <blockquote dir="auto">{parts}</blockquote>
    case 'listItem': return <p dir="auto" className={/^(?:\(?(?:\d{1,6}|[a-z]|[ivxlc]{1,8})[.)]|\d{1,4}(?:\.\d{1,4})+\.?)\s/i.test(block.text) ? 'numbered' : 'item'}>{parts}</p>
    case 'code': case 'table': return <pre dir="auto">{parts}</pre>
    case 'note': return <div className="footnote"><small>{quiet('note') ? 'Note, not read aloud' : 'Note'}</small><p dir="auto">{parts}</p></div>
    case 'formula': return <div className="footnote"><small>{quiet('formula') ? 'Formula or chart, not read aloud' : 'Formula or chart'}</small><p dir="ltr">{parts}</p></div>
    default: return <p dir="auto">{parts}</p>
  }
}

function Search({ flat, doc, onGo, onClose }: { flat: Flat[]; doc: AudreDocument; onGo: (n: number) => void; onClose: () => void }) {
  const [q, setQ] = useState(''), needle = q.trim().toLowerCase()
  const found = useMemo(() => needle.length < 2 ? [] : flat.flatMap((f, i) => { const at = f.text.toLowerCase().replace(/\s/g, ' ').indexOf(needle); return at < 0 ? [] : [{ i, at, f }] }), [flat, needle])
  return <Dialog side title="Search in this book" onClose={onClose}><input type="search" autoFocus aria-label="Search words" value={q} onChange={e => setQ(e.target.value)} />{needle.length > 1 && <p className="muted" role="status">{found.length ? `${plural(found.length, 'passage')}${found.length > 200 ? ', showing the first 200' : ''}` : 'No matches.'}</p>}
    <ul className="notes">{found.slice(0, 200).map(({ i, at, f }) => <li key={i}><button className="passage" onClick={() => onGo(i)}><small>{doc.sections[f.section]!.title}</small>{at > 60 && '…'}{f.text.slice(Math.max(0, at - 60), at)}<mark>{f.text.slice(at, at + needle.length)}</mark>{f.text.slice(at + needle.length, at + needle.length + 100)}</button></li>)}</ul></Dialog>
}

const HOSTED = 'audre-cloud'
export function VoicePicker({ settings, language = navigator.language, onPick, onClose }: { language?: string; settings: Shared['settings']; onPick: (provider: string, voice: string) => Promise<void>; onClose: () => void }) {
  const [groups, setGroups] = useState<VoiceGroup[]>(), [playing, setPlaying] = useState(''), [error, setError] = useState(''), audio = useRef<HTMLAudioElement>(null)
  const here = useSyncExternalStore(subscribeHere, chosenHere)
  useEffect(() => { api.get<VoiceGroup[]>('/voices').then(setGroups, e => setError(message(e))); return () => audio.current?.pause() }, [])
  const sample = async (provider: string, voice: string) => {
    audio.current?.pause(); hush(); const key = `${provider}/${voice}`; if (playing === key) { setPlaying(''); return }
    setPlaying(key); setError('')
    try { const r = await fetch(`/api/v1/voices/sample?${new URLSearchParams({ provider, voice })}`); if (!r.ok) throw new ApiError(r.status, '', (await r.json()).error.message); const a = audio.current = new Audio(URL.createObjectURL(await r.blob())); a.onended = () => setPlaying(''); await a.play() } catch (e) { setPlaying(''); setError(message(e)) }
  }
  return <Dialog side title="Voice" onClose={onClose}><p className="muted">All voices are synthetic.</p>{error && <p className="error" role="alert">{error}</p>}{groups?.map(g => <section key={g.provider.id} className="voices"><h3>{g.provider.name}</h3><p className="muted">{g.provider.local ? 'Text stays on this computer.' : g.provider.id === HOSTED ? `Made by your ${NAME} account.` : 'Text is sent to this service.'}{!g.ready && ` ${g.detail ?? ''}`}</p>
    <ul>{g.voices.filter(v => g.provider.id !== 'system' || v.locale.startsWith('en')).map(v => { const chosen = !here && settings.provider === g.provider.id && settings.voice === v.id; return <li key={v.id}><button className="pick" aria-pressed={chosen} disabled={!g.ready} onClick={() => { chooseHere(''); void onPick(g.provider.id, v.id) }}><strong>{v.name}</strong><small>{v.description ?? v.locale}{v.quality && ` · grade ${v.quality}`}</small></button>{(g.provider.local || g.provider.id === HOSTED) && <button className="icon" disabled={!g.ready} aria-label={`${playing === `${g.provider.id}/${v.id}` ? 'Stop' : 'Hear'} ${v.name}`} onClick={() => void sample(g.provider.id, v.id)}><Icon name={playing === `${g.provider.id}/${v.id}` ? 'pause' : 'play'} size={16} /></button>}</li> })}</ul></section>)}<DeviceVoices language={language} here={here} onError={setError} onSample={() => { audio.current?.pause(); setPlaying('') }} /></Dialog>
}

/** Sorted by language, starting with the book's. */
function DeviceVoices({ language, here, onError, onSample }: { language: string; here: string; onError: (m: string) => void; onSample: () => void }) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(), [shown, setShown] = useState(''), [playing, setPlaying] = useState(''), sounding = useRef(false); sounding.current = !!playing
  useEffect(() => { let live = true; void deviceVoices().then(v => { if (live) setVoices(v) }); return () => { live = false; if (sounding.current) hush() } }, [])
  if (!voices?.length) return null
  const base = (l: string) => l.split(/[-_]/)[0]!.toLowerCase(), languages = [...new Set(voices.map(v => base(v.lang)))].map(l => [l, languageName(l)] as const).sort((a, b) => a[1].localeCompare(b[1]))
  const chosen = voices.find(v => v.voiceURI === here), pick = shown || base(chosen?.lang ?? (languages.some(([l]) => l === base(language)) ? language : voices[0]!.lang))
  const hear = (v: SpeechSynthesisVoice) => { onSample(); if (playing === v.voiceURI) { hush(); setPlaying(''); return } setPlaying(v.voiceURI); onError(''); speak(v, shortName(v.name), 1).then(done => { if (done) setPlaying('') }, (e: Error) => { setPlaying(''); onError(e.message) }) }
  return <section className="voices"><h3>Voices on this device</h3><p className="muted">These came with your device. They need no download, and your text stays here. They sound plainer than {NAME}’s voices, may stop when the screen locks, and cannot be saved to a file. Your choice is for this device only.</p>
    {languages.length > 1 && <label>Language<select value={pick} onChange={e => setShown(e.target.value)}>{languages.map(([l, name]) => <option key={l} value={l}>{name}</option>)}</select></label>}
    <ul>{voices.filter(v => base(v.lang) === pick).map(v => <li key={v.voiceURI}><button className="pick" aria-pressed={v.voiceURI === here} onClick={() => { if (playing) hush(); setPlaying(''); chooseHere(v.voiceURI) }}><strong>{shortName(v.name)}</strong><small>{languageName(v.lang)}</small></button><button className="icon" aria-label={`${playing === v.voiceURI ? 'Stop' : 'Hear'} ${shortName(v.name)}, ${languageName(v.lang)}`} onClick={() => hear(v)}><Icon name={playing === v.voiceURI ? 'pause' : 'play'} size={16} /></button></li>)}</ul></section>
}

function ExportDialog({ summary, doc, section, status, settings, onClose }: { summary: DocumentSummary; doc: AudreDocument; section: number; status: Shared['status']; settings: Shared['settings']; onClose: () => void }) {
  const [jobs, setJobs] = useState<ExportInfo[]>([]), [error, setError] = useState(''), [scope, setScope] = useState('all'), [format, setFormat] = useState(status.ffmpeg ? 'm4b' : 'wav')
  const load = useCallback(() => api.get<ExportInfo[]>('/exports').then(j => setJobs(j.filter(x => x.documentId === summary.id)), e => setError(message(e))), [summary.id])
  const active = jobs.some(j => j.status === 'running' || j.status === 'queued')
  useEffect(() => { void load() }, [load]); useEffect(() => { if (!active) return; const t = setInterval(() => void load(), 1000); return () => clearInterval(t) }, [active, load])
  const characters = scope === 'all' ? summary.characterCount : doc.sections[section]!.blocks.reduce((n, b) => n + (b.kind === 'image' ? 0 : b.text.length), 0), seconds = characters / CHARACTERS_PER_SECOND, provider = status.providers.find(p => p.id === settings.provider), ours = status.hosted && settings.provider === HOSTED, left = status.hosted ? Math.max(0, status.hosted.hours - status.hosted.hoursUsed) * 3600 : 0
  const act = (work: Promise<unknown>) => void work.then(load, e => setError(message(e)))
  return <Dialog title="Export audio" onClose={onClose}><div className="form">
    <label>Read<select value={scope} onChange={e => setScope(e.target.value)}><option value="all">The whole book</option><option value="chapter">This chapter: {doc.sections[section]!.title.slice(0, 50)}</option></select></label>
    <label>Format<select value={format} onChange={e => setFormat(e.target.value)}><option value="m4b" disabled={!status.ffmpeg}>M4B audiobook with chapters</option><option value="mp3" disabled={!status.ffmpeg}>MP3 with chapters</option><option value="m4a" disabled={!status.ffmpeg}>M4A</option><option value="opus" disabled={!status.ffmpeg}>Opus</option><option value="wav">WAV (large)</option></select></label>
    {!status.ffmpeg && <p className="muted">Install FFmpeg to export M4B or MP3, then reopen Audre.</p>}
    {chosenHere() && <p className="muted">Voices of your device cannot be saved to a file, so this uses {voiceName(settings.voice)}.</p>}
    <p className="muted">About {duration(seconds)} of audio{format === 'wav' ? `, ${megabytes(seconds * 48000)}` : ''}.{ours && ` What is not made yet counts toward this month’s speech. You have ${left ? duration(left) : 'nothing'} left.`}{provider && !provider.local && !ours && <> Up to {characters.toLocaleString()} characters will be sent to {provider.name}{provider.usdPerMillionCharacters !== undefined && `, about $${(characters / 1e6 * provider.usdPerMillionCharacters).toFixed(2)}`}.</>} Export only what you have the right to copy.</p>
    {ours && seconds > left && <p className="error">That is more than you have left this month. Parts you have already heard do not count again.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" onClick={() => act(api.post(`/documents/${summary.id}/exports`, { provider: settings.provider, voice: settings.voice, rate: settings.generationRate, format, ...(scope === 'chapter' ? { sections: [section] } : {}) }))}>Export</button></div>
    {jobs.length > 0 && <ul className="jobs">{jobs.map(j => <li key={j.id}><div><strong>{j.format.toUpperCase()}</strong> <span className="muted">{j.status === 'running' ? (j.done < j.total || !j.total ? `${j.done} of ${plural(j.total, 'sentence')}` : 'Saving the file…') : { queued: 'Waiting', done: 'Ready', failed: j.error, cancelled: 'Cancelled' }[j.status]}</span>{j.status === 'running' && <progress value={j.done} max={j.total || 1} aria-label="Export progress" />}</div>
      {j.status === 'done' && <a className="button" href={`/api/v1/exports/${j.id}/file`} download>Save</a>}{j.status === 'done' && <a href={`/api/v1/exports/${j.id}/file?part=timings`} download aria-label="Times of each sentence, as a file">Times</a>}{(j.status === 'failed' || j.status === 'cancelled') && <button onClick={() => act(api.post(`/exports/${j.id}/retry`))}>Resume</button>}{j.status === 'running' || j.status === 'queued' ? <button onClick={() => act(api.post(`/exports/${j.id}/cancel`))}>Cancel</button> : <button className="icon" aria-label="Delete export" onClick={() => act(api.delete(`/exports/${j.id}`))}><Icon name="trash" size={17} /></button>}</li>)}</ul>}
  </Dialog>
}
