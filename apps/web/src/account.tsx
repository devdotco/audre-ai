// SPDX-License-Identifier: AGPL-3.0-only
/** Everything that only exists when Audre is a hosted service: accounts, invitations and usage. */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, ApiError, message, request } from './api.ts'
import { NAME, TLK } from './brand.ts'
import { forget } from './offline.ts'
import { PasskeyList, PasskeySignIn } from './passkeys.tsx'
import { SuiteBrand } from './suite.tsx'
import { Dialog, Mark, megabytes, plural } from './ui.tsx'

/** What stands above a form on an otherwise empty page. */
export const Top = () => TLK ? <header className="top suite alone"><SuiteBrand /></header> : <Mark />

interface Legal { terms: string; privacy: string; version: string }
export interface Session { passwordRequired: boolean; signedIn: boolean; hosted?: boolean; account?: string; email?: string; signUp?: boolean; mail?: boolean; /** Where TLK.ai signs people in to this service. */ entrance?: string; legal?: Legal | null }
interface AccountInfo { email: string; blocked: { id: string; title: string; at: string }[]; twoStep: { available: boolean; on: boolean }; usage: { hours: number; bytes: number }; limits: { hours: number; storageGigabytes: number }; sessions: { id: string; name: string | null; device?: string; /** An assistant's key. */ reading: boolean; createdAt: string; usedAt: string; current: boolean }[] }

const read = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const d = new FormData(e.currentTarget); return (name: string) => String(d.get(name) ?? '') }
const NewPassword = ({ label = 'Password' }: { label?: string }) => <div><label>{label}<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required aria-describedby="password-hint" /></label><small id="password-hint" className="muted">At least 12 characters.</small></div>

/** The one form on an otherwise empty page. */
function Gate({ title, note, button, submit, onDone, children, after }: { title: string; note?: string | undefined; button: string; submit: (field: (name: string) => string) => Promise<unknown>; onDone: () => void; children: ReactNode; after?: ReactNode }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return <main className="signin"><Top /><h1>{title}</h1>{note && <p className="muted">{note}</p>}
    <form onSubmit={e => { const field = read(e); setBusy(true); setError(''); submit(field).then(onDone, x => { setError(message(x)); setBusy(false) }) }}>
      {children}{error && <p className="error" role="alert">{error}</p>}<button className="primary" disabled={busy}>{button}</button></form>{after}</main>
}

/** Asks for an address and sends a link there. The answer is the same whether or not it has an account. */
function AskEmail({ title, path, note, onBack }: { title: string; path: string; note: string; onBack: () => void }) {
  const [sent, setSent] = useState(''), back = <p><button className="text-button" onClick={onBack}>Back to sign in</button></p>
  if (sent) return <main className="signin"><Top /><h1>Check your email</h1><p role="status">We sent a message to <strong>{sent}</strong>. Open the link in it to go on. It can take a few minutes, and may be in your spam folder.</p>{back}</main>
  let email = ''
  return <Gate key={path} title={title} button="Send the link" submit={f => { email = f('email').trim(); return api.post(path, { email }) }} onDone={() => setSent(email)} after={back}><p className="muted">{note}</p><label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label></Gate>
}

