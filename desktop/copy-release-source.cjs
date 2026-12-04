const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const [root, stage] = process.argv.slice(2)
const frontendRoots = ['index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'tsconfig.app.json', 'tsconfig.node.json', 'src', 'public']
const backendRoots = ['backend/pom.xml', 'backend/src/main']
const files = new Set(execFileSync('git', ['ls-files', '-z', '--', ...frontendRoots, ...backendRoots], { cwd: root })
  .toString('utf8').split('\0').filter(Boolean))
files.add('backend/src/main/resources/community/editorial-usernames.json')
files.add('backend/src/main/java/com/elsewhere/PlannerRouteConstraints.java')
files.add('backend/src/main/java/com/elsewhere/PlannerDescriptions.java')
for (const file of files) {
  const parts = file.split('/')
  if (parts.some(part => /^\.env(?:\.|$)|\.local$|\.mv\.db$|\.trace\.db$/i.test(part))) continue
  const frontend = parts[0] !== 'backend'
  const source = path.join(root, file)
  if (!fs.lstatSync(source).isFile()) throw new Error(`Release source must be a regular file: ${file}`)
  const destination = path.join(stage, frontend ? 'frontend' : 'backend', ...(frontend ? parts : parts.slice(1)))
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(source, destination)
}
