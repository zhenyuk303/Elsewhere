const http = require('node:http')

const bind = '127.0.0.1'
const windowHeader = 'x-elsewhere-desktop-window'
const backendHeader = 'x-elsewhere-desktop-backend'
const providers = new Map([
  ['https://accounts.google.com/o/oauth2/v2/auth', 'google'],
  ['https://github.com/login/oauth/authorize', 'github'],
])
const callbackPage = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Elsewhere</title><p>Return to the Elsewhere app to continue. You can close this tab.</p></html>'

async function startGateway({ preferredPort, windowKey, backendKey, onCallback }) {
  let origin
  let backendPort
  let pending
  const upgradedSockets = new Set()

  function privateRequest(req) {
    return req.headers.host === new URL(origin).host && req.headers[windowHeader] === windowKey
  }

  function target(req) {
    const headers = { ...req.headers, [backendHeader]: backendKey }
    delete headers[windowHeader]
    return { hostname: bind, port: backendPort, method: req.method, path: req.url, headers }
  }

  const server = http.createServer((req, res) => {
    if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
      res.writeHead(400).end()
      return
    }
    if (!privateRequest(req)) {
      const url = new URL(req.url, origin)
      const valid = req.headers.host === new URL(origin).host && req.method === 'GET' && pending &&
        url.pathname === pending.path && url.searchParams.get('state') === pending.state &&
        pending.expires > Date.now()
      if (!valid) {
        res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      pending = undefined
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
      }).end(callbackPage)
      onCallback(url.href)
      return
    }
    if (!backendPort) {
      res.writeHead(503).end()
      return
    }
    const upstream = http.request(target(req), response => {
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
      response.on('error', () => res.destroy())
    })
    upstream.on('error', () => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end()
    })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (!privateRequest(req) || !backendPort || req.url !== '/api/community/realtime') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    upgradedSockets.add(socket)
    const upstream = http.request(target(req))
    socket.on('close', () => { upgradedSockets.delete(socket); upstream.destroy() })
    upstream.on('error', () => socket.destroy())
    upstream.on('response', response => {
      response.resume()
      socket.end(`HTTP/1.1 ${response.statusCode} Rejected\r\nConnection: close\r\n\r\n`)
    })
    upstream.on('upgrade', (response, backendSocket, backendHead) => {
      const headers = [`HTTP/1.1 ${response.statusCode} ${response.statusMessage}`]
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        headers.push(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}`)
      }
      socket.write(`${headers.join('\r\n')}\r\n\r\n`)
      if (backendHead.length) socket.write(backendHead)
      if (head.length) backendSocket.write(head)
      backendSocket.on('error', () => socket.destroy())
      backendSocket.on('close', () => socket.destroy())
      socket.on('close', () => backendSocket.destroy())
      backendSocket.pipe(socket).pipe(backendSocket)
    })
    upstream.end()
  })

  function listen(port) {
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ port, host: bind, exclusive: true }, () => {
        server.off('error', reject)
        resolve()
      })
    })
  }
  try {
    await listen(preferredPort)
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
    await listen(0)
  }
  origin = `http://${bind}:${server.address().port}`

  return {
    origin,
    setBackend(port) { backendPort = port },
    authorize(value) {
      const url = new URL(value)
      const provider = providers.get(url.origin + url.pathname)
      if (!provider || url.username || url.password) return false
      const path = `/api/auth/oauth/${provider}/callback`
      const state = url.searchParams.get('state')
      if (url.searchParams.get('redirect_uri') !== origin + path || !/^[\w-]{43}$/.test(state ?? '')) return false
      pending = { state, path, expires: Date.now() + 10 * 60_000 }
      return true
    },
    close() {
      server.close()
      server.closeAllConnections()
      for (const socket of upgradedSockets) socket.destroy()
    },
  }
}

module.exports = { startGateway, windowHeader }
