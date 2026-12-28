// SPDX-License-Identifier: AGPL-3.0-only
/** Everything that only exists when Audre is a hosted service: accounts, invitations and usage. */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, message } from './api.ts'
import { Dialog, Mark, megabytes } from './ui.tsx'

export interface Session { passwordRequired: boolean; signedIn: boolean; hosted?: boolean; email?: string }
interface AccountInfo { email: string; usage: { hours: number; bytes: number }; limits: { hours: number; storageGigabytes: number }; sessions: { id: string; name: string | null; createdAt: string; usedAt: string; current: boolean }[] }

const read = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const d = new FormData(e.currentTarget); return (name: string) => String(d.get(name) ?? '') }
const NewPassword = ({ label = 'Password' }: { label?: string }) => <label>{label}<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required aria-describedby="password-hint" /><small id="password-hint" className="muted">At least 12 characters.</small></label>

/** The one form on an otherwise empty page. */
function Gate({ title, button, submit, onDone, children, after }: { title: string; button: string; submit: (field: (name: string) => string) => Promise<unknown>; onDone: () => void; children: ReactNode; after?: ReactNode }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return <main className="signin"><Mark /><h1>{title}</h1>
    <form onSubmit={e => { const field = read(e); setBusy(true); setError(''); submit(field).then(onDone, x => { setError(message(x)); setBusy(false) }) }}>
      {children}{error && <p className="error" role="alert">{error}</p>}<button className="primary" disabled={busy}>{button}</button></form>{after}</main>
}

export function SignIn({ onDone }: { onDone: () => void }) {
  const [session, setSession] = useState<Session>()
  useEffect(() => { api.get<Session>('/session').then(setSession, () => setSession({ passwordRequired: true, signedIn: false })) }, [])
  if (!session) return <main className="signin" aria-busy="true"><Mark /></main>
  return <Gate title="Open your library" button={session.hosted ? 'Sign in' : 'Open'} onDone={onDone} submit={f => api.post('/session', session.hosted ? { email: f('email'), password: f('password') } : { password: f('password') })}
    after={session.hosted && <p className="muted">New accounts need an invitation. Forgot your password? Ask whoever invited you for a new link.</p>}>
    {session.hosted && <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>}
    <label>Password<input name="password" type="password" autoComplete="current-password" required autoFocus={!session.hosted} /></label></Gate>
}

/** Opened from a link. The secret is after the #, so it never reaches a server log. */
export function Invited({ kind, secret, onDone }: { kind: 'join' | 'reset'; secret: string; onDone: () => void }) {
  return kind === 'join'
    ? <Gate title="Create your account" button="Create account" onDone={onDone} submit={f => api.post('/account', { invite: secret, email: f('email'), password: f('password') })}>
        <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label><NewPassword />
        <label className="check"><input type="checkbox" required />I understand that the books I add are sent to this service, which opens them and reads them aloud for me.</label></Gate>
    : <Gate title="Choose a new password" button="Save and sign in" onDone={onDone} submit={f => api.post('/account/reset', { link: secret, password: f('password') })} after={<p className="muted">This signs you out everywhere else.</p>}><NewPassword label="New password" /></Gate>
}

const day = (d: string) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' })
export function AccountSection() {
  const [account, setAccount] = useState<AccountInfo>(), [note, setNote] = useState<{ text: string; bad?: boolean }>(), [panel, setPanel] = useState<'password' | 'token' | 'delete'>(), [secret, setSecret] = useState('')
  const load = useCallback(() => api.get<AccountInfo>('/account').then(setAccount, e => setNote({ text: message(e), bad: true })), [])
  useEffect(() => { void load() }, [load])
  const act = (work: Promise<unknown>, done: string) => work.then(async () => { await load(); setPanel(undefined); setNote({ text: done }) }, e => setNote({ text: message(e), bad: true }))
  if (!account) return <section aria-busy={!note}><h2>Account</h2>{note && <p className="error" role="alert">{note.text}</p>}</section>
  const { usage, limits, sessions } = account, amount = (hours: number) => hours < 1 ? `${Math.round(hours * 60)} min` : `${Math.round(hours * 10) / 10} h`, inUse = <p role="status" className={note?.bad ? 'error' : 'muted note'}>{note?.text}</p>
  return <section><h2>Account</h2><p>Signed in as <strong>{account.email}</strong></p>{!panel && inUse}
    <label>New speech this month: {amount(usage.hours)} of {amount(limits.hours)}<progress value={usage.hours} max={limits.hours || 1} /></label><small className="muted">Listening again to speech already made does not count. At the limit, new speech stops until next month. Nothing extra is charged.</small>
    <label>Storage: {megabytes(usage.bytes)} of {megabytes(limits.storageGigabytes * 1e9)}<progress value={usage.bytes} max={limits.storageGigabytes * 1e9 || 1} /></label>
    <h3>Where you are signed in</h3>
    <ul className="jobs">{sessions.map(s => <li key={s.id}><div><strong>{s.name ?? 'Browser'}</strong> <span className="muted">{s.current ? 'This one' : `Last used ${day(s.usedAt)}`}</span></div>{!s.current && <button aria-label={`Sign out ${s.name ?? 'browser'}, last used ${day(s.usedAt)}`} onClick={() => void act(api.delete(`/account/sessions/${s.id}`), 'Signed out there.')}>Sign out</button>}</li>)}</ul>
    <p className="row"><button onClick={() => void api.delete('/session').then(() => location.reload())}>Sign out</button><button onClick={() => { setNote(undefined); setPanel('password') }}>Change password</button><button onClick={() => { setNote(undefined); setSecret(''); setPanel('token') }}>Create an access key</button><button className="destructive" onClick={() => { setNote(undefined); setPanel('delete') }}>Delete account…</button></p>
    {panel === 'password' && <Dialog title="Change password" onClose={() => setPanel(undefined)}><form onSubmit={e => { const f = read(e); void act(api.post('/account/password', { current: f('current'), password: f('password') }), 'Password changed. You are signed out everywhere else.') }}>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label><NewPassword label="New password" />{inUse}<button className="primary">Change password</button></form></Dialog>}
    {panel === 'token' && <Dialog title="Create an access key" onClose={() => { setPanel(undefined); setSecret('') }}>{secret ? <div className="form"><p>Copy this key now. It is not shown again.</p><input readOnly aria-label="Access key" value={secret} onFocus={e => e.target.select()} /><p className="muted">Anyone with it can open your library. Sign it out in the list above to end it.</p></div>
      : <form onSubmit={e => { const f = read(e); api.post<{ token: string }>('/account/tokens', { name: f('name'), password: f('password') }).then(async r => { setNote(undefined); setSecret(r.token); await load() }, x => setNote({ text: message(x), bad: true })) }}><p className="muted">For your own scripts. It works for a year.</p><label>Name<input name="name" required maxLength={60} /></label><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{inUse}<button className="primary">Create</button></form>}</Dialog>}
    {panel === 'delete' && <Dialog title="Delete your account" onClose={() => setPanel(undefined)}><form onSubmit={e => { const f = read(e); request(f('password')) }}><p>This deletes your books, notes, places and audio from this service for good. Back up your library first if you want to keep it.</p><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{inUse}<button className="destructive">Delete everything</button></form></Dialog>}
  </section>
  function request(password: string) { api.remove('/account', { password }).then(() => { location.hash = '#/'; location.reload() }, x => setNote({ text: message(x), bad: true })) }
}
