// SPDX-License-Identifier: AGPL-3.0-only
/** Websites and book catalogs a person follows. Nothing is fetched until they open one. */
import { useCallback, useEffect, useState } from 'react'
import type { Feed, FeedEntry } from '../../../packages/ingest/src/feed.ts'
import { LIBRARY_CATALOG } from './catalog.ts'
import { api, message, type DocumentSummary, type Imported } from './api.ts'
import { NAME } from './brand.ts'
import { Header, type Shared } from './library.tsx'

/** `free` opens our own library, without following it. */
export function Feeds({ status, settings, refresh, free }: Shared & { free?: boolean }) {
  const [path, setPath] = useState<{ url: string; saved: string }[]>([]), [feed, setFeed] = useState<Feed>(), [busy, setBusy] = useState(free ? LIBRARY_CATALOG : ''), [error, setError] = useState(''), [mine, setMine] = useState<Map<string, string>>(new Map()), [note, setNote] = useState('')
  const feeds = settings.feeds, at = path.at(-1), fail = (e: unknown) => { setError(message(e)); setBusy('') }
  const known = useCallback(() => api.get<DocumentSummary[]>('/documents').then(all => setMine(new Map(all.flatMap(b => b.sourceUrl ? [[b.sourceUrl, b.id]] : []))), () => {}), [])
  useEffect(() => { void known() }, [known])
  const show = async (next: { url: string; saved: string }[]) => { setError(''); setNote(''); const to = next.at(-1); if (!to) { setPath([]); setFeed(undefined); return } setBusy(to.url); try { setFeed(await api.post<Feed>('/feeds/read', { url: to.url, ...(to.url === to.saved ? {} : { from: to.saved }) })); setPath(next); setBusy(''); scrollTo(0, 0) } catch (e) { fail(e) } }
  useEffect(() => { if (free) void show([{ url: LIBRARY_CATALOG, saved: LIBRARY_CATALOG }]) }, [])
  const more = async () => { setBusy('more'); setError(''); try { const next = await api.post<Feed>('/feeds/read', { url: feed!.next, from: at!.saved }); setFeed({ ...feed!, next: next.next, entries: [...feed!.entries, ...next.entries] }); setBusy('') } catch (e) { fail(e) } }
  const follow = async (url: string) => { setBusy('add'); setError(''); try { const f = await api.post<Feed>('/feeds/read', { url }); if (!feeds.some(x => x.url === f.url)) { await api.patch('/settings', { feeds: [...feeds, { url: f.url, title: f.title || new URL(f.url).host }] }); await refresh() } setFeed(f); setPath([{ url: f.url, saved: f.url }]); setBusy('') } catch (e) { fail(e) } }
  const get = async (e: FeedEntry) => { setBusy(e.url); setError(''); try { const { document } = await api.post<Imported>('/documents/url', { url: e.url, feed: at!.saved }); setMine(m => new Map(m).set(e.url, document.id)); setNote(`${document.title} is in your library.`); setBusy('') } catch (x) { fail(x) } }
  const date = (d: string | null) => d && new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }), problem = error && <p className="error" role="alert">{error}</p>
  return <div className="page"><Header /><main className="settings">
    {feed && at ? <section className="feed" aria-busy={!!busy}><p><button className="text-button" onClick={() => { if (free && path.length === 1) location.hash = '#/'; else void show(path.slice(0, -1)) }}>Back</button></p><h1>{feed.title || new URL(feed.url).host}</h1>{problem}<p role="status" className="muted">{note}</p>
        {feed.entries.length ? <ul className="jobs">{feed.entries.map((e, i) => <li key={`${e.url} ${i}`}><div><strong>{e.title}</strong>{(e.author || e.published) && <span className="muted"> {[e.author, e.kind === 'page' && date(e.published)].filter(Boolean).join(' · ')}</span>}{e.summary && <p className="muted">{e.summary}</p>}</div>
          {mine.has(e.url) ? <a className="button" href={`#/book/${mine.get(e.url)}`} aria-label={`Listen to ${e.title}`}>Listen</a> : e.kind === 'catalog' ? <button disabled={!!busy} aria-label={`Open ${e.title}`} onClick={() => void show([...path, { url: e.url, saved: at.saved }])}>Open</button> : e.kind === 'other' ? <span className="muted">Cannot be opened</span> : <button disabled={!!busy} aria-label={`Get ${e.title}`} onClick={() => void get(e)}>{busy === e.url ? 'Getting…' : 'Get'}</button>}</li>)}</ul> : <p>There is nothing in this list.</p>}
        {feed.next && <p><button disabled={!!busy} onClick={() => void more()}>Show more</button></p>}
        {path.length === 1 && feeds.some(f => f.url === at.saved) && <p><button className="destructive" disabled={!!busy} onClick={() => void api.patch('/settings', { feeds: feeds.filter(f => f.url !== at.saved) }).then(async () => { await refresh(); await show([]) }, fail)}>Stop following</button></p>}</section>
      : free && busy ? <p role="status" className="muted">Opening the free books…</p> : <section className="feed"><h1>Feeds and catalogs</h1><p className="muted">Follow a website’s RSS or Atom feed, or a book catalog in the OPDS format. {status.hosted ? 'A catalog on your home network cannot be reached from here.' : 'Calibre’s content server works too, on this computer or your home network.'} {NAME} looks only when you open one.</p>
        {feeds.length > 0 && <ul className="jobs">{feeds.map(f => <li key={f.url}><div><strong>{f.title}</strong> <span className="muted">{new URL(f.url).host}</span></div><button disabled={!!busy} aria-label={`Open ${f.title}`} onClick={() => void show([{ url: f.url, saved: f.url }])}>{busy === f.url ? 'Opening…' : 'Open'}</button></li>)}</ul>}
        <form className="form" onSubmit={e => { e.preventDefault(); void follow(String(new FormData(e.currentTarget).get('url')).trim()) }}><label>Address of the feed, or of the website<div className="join"><input name="url" type="url" required placeholder="https://" /><button className="primary" disabled={!!busy}>{busy === 'add' ? 'Looking…' : 'Follow'}</button></div></label></form>{problem}
        <p className="muted">Only add what you may use this way.</p></section>}
  </main></div>
}