const STATE = 'audre.state'
/** Off to TLK.ai, which sends this browser back with a pass. What we make up here has to come back with it. */
function leaveFor(entrance: string) { const state = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem(STATE, state); location.assign(`${entrance}?state=${state}`) }
/** Opened from a link on TLK.ai, with a pass or, before that, without one. */
export function FromTlk({ pass, onDone }: { pass: string; onDone: () => void }) {
  const [session, setSession] = useState<Session>(), [need, setNeed] = useState<'code' | 'terms'>(), [error, setError] = useState(''), begun = useRef(false)
  const show = (more: { code?: string; terms?: string } = {}) => api.post('/session/pass', { pass, state: sessionStorage.getItem(STATE) ?? '-'.repeat(20), ...more }).then(() => { sessionStorage.removeItem(STATE) }, (e: unknown) => { if (e instanceof ApiError && e.code === 'code_needed') setNeed('code'); else if (e instanceof ApiError && e.code === 'terms') setNeed('terms'); throw e })
  useEffect(() => {
    if (begun.current) return; begun.current = true
    void api.get<Session>('/session').then(s => { setSession(s); if (s.signedIn && !pass) return onDone(); if (!s.entrance) return onDone(); if (!pass) return leaveFor(s.entrance); return show().then(onDone, (e: unknown) => { if (!(e instanceof ApiError && ['code_needed', 'terms'].includes(e.code))) setError(message(e)) }) }, e => setError(message(e)))
  })
  if (need === 'code') return <Gate title="Enter your code" button="Sign in" onDone={onDone} submit={f => show({ code: f('code') })}><label>Code<input name="code" autoComplete="one-time-code" autoCapitalize="off" required autoFocus aria-describedby="code-hint" /></label><small id="code-hint" className="muted">From your authenticator app, or one of your recovery codes.</small></Gate>
  const legal = session?.legal
  if (need === 'terms' && legal) return <Gate title="Start your library" button="Start" onDone={onDone} submit={() => show({ terms: legal.version })}>
    <label className="check"><input type="checkbox" required /><span>I am 18 or older, and I accept the <a href={legal.terms} target="_blank" rel="noopener">terms of service</a> and the <a href={legal.privacy} target="_blank" rel="noopener">privacy policy</a>.</span></label>
    <label className="check"><input type="checkbox" required />I understand that the books I add are sent to this service, which opens them and reads them aloud for me.</label></Gate>
  return <main className="signin" aria-busy={!error}><Top />{error && <><h1>That did not work</h1><p role="alert">{error}</p>{session?.entrance && <button className="primary" onClick={() => leaveFor(session.entrance!)}>Try again</button>}</>}</main>
}

export function SignIn({ onDone }: { onDone: () => void }) {
  const [session, setSession] = useState<Session>(), [code, setCode] = useState(false), [ask, setAsk] = useState<'sign-up' | 'forgot'>(), [own, setOwn] = useState(false)
  useEffect(() => { api.get<Session>('/session').then(setSession, () => setSession({ passwordRequired: true, signedIn: false })) }, [])
  if (!session) return <main className="signin" aria-busy="true"><Top /></main>
  if (ask === 'sign-up') return <AskEmail title="Create an account" path="/account/sign-up" note="We send a link to make sure the address is yours." onBack={() => setAsk(undefined)} />
  if (ask === 'forgot') return <AskEmail title="Reset your password" path="/account/forgot" note="We send a link for choosing a new one." onBack={() => setAsk(undefined)} />
  const entrance = session.entrance
  // An assistant's page has to keep its own address, so it asks for the password.
  if (entrance && !own && location.pathname === '/') return <main className="signin"><Top /><h1>Open your library</h1><p className="muted">One TLK.ai account opens your stations and your books.</p><button className="primary large" onClick={() => leaveFor(entrance)}>Continue with TLK.ai</button><p><button className="text-button" onClick={() => setOwn(true)}>Use a passkey or password</button></p></main>
  return <Gate title="Open your library" button={session.hosted ? 'Sign in' : 'Open'} onDone={onDone} submit={f => api.post('/session', session.hosted ? { email: f('email'), password: f('password'), ...(code ? { code: f('code') } : {}) } : { password: f('password') }).catch(e => { if (e instanceof ApiError && e.code === 'code_needed') setCode(true); throw e })}
    after={session.hosted && <><PasskeySignIn onDone={onDone} />{session.mail && <p><button className="text-button" onClick={() => setAsk('forgot')}>Forgot your password?</button></p>}{session.entrance ? <p><button className="text-button" onClick={() => location.pathname === '/' ? setOwn(false) : location.assign('/')}>Sign in with TLK.ai instead</button></p> : session.signUp ? <p>New here? <button className="text-button" onClick={() => setAsk('sign-up')}>Create an account</button></p> : <p className="muted">New accounts need an invitation.{!session.mail && ' Forgot your password? Ask whoever invited you for a new link.'}</p>}</>}>
    {session.hosted && <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>}
    <label>Password<input name="password" type="password" autoComplete="current-password" required autoFocus={!session.hosted} /></label>
    {code && <label>Code<input name="code" autoComplete="one-time-code" autoCapitalize="off" required autoFocus aria-describedby="code-hint" /></label>}{code && <small id="code-hint" className="muted">From your authenticator app, or one of your recovery codes.</small>}</Gate>
}

