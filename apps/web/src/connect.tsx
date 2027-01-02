// SPDX-License-Identifier: AGPL-3.0-only
/** The page where a person decides whether an assistant may read their library. The assistant's website sends them here. */
import { useCallback, useEffect, useState } from 'react'
import { type Session, SignIn, Top } from './account.tsx'
import { api, ApiError, message } from './api.ts'
import { NAME, TLK } from './brand.ts'
import { belongsTo } from './offline.ts'

interface Asking { name: string; host: string; local: boolean }
const asked = Object.fromEntries(new URLSearchParams(location.search))

export function Connect() {
  const [who, setWho] = useState<Asking>(), [email, setEmail] = useState(''), [locked, setLocked] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    document.title = `Connect an assistant - ${TLK ? NAME : 'Audre.ai'}`
    return api.get<Session>('/session').then(async s => { if (!s.signedIn) { setLocked(true); return } await belongsTo(s.account); setEmail(s.email ?? ''); setWho(await api.get<Asking>(`/connect${location.search}`)); setLocked(false) }).catch((e: unknown) => { if (e instanceof ApiError && e.status === 401) setLocked(true); else { setLocked(false); setError(message(e)) } })
  }, [])
  useEffect(() => { void load() }, [load])
  const say = (allow: boolean) => { setBusy(true); setError(''); api.post<{ go: string }>('/connect', { asked, allow }).then(r => location.replace(r.go), e => { setError(message(e)); setBusy(false) }) }
  if (locked) return <SignIn onDone={() => void load()} />
  if (!who) return <main className="signin" aria-busy={!error}><Top />{error && <><h1>This assistant cannot connect</h1><p role="alert">{error}</p><p><a href="/">Open your library</a></p></>}</main>
  return <main className="signin allow"><Top /><h1>Let {who.local ? 'a program on this computer' : who.host} read your library?</h1>
    <p>It calls itself <strong>{who.name}</strong>. {who.local ? `${NAME} cannot check that.` : <>Afterwards you go to <strong>{who.host}</strong>.</>}</p><p>Go on only if you just started this yourself. If someone sent you here, choose Cancel.</p>
    <ul><li>It can search and read all your books and notes, whenever it wants to.</li><li>It cannot add, change or delete anything, or see your password or payments.</li><li>The company behind it receives every passage it reads.</li></ul>
    <p className="muted">Signed in as {email}. You can end this at any time under Settings.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <p className="row"><button className="primary" disabled={busy} onClick={() => say(true)}>Allow</button><button disabled={busy} onClick={() => say(false)}>Cancel</button></p></main>
}
