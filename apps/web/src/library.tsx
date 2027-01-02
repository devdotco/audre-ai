// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { READER_VERSION } from '../../../packages/document-format/src/types.ts'
import { canReread } from '../../../packages/document-format/src/source.ts'
import { bookAddress, FREE_BOOKS, firstSentence, fromLibrary, type FreeBook } from './catalog.ts'
import { api, ApiError, message, request, type AudreDocument, type DocumentSummary, type Imported, type Scan, type Settings, type Status } from './api.ts'
import { NAME, TLK } from './brand.ts'
import type { SharedIn } from './main.tsx'
import { setQueue as lineUp, UpNext } from './more.tsx'
import { snapshot, subscribe, unkeep } from './offline.ts'
import { Passages } from './passages.tsx'
import { CHARACTERS_PER_SECOND } from './player.ts'
import { SuiteBrand, SuiteFoot } from './suite.tsx'
import { Dialog, duration, Icon, Mark, megabytes } from './ui.tsx'

export interface Shared { status: Status; settings: Settings; refresh: () => Promise<void> }
const hue = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 5, 7)

export const Header = ({ children }: { children?: React.ReactNode }) => <header className={TLK ? 'top suite' : 'top'}>{TLK ? <SuiteBrand /> : <a className="brand" href="#/"><Mark /><span>Audre</span></a>}<div className="spacer" />{children}<a className="icon" href="#/settings" aria-label="Settings"><Icon name="settings" /></a></header>

export function ModelNotice({ status, refresh }: Pick<Shared, 'status' | 'refresh'>) {
  const { model } = status, [error, setError] = useState('')
  if (model.ready && !model.installing) return null
  if (model.installing) {
    const { done, total } = model.installing, percent = Math.floor(done / total * 100)
    return <section className="notice" aria-label="Voice download"><div><h2>Downloading the voice</h2><p>{megabytes(done)} of {megabytes(total)}</p><progress value={done} max={total} aria-label="Download progress">{percent}%</progress></div><button onClick={() => void api.delete('/model/download').then(refresh)}>Cancel</button></section>
  }
  return <section className="notice"><div><h2>Get the reading voice</h2><p>A one-time download of about 107 MB from Hugging Face. After that, reading aloud happens on this computer and works offline. Or open a book and choose a voice your device already has.</p>{(error || model.error) && <p className="error" role="alert">{error || model.error}</p>}</div>
    <button className="primary" onClick={() => void api.post('/model', { variant: 'standard' }).then(refresh, e => setError(message(e)))}>Download voice</button></section>
}

/** Offers to read older books again. Hidden for good once turned down, until files are read better still. */
function OlderBooks({ books, hosted, onDone }: { books: DocumentSummary[]; hosted: boolean; onDone: (note: string) => void }) {
  const KEY = 'audre.reading', [hidden, setHidden] = useState(() => localStorage.getItem(KEY) === String(READER_VERSION)), [at, setAt] = useState<number>(), stop = useRef(false)
  const older = books.filter(b => b.older), n = older.length, one = n === 1
  useEffect(() => () => { stop.current = true }, [])
  if (at === undefined && (hidden || !n)) return null
  const all = async () => {
    const queue = [...older]; let better = 0, failed = 0, device = 0; stop.current = false
    for (const [i, b] of queue.entries()) {
      if (stop.current) break; setAt(i)
      // The copy on this device has the old sentences, so it goes.
      try { if ((await api.post<Imported>(`/documents/${b.id}/reread`, {})).updated) { better++; if (snapshot().kept[b.id]) { await unkeep(b.id); device++ } } } catch { failed++ }
    }
    setAt(undefined); onDone(`${better ? `${better} ${better === 1 ? 'book was' : 'books were'} improved. Your places and notes were kept.` : 'Nothing needed to change.'}${device ? ` Save ${device === 1 ? 'one' : device} of them on this device again to listen offline.` : ''}${failed ? ` ${failed} could not be read again and stayed as they were.` : ''}`)
  }
  return <section className="notice" aria-label="Better reading">{at !== undefined ? <><div role="status"><h2>Reading your books again</h2><p>{Math.min(at + 1, n)} of {n}</p></div><button onClick={() => { stop.current = true }}>Stop</button></>
    : <><div><h2>{NAME} reads files better now</h2><p>It passes over footnotes, formulas and chart labels, and keeps tables in order. {one ? 'One book' : `${n} books`} in your library came before that. {one ? 'It' : 'They'} can be read again from the {one ? 'file' : 'files'} you added. Your places and notes stay. {hosted && 'Only sentences that change count toward your hours again.'}</p></div>
      <div className="row"><button className="primary" onClick={() => void all()}>{one ? 'Read it again' : 'Read them again'}</button><button onClick={() => { localStorage.setItem(KEY, String(READER_VERSION)); setHidden(true) }}>Not now</button></div></>}</section>
}