/** Opened from a link. The secret is after the #, so it never reaches a server log. */
export function Invited({ kind, secret, onDone }: { kind: 'join' | 'start' | 'reset' | 'email'; secret: string; onDone: () => void }) {
  const [session, setSession] = useState<Session>(); useEffect(() => { api.get<Session>('/session').then(setSession, () => {}) }, [])
  if (kind === 'email') return <Gate title="Confirm your new address" button="Use this address" onDone={onDone} submit={() => api.post('/account/email/confirm', { link: secret })}><p className="muted">From now on you sign in with it.</p></Gate>
  const legal = session?.legal
  return kind !== 'reset'
    ? <Gate title="Create your account" button="Create account" onDone={onDone} submit={f => api.post('/account', { invite: secret, ...(kind === 'join' ? { email: f('email') } : {}), password: f('password'), ...(legal ? { terms: legal.version } : {}) })}>
        {kind === 'join' && <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>}<NewPassword />
        {legal && <label className="check"><input type="checkbox" required /><span>I am 18 or older, and I accept the <a href={legal.terms} target="_blank" rel="noopener">terms of service</a> and the <a href={legal.privacy} target="_blank" rel="noopener">privacy policy</a>.</span></label>}
        <label className="check"><input type="checkbox" required />I understand that the books I add are sent to this service, which opens them and reads them aloud for me.</label></Gate>
    : <Gate title="Choose a new password" button="Save and sign in" onDone={onDone} submit={f => api.post('/account/reset', { link: secret, password: f('password') })} after={<p className="muted">This signs you out everywhere else and removes your passkeys, in case someone else added one. You can add yours again.</p>}><NewPassword label="New password" /></Gate>
}

