// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, message, type Settings, type Status } from './api.ts'
import { LibraryView } from './library.tsx'
import { Reader } from './reader.tsx'
import { SettingsView } from './settings.tsx'
import { Mark } from './ui.tsx'
import './style.css'

const route = () => { const [, page = '', id = ''] = location.hash.split('/'); return { page, id } }

function SignIn({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState('')
  return <main className="signin"><Mark /><h1>Open your library</h1>
    <form onSubmit={e => { e.preventDefault(); const password = String(new FormData(e.currentTarget).get('password')); api.post('/session', { password }).then(onDone, x => setError(message(x))) }}>
      <label>Password<input name="password" type="password" autoComplete="current-password" required autoFocus /></label>
      {error && <p className="error" role="alert">{error}</p>}<button className="primary">Open</button></form></main>
}

function App() {
  const [at, setAt] = useState(route), [status, setStatus] = useState<Status>(), [settings, setSettings] = useState<Settings>(), [locked, setLocked] = useState(false), [error, setError] = useState('')
  const refresh = useCallback(() => Promise.all([api.get<Status>('/status'), api.get<Settings>('/settings')]).then(([a, b]) => { setStatus(a); setSettings(b); setError('') }, e => setError(message(e))), [])
  useEffect(() => {
    const move = () => { setAt(route()); window.scrollTo(0, 0) }, lock = () => setLocked(true)
    addEventListener('hashchange', move); addEventListener('audre:signin', lock); void refresh()
    return () => { removeEventListener('hashchange', move); removeEventListener('audre:signin', lock) }
  }, [refresh])
  const installing = !!status?.model.installing
  useEffect(() => { if (!installing) return; const t = setInterval(() => void refresh(), 700); return () => clearInterval(t) }, [installing, refresh])
  useEffect(() => { if (at.page !== 'book') document.title = 'Audre.ai - Free AI Audio Reader' }, [at.page])

  if (locked) return <SignIn onDone={() => { setLocked(false); void refresh() }} />
  if (!status || !settings) return <main className="signin" aria-busy={!error}><Mark />{error && <><p role="alert">{error}</p><button className="primary" onClick={() => void refresh()}>Try again</button></>}</main>
  const shared = { status, settings, refresh }
  return at.page === 'book' && at.id ? <Reader key={at.id} id={at.id} {...shared} /> : at.page === 'settings' ? <SettingsView {...shared} /> : <LibraryView {...shared} />
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
