// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Invited, SignIn } from './account.tsx'
import { AdminView } from './admin.tsx'
import { api, message, type Settings, type Status } from './api.ts'
import { Feeds } from './feeds.tsx'
import { LibraryView } from './library.tsx'
import { Reader } from './reader.tsx'
import { SettingsView } from './settings.tsx'
import { Mark } from './ui.tsx'
import './style.css'

const route = () => { const [, page = '', id = ''] = location.hash.split('/'); return { page, id } }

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

  if ((at.page === 'join' || at.page === 'start' || at.page === 'reset' || at.page === 'email') && at.id) return <Invited kind={at.page} secret={at.id} onDone={() => { history.replaceState(null, '', '#/'); setAt(route()); setLocked(false); void refresh() }} />
  if (locked) return <SignIn onDone={() => { setLocked(false); void refresh() }} />
  if (!status || !settings) return <main className="signin" aria-busy={!error}><Mark />{error && <><p role="alert">{error}</p><button className="primary" onClick={() => void refresh()}>Try again</button></>}</main>
  const shared = { status, settings, refresh }
  return at.page === 'book' && at.id ? <Reader key={at.id} id={at.id} {...shared} /> : at.page === 'settings' ? <SettingsView {...shared} /> : at.page === 'admin' && status.hosted?.admin ? <AdminView /> : at.page === 'feeds' ? <Feeds {...shared} /> : <LibraryView {...shared} />
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
