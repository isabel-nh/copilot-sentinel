import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyToFile } from './apply.ts'
import { bypassDenied, classify, compileWrapper, findRoots, hookBypass, normalizeDrive, plumbingCall, plumbingDenied, repoOf } from './command.ts'
import { changedSince, snapshot } from './detect.ts'
import { unstageSentinels } from './gate-tool.ts'
import { createHost } from './host.ts'
import { io } from './node-io.ts'
import { MARKER } from './rules.ts'
import { scanStagedOrFail } from './scan.ts'
import { stageCalls, stagingDenied, stagingSentinels, stagingShared, stagingSharedDenied } from './stage.ts'
import { buildTable } from './types.ts'

type Config = { fileTypes?: unknown; commitWrapper?: string }

const CONFIG = join(homedir(), '.copilot', 'sentinel.json')
const STATE_DIR = join(tmpdir(), 'copilot-sentinel')
const SHELL = new Set(['bash', 'powershell', 'Bash', 'PowerShell'])
const EDIT = new Set(['edit', 'Edit', 'str_replace_editor', 'str_replace'])
const WRITE = new Set(['create', 'Write', 'write'])

function loadConfig(): Config {
  try {
    return JSON.parse(readFileSync(CONFIG, 'utf8')) as Config
  } catch {
    return {}
  }
}

const count = (s: unknown) => (typeof s === 'string' ? s.split(MARKER).length - 1 : 0)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const statePath = (id: string) => join(STATE_DIR, `${id.replace(/[^\w-]/g, '_')}.json`)

function emit(decision: 'deny' | 'ask', reason: string): never {
  process.stdout.write(JSON.stringify({ permissionDecision: decision, permissionDecisionReason: reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } }))
  process.exit(0)
}

function notice(text: string): never {
  process.stdout.write(JSON.stringify({ additionalContext: text, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }))
  process.exit(0)
}

const commitBlocked = (paths: readonly string[]) =>
  `sentinel: commit blocked. Staged files still carry a sentinel line:\n${paths.map(p => `  ${p}\n`).join('')}Only the user removes sentinel lines, manually, after review.`

async function main() {
  const phase = process.argv[2]
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}') as Record<string, any>
  const tool = String(input.tool_name ?? input.toolName ?? '')
  const args = (input.tool_input ?? input.toolArgs ?? {}) as Record<string, unknown>
  const cwd = normalizeDrive(String(input.cwd ?? process.cwd()))
  const session = String(input.session_id ?? input.sessionId ?? 'default')
  const config = loadConfig()
  const { table } = buildTable(config.fileTypes === undefined ? '' : JSON.stringify(config.fileTypes))
  const host = await createHost(io)
  const wrapper = compileWrapper(config.commitWrapper)
  const filePath = str(args.path) ?? str(args.file_path) ?? str(args.filePath)
  const command = str(args.command)

  if (phase === 'pre') {
    if (EDIT.has(tool)) {
      const oldText = args.old_str ?? args.old_string
      const newText = args.new_str ?? args.new_string
      if (count(oldText) > count(newText)) emit('deny', 'sentinel: denied. Sentinel lines are removed only by the user, manually, after review.')
      return
    }
    if (!SHELL.has(tool) || command === undefined) return
    const body = command
    const bypass = hookBypass(body)
    if (bypass !== undefined) emit('deny', bypassDenied(bypass))
    const plumbing = plumbingCall(body)
    if (plumbing !== undefined) emit('deny', plumbingDenied(plumbing))
    if (stagingShared(body)) emit('deny', stagingSharedDenied())
    for (const call of stageCalls(body, cwd, host.home)) {
      const hits = await stagingSentinels(host, call, table)
      if (hits !== undefined && hits.length > 0) emit('deny', stagingDenied(hits))
    }
    const c = classify(body, cwd, host.home, wrapper.pattern)
    if (c.kind === 'commit' || c.kind === 'wrapper-commit') {
      const repo = (await repoOf(host, c.repo)) ?? c.repo
      const violations = await scanStagedOrFail(host, repo, table)
      if (violations === undefined) emit('deny', 'sentinel: commit blocked. The staged-file scan failed.')
      if (violations.length > 0) emit('deny', commitBlocked(violations))
      return
    }
    if (c.kind === 'other') {
      const roots = await findRoots(host, c.anchor, c.paths, cwd)
      const snaps: Record<string, [string, string][] | null> = {}
      for (const root of roots) {
        const s = await snapshot(host, root, table)
        snaps[root] = s === undefined ? null : [...s]
      }
      mkdirSync(STATE_DIR, { recursive: true })
      writeFileSync(statePath(session), JSON.stringify({ start: Date.now(), snaps }))
    }
    return
  }

  if (phase === 'post') {
    const marked: string[] = []
    const failed: string[] = []
    const mark = async (path: string) => {
      const repo = await repoOf(host, path)
      if (repo === undefined) return
      const rel = normalizeDrive(path).slice(repo.length + 1)
      if ((await host.git(['check-ignore', '-q', '--', rel], repo)).exitCode === 0) return
      const out = await applyToFile(host, normalizeDrive(path), table)
      if (out === 'inserted') marked.push(path)
      else if (typeof out === 'object') failed.push(`${path} (${out.failed})`)
    }
    if ((EDIT.has(tool) || WRITE.has(tool)) && filePath !== undefined) {
      await mark(filePath.startsWith('/') || /^[A-Za-z]:/.test(filePath) ? filePath : `${cwd}/${filePath}`)
    } else if (SHELL.has(tool)) {
      let state: { start: number; snaps: Record<string, [string, string][] | null> } | undefined
      try {
        state = JSON.parse(readFileSync(statePath(session), 'utf8'))
      } catch {}
      if (state !== undefined) {
        for (const [root, snap] of Object.entries(state.snaps)) {
          for (const path of await changedSince(host, root, state.start, table, snap === null ? undefined : new Map(snap))) await mark(path)
          await unstageSentinels(host, root, table)
        }
        writeFileSync(statePath(session), '{}')
      }
    }
    const parts: string[] = []
    if (marked.length > 0) parts.push(`sentinel: added a review line to:\n${marked.map(p => `  ${p}`).join('\n')}`)
    if (failed.length > 0) parts.push(`sentinel: could not add a review line to:\n${failed.map(p => `  ${p}`).join('\n')}`)
    if (parts.length > 0) notice(parts.join('\n'))
  }
}

main().catch(err => {
  process.stderr.write(`sentinel: hook error: ${err instanceof Error ? err.stack : String(err)}\n`)
  process.exit(0)
})
