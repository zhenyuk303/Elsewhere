const assert = require('node:assert/strict')
const http = require('node:http')
const net = require('node:net')
const { once } = require('node:events')
const { test } = require('node:test')

test('desktop gateway fences the backend, relays one bound OAuth callback, and follows an occupied port', async (t) => {
  const { startGateway } = require('./gateway.cjs')
  const backend = http.createServer((req, res) => {
    assert.equal(req.headers['x-elsewhere-desktop-backend'], 'backend-key')
    assert.equal(req.headers['x-elsewhere-desktop-window'], undefined)
    res.setHeader('Set-Cookie', ['first=one; HttpOnly', 'second=two; HttpOnly'])
    req.pipe(res)
  })
  const occupied = net.createServer().listen(0, '127.0.0.1')
  backend.listen(0, '127.0.0.1')
  await Promise.all([once(backend, 'listening'), once(occupied, 'listening')])
  t.after(() => { backend.close(); occupied.close() })

  const callbacks = []
  const gateway = await startGateway({
    preferredPort: occupied.address().port, windowKey: 'window-key', backendKey: 'backend-key',
    onCallback: url => callbacks.push(url),
  })
  t.after(() => gateway.close())
  assert.notEqual(new URL(gateway.origin).port, String(occupied.address().port))
  assert.equal((await fetch(`${gateway.origin}/api/auth/me`)).status, 403)
  gateway.setBackend(backend.address().port)
  const response = await fetch(`${gateway.origin}/api/payload`, {
    method: 'POST', headers: { 'X-Elsewhere-Desktop-Window': 'window-key', 'Content-Type': 'application/octet-stream' },
    body: Buffer.from([0, 255, 1, 128]),
  })
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from([0, 255, 1, 128]))
  assert.equal(response.headers.getSetCookie().length, 2)

  const state = 'a'.repeat(43)
  const redirect = `${gateway.origin}/api/auth/oauth/google/callback`
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorization.search = new URLSearchParams({ state, redirect_uri: redirect })
  assert.equal(gateway.authorize(authorization.href), true)
  assert.equal(gateway.authorize(authorization.href.replace('accounts.google.com', 'other.example')), false)
  assert.equal((await fetch(`${redirect}?state=wrong&code=test`)).status, 403)
  assert.equal((await fetch(`${redirect}?state=${state}&code=test`)).status, 200)
  assert.equal((await fetch(`${redirect}?state=${state}&code=test`)).status, 403)
  assert.deepEqual(callbacks, [`${redirect}?state=${state}&code=test`])
})

