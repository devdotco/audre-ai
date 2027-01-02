// SPDX-License-Identifier: AGPL-3.0-only
/** Signing in with a fingerprint, a face, a screen lock or a security key. */
import { useEffect, useState } from 'react'
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import { api, ApiError, message } from './api.ts'
import { NAME } from './brand.ts'
import { Dialog } from './ui.tsx'

/** Closing the browser's own window is a choice, not a fault. */
const said = (e: unknown) => e instanceof ApiError ? message(e) : (e as Error).name === 'InvalidStateError' ? 'This device already has a passkey for your account.' : ['NotAllowedError', 'AbortError'].includes((e as Error).name) ? 'No passkey was used.' : 'Your browser could not use a passkey here.'

export function PasskeySignIn({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  if (!browserSupportsWebAuthn()) return null
  const go = async () => { setBusy(true); setError(''); try { await api.post('/session/passkey', await startAuthentication({ optionsJSON: await api.post<PublicKeyCredentialRequestOptionsJSON>('/session/passkey/question') })); onDone() } catch (e) { setError(said(e)); setBusy(false) } }
  return <div className="passkey"><button type="button" disabled={busy} onClick={() => void go()}>Sign in with a passkey</button>{error && <p role="status" className="muted">{error}</p>}</div>
}

interface Passkey { id: string; name: string; createdAt: string; usedAt: string | null }
const day = (d: string) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' })
export function PasskeyList() {
  const [keys, setKeys] = useState<Passkey[]>(), [adding, setAdding] = useState(false), [error, setError] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const load = () => api.get<Passkey[]>('/account/passkeys').then(setKeys, () => {})
  useEffect(() => { void load() }, [])
  if (!keys || (!keys.length && !browserSupportsWebAuthn())) return null
  const add = async (name: string, password: string) => { setBusy(true); setError(''); try { setKeys(await api.post<Passkey[]>('/account/passkeys', { name, response: await startRegistration({ optionsJSON: await api.post<PublicKeyCredentialCreationOptionsJSON>('/account/passkeys/question', { password }) }) })); setAdding(false); setNote('Passkey added. You can use it the next time you sign in.') } catch (e) { setError(said(e)) } finally { setBusy(false) } }
  return <><h3>Passkeys</h3><p className="muted">Sign in with your fingerprint, face or screen lock, without typing your password or a code.</p>
    {keys.length > 0 && <ul className="jobs">{keys.map(k => <li key={k.id}><div><strong>{k.name}</strong> <span className="muted">{k.usedAt ? `Last used ${day(k.usedAt)}` : `Added ${day(k.createdAt)}`}</span></div><button aria-label={`Remove passkey ${k.name}`} onClick={() => void api.delete(`/account/passkeys/${encodeURIComponent(k.id)}`).then(() => { setNote('Passkey removed.'); return load() }, e => setNote(message(e)))}>Remove</button></li>)}</ul>}
    {browserSupportsWebAuthn() && <p><button onClick={() => { setError(''); setNote(''); setAdding(true) }}>Add a passkey</button></p>}<p role="status" className="muted note">{note}</p>
    {adding && <Dialog title="Add a passkey" onClose={() => setAdding(false)}><form onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); void add(String(d.get('name')).trim(), String(d.get('password'))) }}><p className="muted">Your device will ask you to confirm. The passkey stays with your device or your password manager, and {NAME} never receives your fingerprint or face.</p>
      <label>Name<input name="name" required maxLength={60} placeholder="My phone" /></label><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{error && <p className="error" role="alert">{error}</p>}<button className="primary" disabled={busy}>Continue</button></form></Dialog>}</>
}
