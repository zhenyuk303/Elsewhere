const { app, BrowserWindow, dialog, safeStorage, session, shell } = require('electron')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const { mkdirSync } = require('node:fs')
const path = require('node:path')
const { startGateway, windowHeader } = require('./gateway.cjs')
const { Services } = require('./services.cjs')
const { readAiSsh } = require('./ai-ssh.cjs')

app.setName('Elsewhere')
app.setAppUserModelId('com.elsewhere.desktop')
const data = process.env.ELSEWHERE_DATA_DIR || path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Elsewhere')
if (!path.isAbsolute(data)) throw new Error('ELSEWHERE_DATA_DIR must be an absolute path.')
mkdirSync(path.join(data, 'browser'), { recursive: true })
app.setPath('userData', path.join(data, 'browser'))

const resources = path.join(process.resourcesPath, 'elsewhere')
const provisionAccounts = process.argv.includes('--provision-local-accounts')
const resetPasswords = process.argv.includes('--reset-local-passwords')
const windowKey = randomBytes(32).toString('hex')
const backendKey = randomBytes(32).toString('hex')
let window
let gateway
let services
let quitting = false
let stopped = false

async function readSettings() {
  const filename = path.join(data, 'desktop.json')
  let value
  try { value = JSON.parse(await fs.readFile(filename, 'utf8')) } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Cannot read ${filename}. Check its JSON syntax.`)
    value = {}
  }
  const port = value.port ?? 45173
  const validPort = number => Number.isInteger(number) && number >= 1024 && number <= 65535
  const mysql = value.mysql
  if (!validPort(port)) throw new Error('Desktop port must be an integer from 1024 to 65535.')
  if (mysql && (!validPort(mysql.port) || !/^[a-zA-Z0-9_]{1,64}$/.test(mysql.database ?? '') ||
      !/^[a-zA-Z0-9_.-]{1,32}$/.test(mysql.username ?? ''))) {
    throw new Error('Invalid settings for an existing loopback MySQL instance.')
  }
  return { port, mysql: mysql ? { port: mysql.port, database: mysql.database, username: mysql.username } : undefined,
    aiSsh: readAiSsh(value.aiSsh) }
}

function showStatus(title, message) {
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Elsewhere</title>
  <style>html{color-scheme:dark}body{font:16px system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#131313;color:#f5f3ed}main{width:min(460px,90vw)}h1{font-weight:550}p{color:#cdcac3}</style>
  <main><h1>${title}</h1><p>${message}</p></main></html>`
  return window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(body)}`)
}

function showFailure(error) {
  if (quitting) return
  dialog.showErrorBox('Elsewhere', `${error.message}\n\nData and logs: ${data}`)
  app.quit()
}

function authorizeOrOpen(value) {
  const url = new URL(value)
  if (url.protocol === 'https:' && ['accounts.google.com', 'github.com'].includes(url.hostname) &&
      (url.pathname === '/login/oauth/authorize' || url.pathname === '/o/oauth2/v2/auth')) {
    if (!gateway.authorize(value)) {
      void window.loadURL(`${gateway.origin}/?oauthError=failed`).catch(showFailure)
      return
    }
    void shell.openExternal(value).catch(() => {
      if (!quitting) void window.loadURL(`${gateway.origin}/?oauthError=failed`).catch(showFailure)
    })
  } else if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    void shell.openExternal(value).catch(error => console.error(error.message))
  }
}

async function start() {
  if (resetPasswords && !provisionAccounts) throw new Error('Use --provision-local-accounts to reset local passwords.')
  const settings = await readSettings()
  await fs.copyFile(path.join(resources, 'services.properties.example'), path.join(data, 'services.properties.example'))
  window = new BrowserWindow({
    title: 'Elsewhere', icon: path.join(resources, 'elsewhere.ico'), width: 1440, height: 900,
    minWidth: 800, minHeight: 600, autoHideMenuBar: true, backgroundColor: '#131313',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  })
  window.removeMenu()
  window.on('closed', () => { window = undefined })
  window.webContents.on('render-process-gone', (_event, details) => {
    showFailure(new Error(`The desktop window stopped (${details.reason}).`))
  })
  await showStatus('Elsewhere', 'Starting local services. The first launch may take a moment.')

  gateway = await startGateway({ preferredPort: settings.port, windowKey, backendKey, onCallback: url => {
    if (!window || quitting) return
    if (window.isMinimized()) window.restore()
    window.focus()
    void window.loadURL(url).catch(showFailure)
  } })
  if (quitting) { gateway.close(); return }

  const id = window.webContents.id
  const wsOrigin = gateway.origin.replace('http:', 'ws:')
  const browser = session.defaultSession
  browser.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  browser.setPermissionCheckHandler(() => false)
  browser.webRequest.onBeforeSendHeaders((details, callback) => {
    const origin = new URL(details.url).origin
    const trustedFrame = !details.initiatorOrigin || details.initiatorOrigin === gateway.origin
    if (details.webContentsId === id && trustedFrame && [gateway.origin, wsOrigin].includes(origin)) {
      details.requestHeaders[windowHeader] = windowKey
    }
    callback({ requestHeaders: details.requestHeaders })
  })
  const decideNavigation = (event, legacyUrl) => {
    if (event.isMainFrame === false) return
    const value = event.url ?? legacyUrl
    if (!value || new URL(value).origin === gateway.origin) return
    event.preventDefault()
    authorizeOrOpen(value)
  }
  window.webContents.on('will-navigate', decideNavigation)
  window.webContents.on('will-redirect', decideNavigation)
  window.webContents.setWindowOpenHandler(({ url }) => {
    authorizeOrOpen(url)
    return { action: 'deny' }
  })

  services = new Services({ resources, data, safeStorage, settings, backendKey, onFailure: showFailure })
  const oauthAvailable = Number(new URL(gateway.origin).port) === settings.port
  if (!oauthAvailable) {
    dialog.showMessageBox(window, { type: 'warning', title: 'Elsewhere',
      message: `Port ${settings.port} is unavailable. Elsewhere will start on another port. Social login is disabled for this launch.`,
    }).catch(() => {})
  }
  const backendPort = await services.start(gateway.origin, oauthAvailable, provisionAccounts ? {
    password: process.env.ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD,
    resetPasswords,
  } : null)
  if (quitting) return
  gateway.setBackend(backendPort)
  await window.loadURL(gateway.origin)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (stopped) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    gateway?.close()
    Promise.resolve(services?.stop()).catch(error => console.error(error.message)).finally(() => {
      stopped = true
      app.quit()
    })
  })
  app.whenReady().then(start).catch(showFailure)
}
