import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(repo, 'services', 'vision')
const output = join(repo, 'apps', 'desktop', 'staged', 'vision')
const temp = await mkdtemp(join(tmpdir(), 'game-helper-vision-'))

await cp(join(source, 'package.json'), join(temp, 'package.json'))
await cp(join(source, 'server.js'), join(temp, 'server.js'))

const install = spawnSync('npm', ['install', '--omit=dev', '--no-package-lock', '--no-audit', '--no-fund'], {
  cwd: temp,
  stdio: 'inherit',
  shell: true
})
if (install.status !== 0) {
  await rm(temp, { recursive: true, force: true })
  process.exit(install.status ?? 1)
}

await rm(output, { recursive: true, force: true })
await cp(temp, output, { recursive: true })
await rm(temp, { recursive: true, force: true })

try {
  await cp(join(source, '.cache'), join(output, '.cache'), { recursive: true })
} catch {
  // Language data is downloaded on first OCR run when the cache is absent.
}

console.log(`Vision service staged at ${output}`)
