// SPDX-License-Identifier: AGPL-3.0-only
'use client'
import { useEffect, useState } from 'react'

export interface Entry { id: string; title: string; author: string; year: string; hours: number; length: string; summary: string; genres: string[]; cover: boolean }
const LENGTHS: [string, string, (h: number) => boolean][] = [['short', 'Under 4 hours', h => h < 4], ['medium', '4 to 8 hours', h => h >= 4 && h <= 8], ['long', 'Over 8 hours', h => h > 8]]
/** "Bronte" finds Brontë, and "alices" finds Alice’s. */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f’'.]/g, '').toLowerCase()
export function Cover({ id, title, author, cover, eager }: Pick<Entry, 'id' | 'title' | 'author' | 'cover'> & { eager?: boolean }) {
  return cover ? <img className="cover" src={`/library/${id}.jpg`} alt="" width={400} height={600} loading={eager ? 'eager' : 'lazy'} /> : <span className="cover plain" aria-hidden="true"><b>{title}</b><span>{author}</span></span>
}
/** Every book is in the page, and the search only hides some. What people look for stays in their browser. */
export function Shelf({ books }: { books: Entry[] }) {
  const [q, setQ] = useState(''), [genre, setGenre] = useState(''), [length, setLength] = useState('')
  useEffect(() => { const u = new URLSearchParams(location.hash.slice(1)); setQ(u.get('q') ?? ''); setGenre(u.get('subject') ?? ''); setLength(u.get('length') ?? '') }, [])
  const change = (next: { q?: string; genre?: string; length?: string }) => {
    const now = { q, genre, length, ...next }; setQ(now.q); setGenre(now.genre); setLength(now.length)
    // After the #, so it can be kept or shared, and is never sent to us.
    const u = new URLSearchParams([['q', now.q.trim()], ['subject', now.genre], ['length', now.length]].filter(([, v]) => v) as [string, string][]).toString(); history.replaceState(null, '', u ? `#${u}` : location.pathname)
  }
  const words = plain(q).split(/\s+/).filter(Boolean), fits = LENGTHS.find(l => l[0] === length)?.[2]
  const found = new Set(books.filter(b => { const all = plain([b.title, b.author, b.year, b.summary, ...b.genres].join(' ')); return words.every(w => all.includes(w)) && (!genre || b.genres.includes(genre)) && (!fits || fits(b.hours)) }).map(b => b.id))
  const genres = [...new Set(books.flatMap(b => b.genres))].sort()
  return <section className="library" aria-label="Free books">
    <form role="search" onSubmit={e => e.preventDefault()}>
      <label className="grow">Search<input type="search" value={q} onChange={e => change({ q: e.target.value })} placeholder="Title, author or subject" autoComplete="off" /></label>
      <label>Subject<select value={genre} onChange={e => change({ genre: e.target.value })}><option value="">All subjects</option>{genres.map(g => <option key={g}>{g}</option>)}</select></label>
      <label>Length<select value={length} onChange={e => change({ length: e.target.value })}><option value="">Any length</option>{LENGTHS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
    </form>
    <p className="count" role="status">{found.size === books.length ? `${books.length} books` : `${found.size} of ${books.length} books`}</p>
    {!found.size && <p className="none">No book here matches that. <button onClick={() => change({ q: '', genre: '', length: '' })}>Show all books</button> or look in <a href="#more">the other places below</a>.</p>}
    <ul className="shelf">{books.map(b => <li key={b.id} hidden={!found.has(b.id)}><a href={`/books/${b.id}`}><Cover {...b} /><b>{b.title}</b></a><p>{b.author}, {b.year}</p><p>About {b.length}</p></li>)}</ul>
  </section>
}
/** Copies the address of the file, to paste into Audre. */
export function Copy({ address }: { address: string }) {
  const [done, setDone] = useState<'yes' | 'no'>()
  return <><button className="button" onClick={() => navigator.clipboard.writeText(address).then(() => setDone('yes'), () => setDone('no'))}>Copy the book’s address</button><span role="status" className="copied">{done === 'yes' ? 'Copied.' : done === 'no' ? `Copy this instead: ${address}` : ''}</span></>
}
