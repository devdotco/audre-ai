// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FromTlk, Invited, type Session, SignIn, Top } from './account.tsx'
import { AdminView } from './admin.tsx'
import { api, message, type Settings, type Status } from './api.ts'
import { TLK } from './brand.ts'
import { Connect } from './connect.tsx'
import { Feeds } from './feeds.tsx'
import { LibraryView } from './library.tsx'
import { belongsTo, sendPlaces, startOffline } from './offline.ts'
import { Reader } from './reader.tsx'
import { SettingsView } from './settings.tsx'
import '@fontsource/atkinson-hyperlegible/400.css'
import '@fontsource/atkinson-hyperlegible/700.css'
import '@fontsource/opendyslexic/400.css'
import '@fontsource/opendyslexic/700.css'
import './style.css'
import './suite.css'

const route = () => { const [, page = '', id = '', then = ''] = location.hash.split('/'); return { page, id, then } }
/** Something sent here from another app's Share menu. The address bar is cleaned at once, so a reload does not add it again. */
export interface SharedIn { url: string; title: string; text: string }
const given = (() => {
  const q = new URLSearchParams(location.search), text = q.get('text') ?? '', url = q.get('url') || /https?:\/\/\S+/.exec(text)?.[0] || ''; if (!text && !url) return undefined
  history.replaceState(null, '', '/#/'); return { url, title: q.get('title') ?? '', text: url ? '' : text }
})()
startOffline()

function App() {
  const [at, setAt] = useState(route), [status, setStatus] = useState<Status>(), [settings, setSettings] = useState<Settings>(), [locked, setLocked] = useState(false), [error, setError] = useState(''), [sharedIn, setSharedIn] = useState<SharedIn | undefined>(given), [online, setOnline] = useState(navigator.onLine)
  const refresh = useCallback(() => Promise.all([api.get<Status>('/status'), api.get<Settings>('/settings')]).then(([a, b]) => { setStatus(a); setSettings(b); setError('') }, e => setError(message(e))), [])
  useEffect(() => {
    const move = () => { setAt(route()); window.scrollTo(0, 0) }, lock = () => setLocked(true)
    addEventListener('hashchange', move); addEventListener('audre:signin', lock); void refresh()
    return () => { removeEventListener('hashchange', move); removeEventListener('audre:signin', lock) }
  }, [refresh])
  useEffect(() => { const change = () => { setOnline(navigator.onLine); if (navigator.onLine) void sendPlaces() }; addEventListener('online', change); addEventListener('offline', change); return () => { removeEventListener('online', change); removeEventListener('offline', change) } }, [])
  const who = status?.hosted?.account, ready = !!status
  useEffect(() => { if (ready) void belongsTo(who).then(sendPlaces) }, [who, ready])
  const installing = !!status?.model.installing
  useEffect(() => { if (!installing) return; const t = setInterval(() => void refresh(), 700); return () => clearInterval(t) }, [installing, refresh])
  useEffect(() => { if (at.page !== 'book') document.title = TLK ? 'Your library - TLK.ai Books' : 'Audre.ai - Free AI Audio Reader' }, [at.page])

  // Someone else may have signed in, so what is kept here for the last person goes before anything is shown.
  const enter = () => void api.get<Session>('/session').then(s => belongsTo(s.account), () => {}).then(() => { setLocked(false); void refresh() })
  if ((at.page === 'join' || at.page === 'start' || at.page === 'reset' || at.page === 'email') && at.id) return <Invited kind={at.page} secret={at.id} onDone={() => { history.replaceState(null, '', '#/'); setAt(route()); enter() }} />
  if (at.page === 'tlk') return <FromTlk key={at.id} pass={at.id} onDone={() => { history.replaceState(null, '', '#/'); setAt(route()); enter() }} />
  if (locked) return <SignIn onDone={enter} />
  if (!status || !settings) return <main className="signin" aria-busy={!error}><Top />{error && <><p role="alert">{error}</p><button className="primary" onClick={() => void refresh()}>Try again</button></>}</main>
  const shared = { status, settings, refresh }
  return <>{!online && status.hosted && <p className="offline" role="status">You are offline. Books saved on this device still play.</p>}{at.page === 'book' && at.id ? <Reader key={at.id} id={at.id} start={at.then === 'play'} to={/^\d+$/.test(at.then) ? Number(at.then) : undefined} {...shared} /> : at.page === 'settings' ? <SettingsView {...shared} /> : at.page === 'admin' && status.hosted?.admin ? <AdminView /> : at.page === 'feeds' ? <Feeds key={at.id} {...shared} free={at.id === 'free'} /> : <LibraryView {...shared} given={sharedIn} onGiven={() => setSharedIn(undefined)} />}</>
}
createRoot(document.getElementById('root')!).render(<StrictMode>{location.pathname === '/oauth/authorize' ? <Connect /> : <App />}</StrictMode>)