export function LibraryView({ status, settings, refresh, given, onGiven }: Shared & { given?: SharedIn | undefined; onGiven?: () => void }) {
  const hosted = !!status.hosted
  const [books, setBooks] = useState<DocumentSummary[]>(), [query, setQuery] = useState(''), [tag, setTag] = useState(''), [folder, setFolder] = useState<string>(), [naming, setNaming] = useState(false), [sort, setSort] = useState('recent'), [list, setList] = useState(() => localStorage.getItem('audre.view') === 'list')
  const [adding, setAdding] = useState(!!given), [next, setNext] = useState(false), { kept } = useSyncExternalStore(subscribe, snapshot), [note, setNote] = useState(''), [editing, setEditing] = useState<DocumentSummary>(), [error, setError] = useState(''), [dragging, setDragging] = useState(false), [queue, setQueue] = useState<{ name: string; state: 'waiting' | 'done' | 'failed'; note?: string; scan?: File; replaces?: string; reading?: string }[]>([])
  const load = () => api.get<DocumentSummary[]>('/documents').then(setBooks, e => setError(message(e)))
  useEffect(() => { void load() }, [])
  const add = async (files: File[]) => {
    setAdding(false)
    setQueue(files.map(f => ({ name: f.name, state: 'waiting' })))
    const imported: Imported[] = []
    for (const [i, f] of files.entries()) {
      const change = (c: object) => setQueue(q => q.map((x, j) => j === i ? { ...x, ...c } : x))
      try { const r = await api.upload(f); imported.push(r); change({ state: 'done', note: r.existing ? r.updated ? 'Already in your library. Its text was read again and replaced.' : 'Already in your library.' : r.warnings.join(' '), ...(r.unread && !r.existing ? { scan: f, replaces: r.document.id } : {}) }) } catch (e) { change({ state: 'failed', note: message(e), ...(e instanceof ApiError && e.code === 'scanned' ? { scan: f } : {}) }) }
    }
    await load()
    if (files.length === 1 && imported[0] && !imported[0].warnings.length) location.hash = `#/book/${imported[0].document.id}`
  }
  const readScan = async (file: File, replaces?: string) => {
    const change = (c: object) => setQueue(q => q.map(x => x.name === file.name ? { ...x, ...c } : x)); change({ state: 'waiting', note: 'Getting ready…', scan: undefined })
    try {
      let s = await api.scan(file)
      while (s.state === 'reading') { change({ reading: s.id, note: s.total ? `Reading page ${Math.min(s.done + 1, s.total)} of ${s.total}` : 'Getting ready…' }); await new Promise(r => setTimeout(r, 700)); s = await api.get<Scan>(`/scans/${s.id}`) }
      if (s.state === 'done') { if (replaces && s.document && s.document.id !== replaces) await api.delete(`/documents/${replaces}`); change({ replaces: undefined }); change({ state: 'done', reading: undefined, note: s.warnings?.join(' ') }); await load() } else change({ state: 'failed', reading: undefined, note: s.error, scan: file })
    } catch (e) { change({ state: 'failed', reading: undefined, note: message(e), scan: file }) }
  }
  const folders = useMemo(() => { const n = new Map<string, number>(); for (const b of books ?? []) if (b.folder) n.set(b.folder, (n.get(b.folder) ?? 0) + 1); return [...n].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })) }, [books])
  const inside = folder !== undefined && folders.some(([f]) => f === folder) ? folder : undefined
  const tags = useMemo(() => [...new Set(books?.flatMap(b => b.tags))].sort(), [books])
  const shown = useMemo(() => {
    const q = query.toLowerCase(), found = (books ?? []).filter(b => (inside === undefined || b.folder === inside) && (!tag || b.tags.includes(tag)) && `${b.title} ${b.author} ${b.folder ?? ''} ${b.tags.join(' ')}`.toLowerCase().includes(q))
    return sort === 'title' ? found.sort((a, b) => a.title.localeCompare(b.title)) : sort === 'author' ? found.sort((a, b) => a.author.localeCompare(b.author) || a.title.localeCompare(b.title)) : sort === 'added' ? found.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : found
  }, [books, query, tag, sort, inside])

  return <div className={dragging ? 'page dragging' : 'page'} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }} onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void add([...e.dataTransfer.files]) }}>
    <Header><button className="primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add</button></Header>
    <main className="library">
      <ModelNotice status={status} refresh={refresh} />
      {books && <OlderBooks books={books} hosted={hosted} onDone={n => { setNote(n); void load() }} />}
      {error && <p className="error" role="alert">{error}</p>}<p role="status" className="muted note">{note}</p>
      {queue.length > 0 && <section className="imports" aria-live="polite">{queue.map((q, i) => <p key={i} className={q.state}><strong>{q.name}</strong> {q.state === 'waiting' ? q.note ?? 'Opening…' : q.state === 'done' ? `Added. ${q.note ?? ''}` : q.note}{q.scan && <> <button onClick={() => void readScan(q.scan!, q.replaces)}>Read the pictures</button> <span className="muted">{hosted ? `Your ${NAME} account does this, for up to 600 pages a month.` : 'This happens on your computer.'} A page takes a few seconds, and some words may come out wrong. English only.</span></>}{q.reading && <> <button onClick={() => void api.delete(`/scans/${q.reading}`)}>Cancel</button></>}</p>)}{queue.every(q => q.state !== 'waiting') && <button className="quiet" onClick={() => setQueue([])}>Dismiss</button>}</section>}
      {books && !books.length ? <section className="empty"><h1>What would you like to hear?</h1><p>Add a book, paper or article and {NAME} reads it to you. {hosted ? `What you add is sent to your ${NAME} account.` : 'Your files stay on this computer.'}</p><button className="primary large" onClick={() => setAdding(true)}><Icon name="plus" />Add something to read</button><p className="muted">EPUB, PDF, Word, Markdown, HTML, plain text or a web address. You can also drop files here.</p></section>
        : books && <><div className="tools"><h1>Library</h1><div className="spacer" />{books.length > 1 && <button onClick={() => setNext(true)}>Up next{settings.queue.length > 0 && ` (${settings.queue.filter(id => books.some(b => b.id === id)).length})`}</button>}
          <label className="search"><Icon name="search" size={17} /><input type="search" placeholder="Search" aria-label="Search the library" value={query} onChange={e => setQuery(e.target.value)} /></label>
          {tags.length > 0 && <select aria-label="Filter by tag" value={tag} onChange={e => setTag(e.target.value)}><option value="">All tags</option>{tags.map(t => <option key={t}>{t}</option>)}</select>}
          <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Last opened</option><option value="added">Last added</option><option value="title">Title</option><option value="author">Author</option></select>
          <button className="icon" aria-label={list ? 'Show as covers' : 'Show as a list'} onClick={() => { localStorage.setItem('audre.view', list ? 'grid' : 'list'); setList(!list) }}><Icon name={list ? 'grid' : 'list'} /></button></div>
          {folders.length > 0 && <nav className="folders" aria-label="Folders"><button aria-pressed={inside === undefined} onClick={() => setFolder(undefined)}>All <span>{books.length}</span></button>{folders.map(([f, n]) => <button key={f} aria-pressed={f === inside} onClick={() => setFolder(f)}>{f} <span>{n}</span></button>)}{inside !== undefined && <button className="text-button" onClick={() => setNaming(true)}>Rename folder</button>}</nav>}
          {shown.length ? <ul className={list ? 'books rows' : 'books'}>{shown.map(b => {
            const read = b.sentenceCount > 1 ? b.position / (b.sentenceCount - 1) : 0, left = b.characterCount * (1 - read) / CHARACTERS_PER_SECOND
            return <li key={b.id}><a href={`#/book/${b.id}`}>
              {b.hasCover ? <img className="cover" src={`/api/v1/documents/${b.id}/cover?v=${b.revision.slice(0, 6)}`} alt="" loading="lazy" /> : <div className={`cover drawn tone${hue(b.id)}`} aria-hidden="true"><span>{b.title}</span><small>{b.author}</small></div>}
              <div className="about"><h2>{b.title}</h2>{b.author && <p>{b.author}</p>}<p className="muted">{kept[b.id] && <span className="badge">{kept[b.id]!.done >= kept[b.id]!.total ? 'On this device' : 'Partly on this device'}</span>} {read >= 1 ? 'Finished' : read > 0 ? `${Math.max(1, Math.round(read * 100))}% · about ${duration(left)} left` : `About ${duration(left)}`}</p>{read > 0 && read < 1 && <div className="bar" aria-hidden="true"><i style={{ width: `${read * 100}%` }} /></div>}</div>
            </a><button className="icon more" aria-label={`Edit ${b.title}`} onClick={() => setEditing(b)}><Icon name="more" /></button></li>
          })}</ul> : <p className="muted">No title, author or tag matches that search.</p>}{query.trim().length > 1 && <Passages words={query.trim()} />}</>}
    </main>{TLK && <SuiteFoot />}
    {next && <UpNext settings={settings} refresh={refresh} onClose={() => setNext(false)} />}
    {adding && <AddDialog hosted={hosted} given={given} onClose={() => { setAdding(false); onGiven?.() }} onFiles={f => void add(f)} />}
    {naming && inside !== undefined && <RenameFolder name={inside} taken={folders.map(([f]) => f)} books={books!.filter(b => b.folder === inside)} onClose={() => setNaming(false)} onSaved={to => { setNaming(false); setFolder(to); void load() }} />}
    {editing && <EditDialog folders={folders.map(([f]) => f)} hosted={hosted} book={editing} queued={settings.queue.includes(editing.id)} onQueue={() => { const { id, title } = editing; setEditing(undefined); lineUp({ settings, refresh }, settings.queue.includes(id) ? settings.queue.filter(x => x !== id) : [...settings.queue, id]).then(() => setNote(settings.queue.includes(id) ? `${title} was taken off Up next.` : `${title} is in Up next.`), e => setError(message(e))) }} onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); void load(); void refresh() }} />}
  </div>
}