const day = (d: string) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' })
export function AccountSection() {
  const [account, setAccount] = useState<AccountInfo>(), [note, setNote] = useState<{ text: string; bad?: boolean }>(), [panel, setPanel] = useState<'password' | 'email' | 'token' | 'two-step' | 'delete'>(), [mail, setMail] = useState(false), [secret, setSecret] = useState(''), [reading, setReading] = useState(false)
  const load = useCallback(() => api.get<AccountInfo>('/account').then(setAccount, e => setNote({ text: message(e), bad: true })), [])
  useEffect(() => { void load(); api.get<Session>('/session').then(s => setMail(!!s.mail), () => {}) }, [load])
  const act = (work: Promise<unknown>, done: string) => work.then(async () => { await load(); setPanel(undefined); setNote({ text: done }) }, e => setNote({ text: message(e), bad: true }))
  if (!account) return <section aria-busy={!note}><h2>Account</h2>{note && <p className="error" role="alert">{note.text}</p>}</section>
  const { usage, limits, sessions } = account, amount = (hours: number) => hours < 1 ? `${Math.round(hours * 60)} min` : `${Math.round(hours * 10) / 10} h`, inUse = <p role="status" className={note?.bad ? 'error' : 'muted note'}>{note?.text}</p>
  return <section><h2>Account</h2><p>Signed in as <strong>{account.email}</strong></p>{!panel && inUse}
    <PlanPart onChange={load} free={limits.hours} />
    {(limits.hours > 0 || usage.bytes > 0) && <><label>New speech this month: {amount(usage.hours)} of {amount(limits.hours)}<progress value={usage.hours} max={limits.hours || 1} /></label><small className="muted">Listening again to speech already made does not count. At the limit, new speech stops until next month. Nothing extra is charged.</small>
    <label>Storage: {megabytes(usage.bytes)} of {megabytes(limits.storageGigabytes * 1e9)}<progress value={usage.bytes} max={limits.storageGigabytes * 1e9 || 1} /></label></>}
    {account.blocked.length > 0 && <><h3>Blocked books</h3><p>We received complaints about these, so they cannot be opened for now. The message we sent you says what you can do.</p><ul className="jobs">{account.blocked.map(b => <li key={b.id}><div><strong>{b.title}</strong> <span className="muted">Blocked on {day(b.at)}</span></div></li>)}</ul></>}
    <PasskeyList />
    <h3>Where you are signed in</h3>
    <ul className="jobs">{sessions.map(s => <li key={s.id}><div><strong>{s.name ?? (s.device || 'Browser')}</strong> <span className="muted">{s.reading && 'Assistant, only reads. '}{s.current ? 'This one' : `Last used ${day(s.usedAt)}`}</span></div>{!s.current && <button aria-label={`Sign out ${s.name ?? (s.device || 'browser')}, last used ${day(s.usedAt)}`} onClick={() => void act(api.delete(`/account/sessions/${s.id}`), 'Signed out there.')}>Sign out</button>}</li>)}</ul>
    <Activity />
    {TLK && mail && <p className="muted">If you sign in with TLK.ai, you may not have a password here yet. Access keys, passkeys and deleting the account ask for one. <button className="text-button" onClick={() => void act(api.post('/account/forgot', { email: account.email }), `We sent a link to ${account.email}. Open it to choose a password.`)}>Email me a link to choose one</button></p>}
    <p className="row"><button onClick={() => void api.delete('/session').then(forget).then(() => location.reload())}>Sign out</button><button onClick={() => { setNote(undefined); setPanel('password') }}>Change password</button>{mail && <button onClick={() => { setNote(undefined); setPanel('email') }}>Change email</button>}{account.twoStep.available && <button onClick={() => { setNote(undefined); setPanel('two-step') }}>{account.twoStep.on ? 'Turn off two-step sign-in' : 'Turn on two-step sign-in'}</button>}<button onClick={() => { setNote(undefined); setSecret(''); setReading(false); setPanel('token') }}>Create an access key</button><button className="destructive" onClick={() => { setNote(undefined); setPanel('delete') }}>Delete account…</button></p>
    {panel === 'password' && <Dialog title="Change password" onClose={() => setPanel(undefined)}><form onSubmit={e => { const f = read(e); void act(api.post('/account/password', { current: f('current'), password: f('password') }), 'Password changed. You are signed out everywhere else.') }}>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label><NewPassword label="New password" />{inUse}<button className="primary">Change password</button></form></Dialog>}
    {panel === 'email' && <Dialog title="Change your email address" onClose={() => setPanel(undefined)}><form onSubmit={e => { const f = read(e); void act(api.post('/account/email', { email: f('email').trim(), password: f('password') }), 'Check your new address for a link. Until you open it, nothing changes.') }}>
      <label>New address<input name="email" type="email" autoComplete="email" required /></label><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{inUse}<button className="primary">Send the link</button></form></Dialog>}
    {panel === 'token' && <Dialog title="Create an access key" onClose={() => { setPanel(undefined); setSecret('') }}>{secret ? <div className="form"><p>Copy this key now. It is not shown again.</p><input readOnly aria-label="Access key" value={secret} onFocus={e => e.target.select()} />{reading ? <><p>Give your assistant this address and the key. In Claude Code, for example:</p><textarea readOnly rows={4} aria-label="Command" value={`claude mcp add --transport http audre ${location.origin}/api/v1/mcp --header "Authorization: Bearer ${secret}"`} onFocus={e => e.target.select()} /><p className="muted">Anyone with the key can read your books and notes. Sign it out in the list above to end it.</p></> : <p className="muted">Anyone with it can open your library. Sign it out in the list above to end it.</p>}</div>
      : <form onSubmit={e => { const f = read(e); api.post<{ token: string }>('/account/tokens', { name: f('name'), password: f('password'), reading }).then(async r => { setNote(undefined); setSecret(r.token); await load() }, x => setNote({ text: message(x), bad: true })) }}><fieldset><legend>What is it for?</legend><label className="check"><input type="radio" name="for" checked={!reading} onChange={() => setReading(false)} />The Audre app on my computer, or my own scripts</label><label className="check"><input type="radio" name="for" checked={reading} onChange={() => setReading(true)} />An AI assistant, only to read</label></fieldset><p className="muted">{reading ? 'The assistant can search and read all your books and notes, and change nothing. The company behind it receives every passage it reads.' : 'It can do almost everything you can.'} It works for a year.</p>{reading && <p>Some assistants, such as the Claude website, need no key. Give them this address, and they send you here to say yes: <code>{location.origin}/api/v1/mcp</code></p>}<label>Name<input name="name" required maxLength={60} /></label><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{inUse}<button className="primary">Create</button></form>}</Dialog>}
    {panel === 'two-step' && <TwoStep on={account.twoStep.on} onClose={() => { setPanel(undefined); void load() }} />}
    {panel === 'delete' && <Dialog title="Delete your account" onClose={() => setPanel(undefined)}><form onSubmit={e => { const f = read(e); removeAccount(f('password')) }}><p>This deletes your books, notes, places and audio from this service for good. Back up your library first if you want to keep it.</p><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>{inUse}<button className="destructive">Delete everything</button></form></Dialog>}
  </section>
  function removeAccount(password: string) { api.remove('/account', { password }).then(forget).then(() => { location.hash = '#/'; location.reload() }, x => setNote({ text: message(x), bad: true })) }
}

