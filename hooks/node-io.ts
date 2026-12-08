import { execFile, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { HostIO } from './host.ts'

// The first git on PATH whose install holds usr/bin/bash.exe (Git for Windows).
// A bundled git without Git Bash cannot do byte-exact writes.
function findGit(): string {
  if (process.platform !== 'win32') return 'git'
  try {
    const found = execFileSync('where', ['git'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter(l => l !== '')
    for (const exe of found) {
      let dir = dirname(exe)
      for (let i = 0; i < 3; i++, dir = dirname(dir)) {
        if (existsSync(join(dir, 'usr', 'bin', 'bash.exe'))) return exe
      }
    }
    return found[0] ?? 'git'
  } catch {
    return 'git'
  }
}

const GIT = findGit()

const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'GIT_EXEC_PATH'))

export const io: HostIO = {
  run: (argv, init) =>
    new Promise(resolve => {
      const file = argv[0] === 'git' ? GIT : argv[0]!
      const child = execFile(file, argv.slice(1), { cwd: init?.cwd, env: ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1
        resolve({ exitCode: code, stdout, stderr })
      })
      child.stdin?.end(init?.stdin)
    }),
  exists: async p => existsSync(p),
  stat: async p => {
    const s = await stat(p)
    return { size: s.size, mtimeMs: s.mtimeMs }
  },
  readBase64: async p => (await readFile(p)).toString('base64'),
  writeText: (p, t) => writeFile(p, t, 'utf8'),
  now: async () => Date.now(),
}
