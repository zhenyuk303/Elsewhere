const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const [exe, parent] = process.argv.slice(2)
if (!exe || !parent) throw new Error('Usage: node accept-installed.cjs <Elsewhere.exe> <test-output-folder>')

const name = `release_${Date.now()}`
const password = `Aa1!${randomUUID()}`
const redisPort = Number(process.env.ELSEWHERE_TEST_REDIS_PORT || 0)
const imageFile = path.join(__dirname, '..', 'src', 'assets', 'brand', 'elsewhere-logo.png')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const report = name => console.log(`PASS ${name}`)

async function until(read, ms = 120_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const result = await read()
    if (result) return result
    await delay(300)
  }
  throw new Error('Timed out waiting for the installed app.')
}

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  return port
}

async function start(data, debugPort, provision = false) {
  const windows = process.env.SystemRoot
  const runtimeEnv = { ...process.env, JAVA_HOME: '', PATH: `${path.join(windows, 'System32')};${windows}`,
    ELSEWHERE_DATA_DIR: data }
  if (provision) runtimeEnv.ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD = password
  const args = [`--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1']
  if (provision) args.push('--provision-local-accounts')
  const child = spawn(path.resolve(exe), args, {
    env: runtimeEnv, stdio: 'ignore',
  })
  const exited = new Promise(resolve => {
    child.on('error', error => resolve(error.code))
    child.on('exit', code => resolve(code))
  })
  const target = await until(async () => {
    if (child.exitCode !== null) throw new Error(`Desktop process exited early (${child.exitCode}).`)
    let response
    try { response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(1000) }) } catch { return null }
    if (!response.ok) return null
    return (await response.json()).find(item => item.type === 'page' && item.url.startsWith('http://127.0.0.1:'))
  }).catch(error => {
    if (child.exitCode === null) child.kill()
    throw error
  })
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  const pending = new Map()
  let id = 0
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) pending.get(message.id)?.(message)
  })
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(() => reject(new Error(`CDP command timed out: ${method}`)), 30_000)
    pending.set(current, response => {
      pending.delete(current)
      clearTimeout(timer)
      if (response.error) reject(new Error(response.error.message))
      else resolve(response.result)
    })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
  const run = async expression => {
    const response = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
    return response.result.value
  }
  const desktop = { child, exited, socket, run, command, origin: new URL(target.url).origin }
  try {
    await until(() => run('Boolean(document.querySelector("#login-username"))'), 20_000)
    const mysqlPid = Number(await fs.readFile(path.join(data, 'mysql.pid'), 'utf8'))
    const backendLog = await fs.readFile(path.join(data, 'logs', 'backend.log'), 'utf8')
    const javaPid = Number(/Starting ElsewhereApplication.+?with PID (\d+)/.exec(backendLog)?.[1])
    assert.ok(mysqlPid > 0 && javaPid > 0, 'Both managed services started')
    desktop.servicePids = [mysqlPid, javaPid]
    return desktop
  } catch (error) {
    await quit(desktop).catch(() => child.kill())
    throw error
  }
}

async function quit(desktop) {
  desktop.socket.close()
  const close = `(Get-Process -Id ${desktop.child.pid} -ErrorAction Stop).CloseMainWindow()`
  assert.match(execFileSync('powershell.exe', ['-NoProfile', '-Command', close], { encoding: 'utf8' }), /True/)
  assert.equal(await Promise.race([desktop.exited, delay(30_000, 'timeout', { ref: false })]), 0)
  for (const pid of desktop.servicePids ?? []) {
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `Managed service ${pid} must exit`)
  }
}

async function api(desktop, url, status, { method = 'GET', json, bytes, headers = {}, binary = false } = {}) {
  const expression = `(async () => {
    const opts = ${JSON.stringify({ method, headers, body: json === undefined ? undefined : JSON.stringify(json) })};
    opts.headers['X-Elsewhere-Request'] = '1';
    if (opts.body !== undefined) opts.headers['Content-Type'] = 'application/json';
    const bytes = ${JSON.stringify(bytes?.toString('base64') ?? null)};
    if (bytes) { opts.body = Uint8Array.from(atob(bytes), c => c.charCodeAt(0)); opts.headers['Content-Type'] = 'application/octet-stream'; }
    const response = await fetch(${JSON.stringify(url)}, opts);
    if (${binary} && response.ok) {
      const body = await response.arrayBuffer();
      const sum = await crypto.subtle.digest('SHA-256', body);
      return { status: response.status, body: Array.from(new Uint8Array(sum), part => part.toString(16).padStart(2, '0')).join('') };
    }
    const text = await response.text();
    try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
  })()`
  const result = await desktop.run(expression)
  assert.equal(result.status, status, `${method} ${url}\n${JSON.stringify(result.body).slice(0, 500)}`)
  return result.body
}

async function registerThroughWindow(desktop) {
  await desktop.run(`document.querySelector('a[href="#signup"]').click()`)
  await until(() => desktop.run('Boolean(document.querySelector("#signup-username"))'), 5000)
  await desktop.run(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [id, value] of [['signup-username', ${JSON.stringify(name)}], ['signup-password', ${JSON.stringify(password)}]]) {
      const input = document.getElementById(id);
      set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('input[type=checkbox]').click();
  })()`)
  await desktop.run(`document.querySelector('button[name="primary-action"]').click()`)
  const user = await until(() => desktop.run("fetch('/api/auth/me').then(r => r.ok ? r.json() : null)"), 12_000)
  assert.equal(user.username, name)
  return user
}

