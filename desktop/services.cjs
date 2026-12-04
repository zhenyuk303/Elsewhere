const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const { createWriteStream } = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const mysql = require('mysql2/promise')
const { tunnelArguments } = require('./ai-ssh.cjs')

const bind = '127.0.0.1'
const managedUser = 'elsewhere_app'
const shutdownUser = 'elsewhere_shutdown'

async function exists(file) {
  try { await fs.access(file); return true } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

async function freePort() {
  const listener = net.createServer()
  return new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, bind, () => {
      const { port } = listener.address()
      listener.close(error => error ? reject(error) : resolve(port))
    })
  })
}

function credentials() {
  return Object.fromEntries(['root', 'app', 'shutdown'].map(name => [name, randomBytes(32).toString('hex')]))
}

function spawnLogged(command, args, options, logfile, redactTemporaryPassword = false) {
  const child = spawn(command, args, { ...options, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const stream = createWriteStream(logfile)
  stream.on('error', error => console.error('Unable to write service log:', error.code))
  for (const output of [child.stdout, child.stderr]) {
    if (redactTemporaryPassword) {
      createInterface({ input: output }).on('line', line => {
        stream.write(line.replace(/(temporary password is generated for root@localhost:).*/i, '$1 [redacted]') + '\n')
      })
    } else {
      output.pipe(stream, { end: false })
    }
  }
  child.stdin.on('error', () => {})
  child.done = new Promise(resolve => {
    child.once('error', error => { stream.write(`${error.message}\n`); resolve({ error }) })
    child.once('close', code => { stream.end(); resolve({ code }) })
  })
  return child
}

async function awaitExit(child, timeout) {
  return Promise.race([child.done.then(() => true), delay(timeout, false, { ref: false })])
}

async function stopChild(child, timeout) {
  if (!child || await awaitExit(child, timeout)) return
  child.kill()
  await awaitExit(child, 3000)
}

async function bootstrapFile(file, secret) {
  await fs.writeFile(file, [
    `ALTER USER 'root'@'localhost' IDENTIFIED BY '${secret.root}' ACCOUNT LOCK;`,
    `CREATE USER IF NOT EXISTS '${shutdownUser}'@'${bind}' IDENTIFIED BY '${secret.shutdown}';`,
    `GRANT SHUTDOWN ON *.* TO '${shutdownUser}'@'${bind}';`,
    "CREATE DATABASE IF NOT EXISTS elsewhere CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;",
    `CREATE USER IF NOT EXISTS '${managedUser}'@'${bind}' IDENTIFIED BY '${secret.app}';`,
    `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES, INDEX ON elsewhere.* TO '${managedUser}'@'${bind}';`,
  ].join('\n') + '\n', { mode: 0o600 })
}

function jdbc(port, database, keyFile) {
  const options = new URLSearchParams({
    characterEncoding: 'UTF-8', connectionTimeZone: 'UTC', forceConnectionTimeZoneToSession: 'true',
    allowPublicKeyRetrieval: 'false',
  })
  if (keyFile) {
    options.set('sslMode', 'DISABLED')
    options.set('serverRSAPublicKeyFile', keyFile.replaceAll('\\', '/'))
  }
  return `jdbc:mysql://${bind}:${port}/${database}?${options}`
}

class Services {
  constructor({ resources, data, safeStorage, settings, backendKey, onFailure }) {
    Object.assign(this, { resources, data, safeStorage, settings, backendKey, onFailure })
    this.log = path.join(data, 'logs')
    this.abort = new AbortController()
  }

  async start(origin, oauthAvailable, provision = null) {
    if (provision && (this.settings.mysql || !provision.password)) {
      throw new Error('Account provisioning requires managed desktop MySQL and ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD.')
    }
    await fs.mkdir(this.log, { recursive: true })
    const database = this.settings.mysql ?? await this.startMysql()
    this.abort.signal.throwIfAborted()
    if (provision) await this.backupAccounts()
    if (this.settings.aiSsh) await this.startAiTunnel()
    return this.startJava(database, origin, oauthAvailable, provision)
  }

  async startAiTunnel() {
    const ssh = this.settings.aiSsh
    const local = { planner: await freePort() }
    if (ssh.searchPort) {
      do { local.search = await freePort() } while (local.search === local.planner)
    }
    this.abort.signal.throwIfAborted()
    this.modelArgs = Object.entries(local).map(([scope, port]) =>
      `--ELSEWHERE_${scope.toUpperCase()}_MODEL_URL=http://${bind}:${port}/v1/chat/completions`)
    const command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'OpenSSH', 'ssh.exe')
    this.tunnelRun = this.keepAiTunnel(command, tunnelArguments(ssh, local))
  }

  async keepAiTunnel(command, args) {
    try {
      while (!this.abort.signal.aborted) {
        this.tunnel = spawnLogged(command, args, { cwd: this.data }, path.join(this.log, 'ai-ssh.log'))
        await this.tunnel.done
        this.tunnel = undefined
        await delay(30_000, undefined, { signal: this.abort.signal, ref: false })
      }
    } catch (error) {
      if (!this.abort.signal.aborted) console.error('Unable to run the model SSH tunnel:', error.code)
    }
  }

  async backupAccounts() {
    const { port, keyFile, secret } = this.database
    const connection = await mysql.createConnection({
      host: bind, port, user: managedUser, password: secret.app, database: 'elsewhere',
      serverPublicKey: await fs.readFile(keyFile, 'utf8'), supportBigNumbers: true, bigNumberStrings: true,
    })
    try {
      const [tables] = await connection.query("SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users'")
      if (!tables.length) return
      const [accounts] = await connection.query('SELECT id,username,username_key,password_hash FROM users ORDER BY id')
      const backup = await this.safeStorage.encryptStringAsync(JSON.stringify(accounts))
      const filename = path.join(this.data, `account-credentials-${Date.now()}.dpapi`)
      await fs.writeFile(filename, backup, { flag: 'wx', mode: 0o600 })
    } finally {
      await connection.end()
    }
  }

  async startMysql() {
    const home = path.join(this.resources, 'mysql')
    const exe = path.join(home, 'bin', 'mysqld.exe')
    const data = path.join(this.data, 'mysql-data')
    const secretFile = path.join(this.data, 'mysql-credentials.dpapi')
    const init = path.join(this.data, 'mysql-setup.sql')
    const initialized = path.join(this.data, 'mysql-ready')
    const base = ['--no-defaults', `--basedir=${home}`, '--console']
    let secret
    if (await exists(secretFile)) {
      const { result } = await this.safeStorage.decryptStringAsync(await fs.readFile(secretFile))
      secret = JSON.parse(result)
    } else {
      if (await exists(data)) throw new Error('MySQL credentials are missing from this data folder.')
      secret = credentials()
      const encrypted = await this.safeStorage.encryptStringAsync(JSON.stringify(secret))
      await fs.writeFile(secretFile, encrypted, { flag: 'wx', mode: 0o600 })
    }
    if (!Object.values(secret).every(value => /^[0-9a-f]{64}$/.test(value)) || !secret.root || !secret.app || !secret.shutdown) {
      throw new Error('MySQL credentials in the data folder are invalid.')
    }

    if (!await exists(data)) {
      if (await exists(initialized)) throw new Error('The existing MySQL data directory is missing.')
      const staging = await fs.mkdtemp(path.join(this.data, 'mysql-initializing-'))
      this.abort.signal.throwIfAborted()
      this.initializer = spawnLogged(exe, [...base, '--initialize', `--datadir=${staging}`],
        { cwd: home }, path.join(this.log, 'mysql-initialize.log'), true)
      const result = await this.initializer.done
      if (result.code !== 0) throw new Error('MySQL initialization failed. See mysql-initialize.log.')
      await fs.rename(staging, data)
    }

    const bootstrap = !await exists(initialized)
    if (bootstrap) await bootstrapFile(init, secret)
    else await fs.rm(init, { force: true })
    const port = await freePort()
    const keyFile = path.join(data, 'public_key.pem')
    this.database = { port, database: 'elsewhere', username: managedUser, keyFile, secret }
    this.abort.signal.throwIfAborted()
    this.mysql = spawnLogged(exe, [...base, `--datadir=${data}`, `--bind-address=${bind}`, `--port=${port}`,
      `--pid-file=${path.join(this.data, 'mysql.pid')}`,
      '--mysqlx=OFF', '--skip-log-bin', '--innodb-buffer-pool-size=64M', '--max-connections=25',
      '--skip-name-resolve', '--local-infile=OFF', ...(bootstrap ? [`--init-file=${init}`] : [])],
    { cwd: home }, path.join(this.log, 'mysql.log'))
    const deadline = Date.now() + 75_000
    try {
      while (Date.now() < deadline) {
        if (this.mysql.exitCode !== null || !this.mysql.pid) break
        try {
          await this.mysqlQuery(managedUser, secret.app, 'SELECT 1', 'elsewhere')
          if (bootstrap) await fs.writeFile(initialized, '1\n')
          this.watch(this.mysql, 'MySQL')
          return this.database
        } catch (error) {
          if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ER_SERVER_SHUTDOWN'].includes(error.code)) throw error
          await delay(300, undefined, { signal: this.abort.signal })
        }
      }
      throw new Error('MySQL did not start. See mysql.log.')
    } finally {
      if (bootstrap) await fs.rm(init, { force: true })
    }
  }

  async mysqlQuery(user, password, sql, database) {
    const { port, keyFile } = this.database
    const serverPublicKey = await fs.readFile(keyFile, 'utf8')
    const connection = await mysql.createConnection({
      host: bind, port, user, password, database, connectTimeout: 1000, serverPublicKey,
    })
    try {
      await connection.query({ sql, timeout: 3000 })
    } finally {
      connection.destroy()
    }
  }

  async startJava(database, origin, oauthAvailable, provision) {
    const { port, username, keyFile, secret } = database
    const url = jdbc(port, database.database, keyFile)
    const callbacks = ['google', 'github'].map(provider =>
      [`--elsewhere.oauth.${provider}.redirect-uri=${origin}/api/auth/oauth/${provider}/callback`,
        ...(oauthAvailable ? [] : [`--elsewhere.oauth.${provider}.client-id=`])]).flat()
    const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(?:SPRING_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|DB_|ELSEWHERE_|REDIS_|CLIENT_ID_|CLIENT_SECRET_|AMAP_|VITE_|DEEPSEEK_|TAVILY_)/i.test(key)))
    Object.assign(environment, { DB_URL: url, DB_USERNAME: username, ELSEWHERE_DESKTOP_BACKEND_KEY: this.backendKey })
    if (secret) {
      environment.SPRING_DATASOURCE_PASSWORD = secret.app
      environment.ELSEWHERE_DESKTOP_MYSQL_SHUTDOWN = secret.shutdown
    }
    if (provision) {
      environment.ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD = provision.password
      environment.ELSEWHERE_LOCAL_ACCOUNTS_RESET_PASSWORDS = String(provision.resetPasswords)
    }
    const javaHome = path.join(this.resources, 'java')
    const staticFiles = pathToFileURL(path.join(this.resources, 'web') + path.sep).href
    this.java = spawnLogged(path.join(javaHome, 'bin', 'java.exe'), [
      '-Xms32m', '-Xmx384m', '-XX:ActiveProcessorCount=2', '-jar', path.join(this.resources, 'backend.jar'),
      '--spring.config.import=optional:file:./services.properties', '--server.address=127.0.0.1', '--server.port=0',
      '--server.shutdown=graceful', '--spring.lifecycle.timeout-per-shutdown-phase=5s',
      '--spring.data.redis.port=${REDIS_PORT:1}',
      '--elsewhere.desktop.runtime=true', '--ELSEWHERE_START_LOCAL_MYSQL=false', '--elsewhere.demo.enabled=false',
      '--elsewhere.auth.secure-cookies=false', `--spring.web.resources.static-locations=${staticFiles}`,
      `--spring.datasource.url=${url}`, `--spring.datasource.username=${username}`, ...callbacks, ...(this.modelArgs ?? []),
    ], { cwd: this.data, env: environment }, path.join(this.log, 'backend.log'))

    const lines = createInterface({ input: this.java.stdout })
    const backendPort = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Spring Boot startup timed out. See backend.log.')), 90_000)
      const cancel = () => reject(this.abort.signal.reason)
      this.abort.signal.addEventListener('abort', cancel, { once: true })
      lines.on('line', line => {
        const match = /^ELSEWHERE_DESKTOP_READY ([1-9]\d{0,4})$/.exec(line)
        if (match) resolve(Number(match[1]))
      })
      this.java.done.then(() => reject(new Error('Spring Boot stopped during startup. See backend.log.')))
      lines.once('close', () => { clearTimeout(timeout); this.abort.signal.removeEventListener('abort', cancel) })
    })
    this.watch(this.java, 'Spring Boot')
    const ready = await fetch(`http://${bind}:${backendPort}/`, {
      headers: { 'X-Elsewhere-Desktop-Backend': this.backendKey }, signal: AbortSignal.timeout(5000),
    })
    if (!ready.ok) throw new Error(`Desktop frontend health check returned HTTP ${ready.status}.`)
    await ready.body.cancel()
    return backendPort
  }

  watch(child, name) {
    child.done.then(result => {
      if (!this.abort.signal.aborted) this.onFailure(new Error(`${name} stopped unexpectedly (${result.code ?? result.error?.code ?? 'unknown'}).`))
    })
  }

  async stop() {
    this.abort.abort()
    this.tunnel?.kill()
    await this.tunnelRun
    if (this.java) {
      this.java.stdin.end()
      await stopChild(this.java, 12_000)
    }
    if (this.mysql && this.mysql.exitCode === null) {
      try { await this.mysqlQuery(shutdownUser, this.database.secret.shutdown, 'SHUTDOWN') } catch { /* May already be stopping. */ }
      await stopChild(this.mysql, 8000)
    }
    await stopChild(this.initializer, 500)
  }
}

module.exports = { Services }
