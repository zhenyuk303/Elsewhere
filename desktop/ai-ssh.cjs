const path = require('node:path')

function readAiSsh(value) {
  if (value === undefined) return undefined
  const isPort = port => Number.isInteger(port) && port >= 1 && port <= 65535
  if (!value || typeof value.host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(value.host)
      || typeof value.user !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_-]{0,31}$/.test(value.user)
      || !isPort(value.port) || !isPort(value.plannerPort)
      || (value.searchPort !== undefined && !isPort(value.searchPort))
      || typeof value.identityFile !== 'string' || !path.isAbsolute(value.identityFile)
      || /[\r\n\0]/.test(value.identityFile)) {
    throw new Error('Invalid AI SSH settings. Check the host, ports, user and absolute identity file path.')
  }
  return { host: value.host, user: value.user, port: value.port, identityFile: value.identityFile,
    plannerPort: value.plannerPort, searchPort: value.searchPort }
}

function tunnelArguments(settings, local) {
  return ['-F', 'none', '-N', '-T', '-n', '-p', String(settings.port), '-i', settings.identityFile,
    '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ForwardAgent=no',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=8',
    '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2', '-o', 'LogLevel=ERROR',
    '-L', `127.0.0.1:${local.planner}:127.0.0.1:${settings.plannerPort}`,
    ...(settings.searchPort ? ['-L', `127.0.0.1:${local.search}:127.0.0.1:${settings.searchPort}`] : []),
    `${settings.user}@${settings.host}`]
}

module.exports = { readAiSsh, tunnelArguments }
