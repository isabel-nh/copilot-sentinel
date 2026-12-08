import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gateStatus } from './gate-tool.ts'
import { createHost } from './host.ts'
import { io } from './node-io.ts'
import { buildTable } from './types.ts'

let fileTypes = ''
try {
  const cfg = JSON.parse(readFileSync(join(homedir(), '.copilot', 'sentinel.json'), 'utf8'))
  if (cfg.fileTypes !== undefined) fileTypes = JSON.stringify(cfg.fileTypes)
} catch {}

const repo = (process.argv[2] ?? process.cwd()).replace(/\\/g, '/')
console.log(await gateStatus(await createHost(io), repo, buildTable(fileTypes).table))