interface Happening { at: string; kind: string; detail: string; device: string }
const HOW: Record<string, string> = { password: 'with your password', code: 'with your password and a code', passkey: 'with a passkey', tlk: 'with TLK.ai' }
const HAPPENED: Record<string, (detail: string) => string> = {
  joined: () => 'Account created', signed_in: d => `Signed in ${HOW[d] ?? ''}`, code_refused: () => 'Right password, but a wrong code. Nobody got in', password_changed: () => 'Password changed', password_reset: () => 'Password reset with a link from email', email_changed: () => 'Email address changed',
  two_step_on: () => 'Two-step sign-in turned on', two_step_off: () => 'Two-step sign-in turned off', passkey_added: d => `Passkey added: ${d}`, passkey_removed: () => 'Passkey removed', key_created: d => `Access key created: ${d}`, assistant_allowed: d => `Assistant let in: ${d}`,
}
/** So that people can see whether someone else has been in. Loaded only when opened. */
function Activity() {
  const [list, setList] = useState<Happening[]>(), [error, setError] = useState('')
  const load = () => { setError(''); api.get<Happening[]>('/account/activity').then(setList, e => setError(message(e))) }
  return <details className="free" onToggle={e => { if (e.currentTarget.open) load() }}><summary>Recent account activity</summary>
    {error && <p className="error" role="alert">{error}</p>}
    {list && (list.length ? <ul className="jobs">{list.map((h, i) => <li key={i}><div><strong>{HAPPENED[h.kind]?.(h.detail) ?? h.kind}</strong> <span className="muted">{h.device}, {new Date(h.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span></div></li>)}</ul> : <p className="muted">Nothing yet.</p>)}
    {list && <p className="muted">The last 90 days. If something here was not you, change your password. That signs everyone out.</p>}</details>
}

interface Plan { id: string; name: string; cents: number; hours: number; storageGigabytes: number }
interface PlanInfo { plans: Plan[]; current: { plan: string | null; name?: string | null; cents?: number | null; seller?: string | null; status: string; endsAt: string | null; renews: boolean } }
/** Buying happens on Stripe's page. Audre never sees a card. */
function PlanPart({ onChange, free }: { onChange: () => Promise<unknown>; /** Hours this account has. Without a plan, they are a gift. */ free: number }) {
  const [info, setInfo] = useState<PlanInfo | null>(), [error, setError] = useState(''), [busy, setBusy] = useState(false), [paid, setPaid] = useState(new URLSearchParams(location.search).has('checkout')), [unheard, setUnheard] = useState(false)
  const load = useCallback(() => api.get<PlanInfo | null>('/account/plan').then(setInfo, e => setError(message(e))), [])
  useEffect(() => {
    if (!paid) { void load(); return }
    // Back from paying. Stripe can need a moment before it says so.
    let tries = 0, stopped = false
    const look = async (): Promise<void> => { const s = await api.post<PlanInfo['current']>('/account/plan/refresh').catch(() => undefined); if (stopped) return; if (!s?.plan && ++tries < 10) { setTimeout(() => void look(), 2000); return } history.replaceState(null, '', location.pathname + location.hash); setUnheard(!s?.plan); await load(); await onChange(); setPaid(false) }
    void look(); return () => { stopped = true }
  }, [])
  // Going back from Stripe's page can bring this one back as it was left, with its buttons off.
  useEffect(() => { const back = (e: PageTransitionEvent) => { if (e.persisted) { setBusy(false); void load() } }; addEventListener('pageshow', back); return () => removeEventListener('pageshow', back) }, [load])
  const go = (path: string, body?: object) => { setBusy(true); setError(''); api.post<{ url: string }>(path, body).then(r => location.assign(r.url), e => { setError(message(e)); setBusy(false) }) }
  const problem = error && <p className="error" role="alert">{error}</p>
  if (!info) return paid ? <p role="status">Checking your payment…</p> : problem || null
  const { plans, current } = info, onStripe = `on Stripe’s page${current.seller ? `. It may show the name ${current.seller}, which belongs to the same company` : ''}.`, price = (p: { cents: number }) => `$${(p.cents / 100).toFixed(2)} a month`
  // The plan is off, but Stripe still tries the card. They must be able to pay or cancel.
  const owing = !current.plan && ['past_due', 'unpaid', 'paused'].includes(current.status)
  if (!plans.length && !current.plan && !owing) return free > 0 ? null : <div className="plan"><h3>Plan</h3><p role="status">Plans cannot be bought right now. All places may be taken, so please look again later. You need one to add books here. The Audre app on your own computer stays free.</p></div>
  return <div className="plan"><h3>Plan</h3>{problem}
    {current.plan ? <><p role="status"><strong>{current.name ?? 'Your plan'}</strong>{current.cents != null && `, ${price({ cents: current.cents })}`}. {current.status === 'past_due' ? 'Your last payment did not go through. Update your card to keep the plan.' : current.endsAt && `${current.renews ? 'Renews' : 'Canceled. Ends'} on ${day(current.endsAt)}.`}</p><p><button disabled={busy} onClick={() => go('/account/plan/portal')}>Manage plan</button></p><small className="muted">Change, cancel, update your card or see invoices, {onStripe}</small></>
      : owing ? <><p role="status">Your plan is on hold because a payment did not go through. Update your card to go on, or cancel.</p><p><button disabled={busy} onClick={() => go('/account/plan/portal')}>Manage plan</button></p></>
      : <>{unheard && <p role="status">We have not heard of a payment yet. If you paid, please do not pay again: your plan appears here within a few minutes.</p>}<p className="muted">{free > 0 ? `This account already has ${plural(free, 'hour')} of new speech a month, free of charge. With a plan, the larger amount counts. They are not added together.` : 'Choose a plan to add books and make speech here. The Audre app on your own computer stays free.'}</p><ul className="jobs">{plans.map(p => <li key={p.id}><div><strong>{p.name}</strong>, {price(p)} <span className="muted">{p.hours} hours of new speech a month · {p.storageGigabytes} GB</span></div><button className="primary" disabled={busy} aria-label={`Choose ${p.name}`} onClick={() => go('/account/plan/checkout', { plan: p.id })}>Choose</button></li>)}</ul><small className="muted">Renews every month until you cancel, plus any tax. You pay {onStripe}</small></>}</div>
}

function TwoStep({ on, onClose }: { on: boolean; onClose: () => void }) {
  const [start, setStart] = useState<{ secret: string; link: string }>(), [picture, setPicture] = useState<{ size: number; path: string }>(), [codes, setCodes] = useState<string[]>(), [error, setError] = useState('')
  const run = (work: Promise<unknown>) => { setError(''); work.catch(e => setError(message(e))) }, problem = error && <p className="error" role="alert">{error}</p>, password = <label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>
  const code = (hint: string) => <div><label>Code<input name="code" autoComplete="one-time-code" autoCapitalize="off" required aria-describedby="step-hint" /></label><small id="step-hint" className="muted">{hint}</small></div>
  const begin = async (secret: string) => { const s = await api.post<{ secret: string; link: string }>('/account/two-step', { password: secret }), { encode } = await import('uqr'), { data, size } = encode(s.link, { border: 3 }); setPicture({ size, path: data.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x} ${y}h1v1h-1z`] : [])).join('') }); setStart(s) }
  const finish = async (value: string) => { const r = await (await request('/account/two-step', { method: 'PUT', body: JSON.stringify({ code: value }), headers: { 'content-type': 'application/json' } })).json() as { recoveryCodes: string[] }; setCodes(r.recoveryCodes) }
  if (codes) return <Dialog title="Save your recovery codes" onClose={onClose}><div className="form"><p>Two-step sign-in is on. If you lose your phone, each of these works once. They are not shown again.</p><ul className="codes" aria-label="Recovery codes">{codes.map(c => <li key={c}><code>{c}</code></li>)}</ul><button className="primary" onClick={onClose}>I saved them</button></div></Dialog>
  if (on) return <Dialog title="Turn off two-step sign-in" onClose={onClose}><form onSubmit={e => { const f = read(e); run(api.remove('/account/two-step', { password: f('password'), code: f('code') }).then(onClose)) }}>{password}{code('From your authenticator app, or a recovery code.')}{problem}<button className="primary">Turn off</button></form></Dialog>
  return <Dialog title="Turn on two-step sign-in" onClose={onClose}>{start ? <form key="code" onSubmit={e => { const f = read(e); run(finish(f('code'))) }}>
      <p>Scan this with an authenticator app, then enter the code it shows.</p>{picture && <svg className="qr" viewBox={`0 0 ${picture.size} ${picture.size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges"><path d={picture.path} /></svg>}
      <p className="muted">On this device, <a href={start.link}>open your authenticator app</a>, or type this key: <code>{start.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code></p>{code('Six digits.')}{problem}<button className="primary">Turn on</button></form>
    : <form key="password" onSubmit={e => { const f = read(e); run(begin(f('password'))) }}><p className="muted">After your password, {NAME} will also ask for a code from an app on your phone. This signs you out everywhere else, and ends your access keys.</p>{password}{problem}<button className="primary">Continue</button></form>}</Dialog>
}

interface SyncStatus { url: string; include: 'places' | 'books'; busy: boolean; lastAt: string | null; error: string | null; moving: string | null }
const INCLUDE = { places: 'Places, notes and titles, only for books that are in both', books: 'Whole books too' }
/** In the app on a person's own computer: connects it to a hosted account. */
export function SyncSection() {
  const [sync, setSync] = useState<SyncStatus | null>(), [open, setOpen] = useState(false), [include, setInclude] = useState<'places' | 'books'>('places'), [change, setChange] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const load = useCallback(() => api.get<SyncStatus | null>('/sync').then(setSync, e => setError(message(e))), [])
  useEffect(() => { void load() }, [load]); useEffect(() => { if (!sync) return; const t = setInterval(() => void load(), 2000); return () => clearInterval(t) }, [!sync, load])
  const run = (work: Promise<unknown>) => { setBusy(true); setError(''); work.then(async () => { setOpen(false); setChange(false); await load() }, e => setError(message(e))).finally(() => setBusy(false)) }
  const choice = <fieldset><legend>What to sync</legend>{(['places', 'books'] as const).map(k => <label className="check" key={k}><input type="radio" name="include" checked={include === k} onChange={() => setInclude(k)} />{INCLUDE[k]}</label>)}</fieldset>
  const agree = <label className="check"><input key={include} type="checkbox" required />{include === 'books' ? 'I understand that all books in this library, with my notes, are sent to this service and kept there.' : 'I understand that my notes, places and titles for shared books are sent to this service. The books themselves stay here.'}</label>
  const problem = error && <p className="error" role="alert">{error}</p>
  return <section><h2>Sync</h2>
    {sync === undefined ? problem : sync ? <><p>Connected to <strong>{new URL(sync.url).host}</strong>. {INCLUDE[sync.include]}.</p>
      <p role="status" className={sync.error ? 'error' : 'muted'}>{sync.error ?? (sync.moving ? `Copying ${sync.moving}…` : sync.lastAt ? `Up to date at ${new Date(sync.lastAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}.` : 'Syncing…')}</p>
      <p className="row"><button disabled={busy} onClick={() => run(api.post('/sync'))}>Sync now</button><button onClick={() => { setInclude(sync.include); setError(''); setChange(true) }}>Change what is synced</button><button disabled={busy} onClick={() => run(api.delete('/sync'))}>Disconnect</button></p>{!change && problem}
      <small className="muted">Audio is not synced. Deleting a book deletes it only where you are. Disconnecting deletes nothing.</small>
      {change && <Dialog title="Change what is synced" onClose={() => setChange(false)}><form onSubmit={e => { e.preventDefault(); run(api.patch('/sync', { include, consent: true })) }}>{choice}{agree}{include === 'places' && sync.include === 'books' && <p className="muted">Books already in the account stay there. Delete them there if you want them gone.</p>}{problem}<button className="primary" disabled={busy}>Save</button></form></Dialog>}</>
    : <><p className="muted">Optional. If you have an account on an Audre server, your place and notes can follow you between here and there. Nothing is sent until you connect.</p>
      {open ? <form className="form" onSubmit={e => { const f = read(e); run(api.put('/sync', { url: f('url').trim(), key: f('key').trim(), include, consent: true })) }}><label>Address<input name="url" type="url" required placeholder="https://" /></label><label>Access key<input name="key" type="password" autoComplete="off" required aria-describedby="key-hint" /></label><small id="key-hint" className="muted">Create one in the account, under Settings.</small>{choice}{agree}{problem}<p className="row"><button className="primary" disabled={busy}>Connect</button><button type="button" onClick={() => setOpen(false)}>Cancel</button></p></form> : <button onClick={() => { setError(''); setOpen(true) }}>Connect an account</button>}</>}
  </section>
}