async function sessionCookie(desktop) {
  const { cookies } = await desktop.command('Network.getCookies', { urls: [`${desktop.origin}/api`] })
  const cookie = cookies.find(item => item.name === 'elsewhere_session')
  assert.ok(cookie?.httpOnly)
  const { name, value, path, httpOnly, sameSite } = cookie
  return { url: `${desktop.origin}/api`, name, value, path, httpOnly, sameSite }
}

async function accept(data, model) {
  const debugPort = await freePort()
  const desktop = await start(data, debugPort, true)
  let photo
  const guideId = randomUUID()
  const postId = randomUUID()
  const image = await fs.readFile(imageFile)
  try {
    await desktop.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.equal((await fetch(`${desktop.origin}/api/auth/me`)).status, 403)
    assert.match(await desktop.run('document.title'), /Elsewhere/)
    assert.equal(await desktop.run('typeof window.require'), 'undefined')
    await api(desktop, '/api/auth/oauth/google/start', 503, { method: 'POST' })
    await api(desktop, '/api/auth/oauth/github/start', 503, { method: 'POST' })
    report('desktop window, loopback isolation, and OAuth without provider credentials')

    const ayu = await api(desktop, '/api/auth/login', 200, { method: 'POST', json: {
      username: 'ayu', password,
    } })
    const postByAyu = await api(desktop, '/api/community/posts/ne-summer-palace', 200)
    assert.equal(postByAyu.ownerId, ayu.id)
    assert.equal(postByAyu.editorial.accountEnabled, true)
    await api(desktop, '/api/auth/logout', 204, { method: 'POST' })
    report('provisioned editorial login owns the original community post')

    const a = await registerThroughWindow(desktop)
    await api(desktop, `/api/community/direct/${ayu.id}/messages`, 200)
    report('registration through the desktop UI')
    const upload = await api(desktop, '/api/footprints/uploads', 201, { method: 'POST', json: {
      totalSize: image.length, type: 'image/png', sha256: sha(image),
    } })
    assert.ok(upload.frameCount >= 2)
    const uploadPath = `/api/footprints/uploads/${upload.uploadId}`
    for (let index = 0; index < upload.frameCount; index++) {
      const offset = index * upload.frameSize
      const bytes = image.subarray(offset, offset + upload.frameSize)
      const ack = await api(desktop, `${uploadPath}/frames/${index}`, 200, { method: 'PUT', bytes, headers: {
        'X-Frame-Offset': offset, 'X-Frame-Length': bytes.length, 'X-Upload-Size': image.length, 'X-Frame-SHA256': sha(bytes),
      } })
      assert.equal(ack.frameIndex, index)
    }
    assert.equal((await api(desktop, uploadPath, 200)).received.length, upload.frameCount)
    photo = await api(desktop, '/api/footprints', 201, { method: 'POST', json: {
      uploadId: upload.uploadId, province: 'Zhejiang', city: 'Hangzhou', date: '', note: 'Windows acceptance test', themes: [],
    } })
    assert.equal(await api(desktop, `/api/footprints/${photo.id}/image`, 200, { binary: true }), sha(image))
    report(`Footprints album and ${upload.frameCount} binary frames, verified by SHA-256`)

    const guide = { title: 'Windows test guide', province: '浙江', place: '西湖', body: 'Acceptance guide', photos: [], status: 'published' }
    await api(desktop, `/api/guides/${guideId}`, 200, { method: 'PUT', json: guide })
    await api(desktop, `/api/community/posts/${postId}`, 200, { method: 'PUT', json: {
      title: 'Windows test post', body: 'Acceptance post', city: '杭州', province: '浙江', photos: [],
      attachment: { kind: 'guide', id: guideId },
    } })
    let firstCookie
    if (redisPort) {
      firstCookie = await sessionCookie(desktop)
      await desktop.run(`new Promise((resolve, reject) => {
        const url = location.origin.replace('http:', 'ws:') + '/api/community/realtime';
        const ws = new WebSocket(url);
        window.acceptanceReceiver = ws;
        window.acceptanceDelivery = new Promise(delivered => {
          ws.addEventListener('message', event => {
            const frame = JSON.parse(event.data);
            if (frame.type === 'message') delivered(frame.message);
          });
        });
        const timer = setTimeout(() => { ws.close(); reject(new Error('Recipient socket did not open')); }, 8000);
        ws.onopen = () => { clearTimeout(timer); resolve(true); };
        ws.onerror = () => { clearTimeout(timer); reject(new Error('Recipient socket failed')); };
      })`)
      await desktop.command('Network.deleteCookies', { name: firstCookie.name, domain: '127.0.0.1', path: '/api' })
    } else {
      await api(desktop, '/api/auth/logout', 204, { method: 'POST' })
    }
    const b = await api(desktop, '/api/auth/register', 201, { method: 'POST', json: {
      username: `${name}_b`, password, agreementAccepted: true,
    } })
    assert.notEqual(a.id, b.id)
    const otherImage = await desktop.run(`fetch('/api/footprints/${photo.id}/image').then(r => r.status)`)
    assert.ok([403, 404].includes(otherImage))
    assert.ok(!(await api(desktop, '/api/guides', 200)).some(item => item.id === guideId))
    const shared = await api(desktop, `/api/community/posts/${postId}`, 200)
    assert.equal(shared.title, guide.title)
    assert.equal(shared.body, 'Acceptance post')
    assert.equal(shared.attachment.id, guideId)
    await api(desktop, `/api/community/posts/${postId}/like`, 204, { method: 'PUT' })
    await api(desktop, `/api/community/posts/${postId}/comments`, 200, { method: 'POST', json: {
      id: randomUUID(), body: 'Reply from a second account',
    } })
    report('Guides, Community attachments and comments, and two-user data isolation')

    const realtime = await desktop.run(`new Promise((resolve, reject) => {
      const ws = new WebSocket(location.origin.replace('http:', 'ws:') + '/api/community/realtime');
      const timer = setTimeout(() => { ws.close(); reject(new Error('No WebSocket heartbeat')); }, 8000);
      ws.onopen = () => ws.send('heartbeat');
      window.acceptanceSocket = ws;
      ws.onmessage = message => { clearTimeout(timer); resolve(JSON.parse(message.data)); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('Community WebSocket connection failed')); };
    })`)
    assert.equal(realtime.type, 'heartbeat')
    if (redisPort) {
      const secondCookie = await sessionCookie(desktop)
      await desktop.command('Network.setCookie', firstCookie)
      try {
        assert.equal((await api(desktop, '/api/auth/me', 200)).id, a.id)
        assert.equal((await api(desktop, `/api/community/direct/${b.id}/presence`, 200)).status, 'online')
        await desktop.run('window.acceptanceSocket.close()')
        await until(async () => (await api(desktop, `/api/community/direct/${b.id}/presence`, 200)).status === 'offline', 8000)
      } finally { await desktop.command('Network.setCookie', secondCookie) }
      report('Redis presence on a dedicated instance: online while connected and offline after disconnect')
    } else {
      await desktop.run('window.acceptanceSocket.close()')
    }
    const peer = `/api/community/direct/${a.id}`
    const sent = await api(desktop, `${peer}/messages`, 200, { method: 'POST', json: { clientId: randomUUID(), text: 'Desktop DM' } })
    assert.equal((await api(desktop, `${peer}/messages`, 200)).messages[0].text, 'Desktop DM')
    const presence = (await api(desktop, `${peer}/presence`, 200)).status
    assert.equal(presence, redisPort ? 'online' : 'unknown')
    if (redisPort) {
      const delivered = await desktop.run(`Promise.race([window.acceptanceDelivery,
        new Promise(resolve => setTimeout(() => resolve(null), 8000))])`)
      assert.equal(delivered?.id, sent.id)
      assert.equal(delivered?.text, 'Desktop DM')
      await desktop.run('window.acceptanceReceiver.close()')
      report('live private-message delivery to the recipient WebSocket')
    }
    console.log(`OBSERVED Redis presence response: ${presence}`)
    report('WebSocket heartbeat and persistent direct messages')

    const plannerRequest = { scope: 'planner', messages: [{ role: 'user', content: 'Plan one day in Hangzhou.' }] }
    const click = async label => until(() => desktop.run(`(() => {
      const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent.trim() === ${JSON.stringify(label)});
      if (!button || button.disabled || button.closest('[inert], [aria-hidden="true"]')) return false;
      button.click();
      return true;
    })()`), 8000)
    assert.deepEqual(await api(desktop, '/api/assistant/planner-status', 200), { provider: 'private', status: 'offline' })
    await click('Guides')
    await click('AI assistant')
    await until(() => desktop.run("document.querySelector('.planner-provider-status')?.textContent.includes('SSH 隧道')"), 8000)
    await model.start()
    await until(() => desktop.run("document.querySelector('.planner-provider-status')?.textContent.includes('在线')"), 35_000)
    assert.deepEqual(await api(desktop, '/api/assistant/planner-status', 200), { provider: 'private', status: 'online' })
    const plan = await api(desktop, '/api/assistant/chat', 200, { method: 'POST', json: plannerRequest })
    assert.equal(plan.plan.title, 'Desktop fixture itinerary')
    report('a model started after the app automatically became online in the same planner window')
    const workspace = '/api/assistant/planner-workspace'
    await api(desktop, `${workspace}/messages`, 202, { method: 'POST', json: {
      id: randomUUID(), content: plannerRequest.messages[0].content,
    } })
    const savedPlan = await until(async () => {
      const state = await api(desktop, workspace, 200)
      return state.phase ? null : state
    }, 20_000)
    assert.equal(savedPlan.plan?.title, 'Desktop fixture itinerary')
    const searchRequest = { scope: 'community', messages: [{ role: 'user', content: '结合社区帖子和网上信息，推荐北京天坛。' }] }
    await api(desktop, '/api/assistant/chat', 200, { method: 'POST', json: searchRequest })
    assert.ok(model.requests.includes('test-planner') && model.requests.includes('test-search'))
    model.offline = true
    assert.deepEqual(await api(desktop, '/api/assistant/planner-status', 200), { provider: 'private', status: 'offline' })
    await until(() => desktop.run("document.querySelector('.planner-provider-status')?.textContent.includes('SSH 隧道')"), 35_000)
    report('Guides desktop window displays the private model and SSH outage notice')
    await api(desktop, '/api/assistant/chat', 503, { method: 'POST', json: plannerRequest })
    await api(desktop, `${workspace}/messages`, 202, { method: 'POST', json: {
      id: randomUUID(), content: 'Add one indoor stop to this itinerary.',
    } })
    const failedPlan = await until(async () => {
      const state = await api(desktop, workspace, 200)
      return state.error ? state : null
    }, 20_000)
    assert.match(failedPlan.error, /GPU/)
    assert.equal(failedPlan.plan.title, savedPlan.plan.title)
    const search = await api(desktop, '/api/assistant/chat', 200, { method: 'POST', json: searchRequest })
    assert.equal(search.search.modelStatus, 'offline')
    assert.ok(search.search.posts.length > 0)
    await api(desktop, '/api/auth/me', 200)
    report('Guides AI workspace saved the itinerary and preserved it after a provider outage')
    report('two configurable AI endpoints and graceful outage with a local compatible test service')
  } finally { await quit(desktop) }

  const reopened = await start(data, debugPort)
  try {
    await api(reopened, '/api/auth/login', 200, { method: 'POST', json: { username: name, password } })
    assert.equal(await api(reopened, `/api/footprints/${photo.id}/image`, 200, { binary: true }), sha(image))
    assert.ok((await api(reopened, '/api/guides', 200)).some(item => item.id === guideId))
    assert.equal((await api(reopened, `/api/community/posts/${postId}`, 200)).title, 'Windows test guide')
    await api(reopened, '/api/auth/login', 200, { method: 'POST', json: { username: `${name}_b`, password } })
    assert.equal((await api(reopened, '/api/assistant/planner-workspace', 200)).plan?.title, 'Desktop fixture itinerary')
    report('exit, relaunch, login, and persistence of photo, guide and community post')
  } finally { await quit(reopened) }
}

