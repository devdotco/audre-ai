// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { api, message } from './api.ts'

interface Found { results: { documentId: string; title: string; sentence: number; text: string }[]; more: boolean }
/** Words found in the text of every book. It only looks when asked, because it opens each book. */
export function Passages({ words }: { words: string }) {
  const [found, setFound] = useState<Found>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { setFound(undefined); setError('') }, [words])
  const look = () => { setBusy(true); setError(''); api.get<Found>(`/search?q=${encodeURIComponent(words)}`).then(setFound, e => setError(message(e))).finally(() => setBusy(false)) }
  const mark = (t: string) => { const at = t.toLowerCase().indexOf(words.toLowerCase()); return at < 0 ? t : <>{t.slice(0, at)}<mark>{t.slice(at, at + words.length)}</mark>{t.slice(at + words.length)}</> }
  if (!found) return <p className="inside"><button disabled={busy} onClick={look}>{busy ? 'Looking…' : `Look for “${words}” inside every book`}</button>{error && <span className="error" role="alert"> {error}</span>}</p>
  return <section className="inside" aria-label="Inside your books"><h2>Inside your books</h2><p role="status" className="muted">{found.results.length ? `${found.results.length} ${found.results.length === 1 ? 'passage' : 'passages'}${found.more ? ', and there are more. Add a word to narrow it down.' : ''}` : 'No book has these words.'}</p>
    <ul className="notes">{found.results.map(r => <li key={`${r.documentId}-${r.sentence}`}><a className="passage" href={`#/book/${r.documentId}/${r.sentence}`}><small>{r.title}</small>{mark(r.text)}</a></li>)}</ul></section>
}
