// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { app, BrowserWindow, dialog, Menu, safeStorage, session, shell } from 'electron'
import { createApp, dataDirectory, openVault, SECRET_COOKIE, SOURCE_URL } from '@audre/server'

app.setName('Audre')
// Electron's own cache stays out of the folder that holds the person's books.
app.setPath('userData', join(app.getPath('appData'), 'Audre Desktop'))
if (!app.requestSingleInstanceLock()) app.exit(0)
let window: BrowserWindow | undefined, origin = '', shutdown: (() => Promise<void>) | undefined, quitting = false

async function start(): Promise<void> {
  // On Linux without a key store, Electron only disguises the text. That is no better than a private file.
  const safe = (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text') && await safeStorage.isAsyncEncryptionAvailable(), dataDir = dataDirectory()
  const vault = safe ? await openVault(dataDir, {
    seal: async text => (await safeStorage.encryptStringAsync(text)).toString('base64'),
    open: async sealed => { const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64')); return { text: result, stale: shouldReEncrypt } }
  }) : undefined
  const secret = randomBytes(32).toString('base64url'), { app: api, close } = createApp({ secret, ...(vault ? { vault } : {}), dataDir, webDir: join(import.meta.dirname, 'web') })
  shutdown = close
  // Loopback only, on a port the system picks.
  const server = serve({ fetch: api.fetch, hostname: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  await session.defaultSession.cookies.set({ url: origin, name: SECRET_COOKIE, value: secret, httpOnly: true, sameSite: 'strict' })
  // The window gets no device permissions and can only load the app itself.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false))
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !(d.url.startsWith(`${origin}/`) || /^(blob:|data:|devtools:)/.test(d.url)) }))
  open()
}
function open(): void {
  window = new BrowserWindow({ width: 1180, height: 820, minWidth: 380, minHeight: 520, title: 'Audre', show: false, backgroundColor: '#f5f4f0',
    // Audio must keep going while the window is hidden.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } })
  window.once('ready-to-show', () => window?.show()); window.on('closed', () => { window = undefined })
  window.webContents.setWindowOpenHandler(({ url }) => { if (url === SOURCE_URL || url === 'https://www.gutenberg.org/') void shell.openExternal(url); return { action: 'deny' } })
  window.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${origin}/`)) e.preventDefault() })
  void window.loadURL(origin)
}
Menu.setApplicationMenu(Menu.buildFromTemplate([...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []), { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]))
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
app.on('activate', () => { if (!window && origin && !quitting) open() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

/**
 * Quits in a fixed order, then exits outright. Calling app.quit() again after
 * the cleanup can leave a hidden process that blocks the next launch.
 */
async function quit(): Promise<void> {
  const within = (work: Promise<unknown>, ms: number) => Promise.race([work.catch(() => {}), new Promise(r => setTimeout(r, ms))])
  if (window) {
    const closed = new Promise<void>(r => window!.once('closed', () => r()))
    window.close()
    await within(closed, 1500)
    // The page saves the reading place as it closes.
    await new Promise(r => setTimeout(r, 200))
  }
  if (shutdown) await within(shutdown(), 8000)
  app.exit(0)
}
app.on('before-quit', e => { e.preventDefault(); if (!quitting) { quitting = true; void quit() } })
app.whenReady().then(start).catch((e: Error) => { dialog.showErrorBox('Audre could not start', e.message); app.exit(1) })
