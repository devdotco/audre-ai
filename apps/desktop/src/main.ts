// SPDX-License-Identifier: AGPL-3.0-only
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron'
import { createApp, dataDirectory, SOURCE_URL } from '@audre/server'

app.setName('Audre')
// Electron's own cache stays out of the folder that holds the person's books.
app.setPath('userData', join(app.getPath('appData'), 'Audre Desktop'))
if (!app.requestSingleInstanceLock()) app.exit(0)
let window: BrowserWindow | undefined, origin = '', shutdown: (() => Promise<void>) | undefined

async function start(): Promise<void> {
  const { app: api, close } = createApp({ dataDir: dataDirectory(), webDir: join(import.meta.dirname, 'web') })
  shutdown = close
  // Loopback only, on a port the system picks.
  const server = serve({ fetch: api.fetch, hostname: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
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
  window.webContents.setWindowOpenHandler(({ url }) => { if (url === SOURCE_URL) void shell.openExternal(url); return { action: 'deny' } })
  window.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${origin}/`)) e.preventDefault() })
  void window.loadURL(origin)
}
Menu.setApplicationMenu(Menu.buildFromTemplate([...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []), { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]))
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
app.on('activate', () => { if (!window && origin) open() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', e => { if (shutdown) { e.preventDefault(); const close = shutdown; shutdown = undefined; void close().finally(() => app.quit()) } })
app.whenReady().then(start).catch((e: Error) => { dialog.showErrorBox('Audre could not start', e.message); app.exit(1) })