async function main() {
  await fs.mkdir(parent, { recursive: true })
  const data = await fs.mkdtemp(path.join(path.resolve(parent), 'acceptance-'))
  const model = { offline: false, requests: [] }
  const server = http.createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/v1/models') {
      if (request.headers.authorization !== 'Bearer local-test-key') { response.writeHead(401).end(); return }
      response.writeHead(model.offline ? 503 : 200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ data: [{ id: 'test-planner' }, { id: 'test-search' }] }))
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model: id } = JSON.parse(Buffer.concat(chunks))
    model.requests.push(id)
    if (model.offline) { response.writeHead(503).end(); return }
    const content = id === 'test-search' ? '天坛的祈年殿值得看 [P1]。' : JSON.stringify({ answer: 'Fixture plan', plan: {
      title: 'Desktop fixture itinerary', destination: 'Hangzhou, China', city: 'Hangzhou', province: 'Zhejiang',
      snapshot: 'Lakeside day', experiences: ['West Lake'], localFlavors: 'Longjing tea',
      days: [{ title: 'Lakeside', stops: [{ place: 'West Lake', start: '09:00', end: '11:00', notes: 'Walk along the shore.' }] }],
    } })
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }))
  })
  const modelPort = await freePort()
  model.start = async () => {
    server.listen(modelPort, '127.0.0.1')
    await once(server, 'listening')
  }
  const endpoint = `http://127.0.0.1:${modelPort}/v1/chat/completions`
  await fs.writeFile(path.join(data, 'desktop.json'), JSON.stringify({ port: await freePort() }))
  await fs.writeFile(path.join(data, 'services.properties'), [
    `ELSEWHERE_PLANNER_MODEL_URL=${endpoint}`, 'ELSEWHERE_PLANNER_MODEL_ID=test-planner',
    `ELSEWHERE_SEARCH_MODEL_URL=${endpoint}`, 'ELSEWHERE_SEARCH_MODEL_ID=test-search',
    'ELSEWHERE_PRIVATE_AI_KEY=local-test-key', `REDIS_PORT=${redisPort || 1}`,
    `REDIS_PASSWORD=${process.env.ELSEWHERE_TEST_REDIS_PASSWORD || ''}`, 'REDIS_DATABASE=1', '',
  ].join('\n'))
  console.log(`Acceptance data: ${data}`)
  try { await accept(data, model) } finally { if (server.listening) server.close() }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