function AddDialog({ hosted, given, onClose, onFiles }: { hosted: boolean; given?: SharedIn | undefined; onClose: () => void; onFiles: (f: File[]) => void }) {
  const picker = useRef<HTMLInputElement>(null), [busy, setBusy] = useState<boolean | number>(false), [error, setError] = useState('')
  const submit = (path: string, body: object) => { setBusy(true); setError(''); api.post<Imported>(path, body).then(r => { onClose(); location.hash = `#/book/${r.document.id}` }, e => { setError(message(e)); setBusy(false) }) }
  const get = (b: FreeBook) => {
    setBusy(b.gutenberg); setError('')
    ;(async () => {
      const { document: { id }, existing } = await api.post<Imported>('/documents/url', { url: bookAddress(b) })
      // Skip the license at the front, unless this person has already begun the book.
      if (!existing) { const { document } = await api.get<{ document: AudreDocument }>(`/documents/${id}`), sentence = firstSentence(document.sections, b.start); if (sentence) await api.put(`/documents/${id}/position`, { sentence }) }
      location.hash = `#/book/${id}`
    })().catch(e => { setError(message(e)); setBusy(false) })
  }
  return <Dialog title="Add something to read" onClose={onClose}>
    {hosted && <p className="muted">What you add is sent to your {NAME} account, which opens it and reads it aloud. Only add what you may use this way.</p>}
    {given && fromLibrary(given.url) && <section className="offer" aria-label="From tlk.ai"><p><strong>{given.title || 'A free book'}</strong> <span className="muted">from the free books at tlk.ai</span></p><button className="primary" disabled={!!busy} onClick={() => submit('/documents/url', { url: given.url })}>{busy ? 'Adding…' : 'Add this book'}</button></section>}
    <button className="drop" onClick={() => picker.current!.click()}><strong>Choose files</strong><span>EPUB, PDF, DOCX, Markdown, HTML or text</span></button>
    <input ref={picker} type="file" hidden multiple accept=".epub,.pdf,.docx,.md,.markdown,.txt,.html,.htm,.xhtml" onChange={e => { if (e.target.files?.length) onFiles([...e.target.files]) }} />
    <form onSubmit={e => { e.preventDefault(); submit('/documents/url', { url: String(new FormData(e.currentTarget).get('url')) }) }}><label>Web address<div className="join"><input name="url" type="url" required placeholder="https://" defaultValue={given?.url} /><button disabled={!!busy}>Fetch</button></div></label><small className="muted">{NAME} contacts that website to get the page.</small></form>
    <p><a href="#/feeds" onClick={onClose}>Feeds and book catalogs</a></p>
    <form onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); submit('/documents/text', { title: d.get('title'), text: d.get('text') }) }}><label>Paste text<textarea name="text" rows={4} required defaultValue={given?.text} /></label><div className="join"><input name="title" aria-label="Title (optional)" placeholder="Title (optional)" defaultValue={given?.text ? given.title : ''} /><button disabled={!!busy}>Add text</button></div></form>
    {hosted && <p><a href="#/feeds/free" onClick={onClose}>Free books from tlk.ai</a></p>}
    {!hosted && <details className="free"><summary>Or start with a free classic</summary><ul className="jobs">{FREE_BOOKS.map(b => <li key={b.gutenberg}><div><strong>{b.title}</strong> <span className="muted">{b.author}, {b.published} · about {duration(b.hours * 3600)}</span></div><button disabled={!!busy} aria-label={`Get ${b.title}`} onClick={() => get(b)}>{busy === b.gutenberg ? 'Getting…' : 'Get'}</button></li>)}</ul>
      <small className="muted">From <a href="https://www.gutenberg.org" target="_blank" rel="noreferrer">Project Gutenberg</a>, which your computer contacts to get the book. These are in the public domain in the United States. If you live elsewhere, check your country’s rules.</small></details>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>
}

