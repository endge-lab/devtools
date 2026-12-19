import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Архив расширения для Chrome: имя содержит пакет и версию, прежние архивы заменяются.
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const artifacts = join(root, 'artifacts')
const archive = `endge-devtools-chrome-${version}.zip`

mkdirSync(artifacts, { recursive: true })
for (const file of readdirSync(artifacts)) {
  if (/^endge-devtools-chrome.*\.zip$/.test(file)) {
    rmSync(join(artifacts, file))
  }
}
execFileSync('zip', ['-X', '-q', '-r', join(artifacts, archive), '.'], { cwd: join(root, 'dist/extension'), stdio: 'inherit' })
console.log(`Endge DevTools archive: artifacts/${archive}`)