function RenameFolder({ name, taken, books, onClose, onSaved }: { name: string; taken: string[]; books: DocumentSummary[]; onClose: () => void; onSaved: (to: string | undefined) => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [to, setTo] = useState(name), clean = to.trim()
  const save = async (folder: string) => { setBusy(true); setError(''); try { for (const b of books) await api.patch(`/documents/${b.id}`, { folder }); onSaved(folder || undefined) } catch (e) { setError(message(e)); setBusy(false) } }
  return <Dialog title="Rename folder" onClose={onClose}><form onSubmit={e => { e.preventDefault(); void save(clean) }}><label>Name<input value={to} onChange={e => setTo(e.target.value)} maxLength={100} required /></label>
    {clean !== name && taken.includes(clean) && <p className="muted">There is already a folder with that name. The books will be put together.</p>}{error && <p className="error" role="alert">{error}</p>}<button className="primary" disabled={busy || !clean}>Save</button></form>
    <div className="danger"><button disabled={busy} onClick={() => void save('')}>Remove the folder and keep its books</button></div></Dialog>
}

function EditDialog({ hosted, folders, book, queued, onQueue, onClose, onSaved }: { hosted: boolean; queued: boolean; onQueue: () => void; folders: string[]; book: DocumentSummary; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState(''), [confirm, setConfirm] = useState(false), [again, setAgain] = useState('')
  const reread = () => { setError(''); setAgain('Reading the file…'); api.post<Imported>(`/documents/${book.id}/reread`, {}).then(async r => { const device = !!r.updated && !!snapshot().kept[book.id]; if (device) await unkeep(book.id); setAgain(r.updated ? `The text was replaced. Your place and notes were kept.${device ? ' Save it on this device again to listen offline.' : ''}` : `Nothing changed. This is already the best reading ${NAME} has.`) }, e => { setAgain(''); setError(message(e)) }) }
  const run = (work: Promise<unknown>) => work.then(onSaved, e => setError(message(e)))
  return <Dialog title="Edit details" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget), cover = d.get('cover') as File; void run((async () => {
      await api.patch(`/documents/${book.id}`, { title: d.get('title'), author: d.get('author'), tags: String(d.get('tags')).split(',').map(t => t.trim()).filter(Boolean), folder: d.get('folder') })
      if (cover?.size) await request(`/documents/${book.id}/cover`, { method: 'PUT', body: cover })
    })()) }}>
      <label>Title<input name="title" defaultValue={book.title} required /></label><label>Author<input name="author" defaultValue={book.author} /></label><label>Folder<input name="folder" list="folders" defaultValue={book.folder ?? ''} maxLength={100} placeholder="None" autoComplete="off" /></label><datalist id="folders">{folders.map(f => <option key={f} value={f} />)}</datalist><label>Tags, separated by commas<input name="tags" defaultValue={book.tags.join(', ')} /></label><label>Cover picture<input name="cover" type="file" accept="image/jpeg,image/png,image/webp" /></label>
      {error && <p className="error" role="alert">{error}</p>}<button className="primary">Save</button></form>
    <div className="danger"><button onClick={onQueue}>{queued ? 'Take off Up next' : 'Add to Up next'}</button><a href={`/api/v1/documents/${book.id}/original`} download>Download the original file</a>{canReread(book) && <button disabled={again === 'Reading the file…'} onClick={reread}>Read the file again</button>}{again && <p role="status" className="muted">{again}</p>}{!hosted && <button onClick={() => void run(api.delete(`/documents/${book.id}/audio`))}>Delete its audio only</button>}
      {confirm ? <button className="destructive" onClick={() => void run(api.delete(`/documents/${book.id}`).then(() => unkeep(book.id)))}>Delete the book, notes and audio for good</button> : <button className="destructive" onClick={() => setConfirm(true)}>Delete book…</button>}</div>
  </Dialog>
}
