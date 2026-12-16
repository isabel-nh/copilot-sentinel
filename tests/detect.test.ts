import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'
import { changedSince, snapshot } from '../hooks/detect.ts'
import { createHost, type Host } from '../hooks/host.ts'
import { io } from '../hooks/node-io.ts'
import { buildTable } from '../hooks/types.ts'

const { table } = buildTable('')
let host: Host

before(async () => {
  host = await createHost(io)
})

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'sentinel-test-')).replace(/\\/g, '/')
  const g = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' })
  g('init', '-q', '-b', 'main')
  g('config', 'user.email', 'a@b.c')
  g('config', 'user.name', 'x')
  g('config', 'core.autocrlf', 'false')
  const write = (p: string, text: string) => {
    mkdirSync(join(root, p, '..'), { recursive: true })
    writeFileSync(join(root, p), text)
  }
  const commit = (msg: string) => {
    g('add', '-A')
    g('commit', '-qm', msg)
  }
  write('a.yml', 'a: 1\n')
  commit('base')
  return { root, g, write, commit }
}

// `other` adds many typed files and an attributes file. `main` moves on.
function diverged() {
  const r = repo()
  r.g('checkout', '-qb', 'other')
  for (let i = 0; i < 20; i++) r.write(`d/f${i}.yml`, `k: ${i}\n`)
  r.write('.gitattributes', '*.yml text eol=crlf\n')
  r.commit('other')
  r.g('checkout', '-q', 'main')
  r.write('b.yml', 'b: 1\n')
  r.commit('main')
  return r
}

const run = async (root: string, start: number, snap?: Awaited<ReturnType<typeof snapshot>>) =>
  (await changedSince(host, root, start, table, snap)).map(p => p.slice(root.length + 1)).sort()

describe('changedSince', () => {
  it('marks nothing after a clean merge', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('merge', '-q', '--no-edit', 'other')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('marks nothing when the index is stale against a merged worktree', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('merge', '-q', '--no-edit', 'other')
    r.g('reset', '-q', '--mixed', 'HEAD~1')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('marks nothing without a snapshot after a merge', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    r.g('merge', '-q', '--no-edit', 'other')
    r.g('reset', '-q', '--mixed', 'HEAD~1')
    assert.deepEqual(await run(r.root, start, undefined), [])
  })

  it('marks nothing for an in-progress merge whose index is stale', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('merge', '-q', '--no-commit', '--no-ff', 'other')
    r.g('read-tree', 'HEAD')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('marks nothing for files that a stash pop restores', async () => {
    const r = repo()
    r.write('a.yml', 'a: 2\n')
    r.g('stash', 'push', '-q')
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('stash', 'apply', '-q')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('marks nothing for files that a rebase rewrites', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('checkout', '-q', 'other')
    r.g('rebase', '-q', 'main')
    r.g('reset', '-q', '--mixed', 'ORIG_HEAD')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('marks nothing for files that differ from HEAD only in line endings', async () => {
    const r = repo()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.write('a.yml', 'a: 1\r\n')
    assert.deepEqual(await run(r.root, start, snap), [])
  })

  it('still marks a real edit made while a merge runs', async () => {
    const r = diverged()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    r.g('merge', '-q', '--no-edit', 'other')
    appendFileSync(join(r.root, 'd/f3.yml'), 'extra: 1\n')
    r.g('reset', '-q', '--mixed', 'HEAD~1')
    assert.deepEqual(await run(r.root, start, snap), ['d/f3.yml'])
  })

  it('still marks a real edit', async () => {
    const r = repo()
    const start = Date.now() - 1000
    const snap = await snapshot(host, r.root, table)
    appendFileSync(join(r.root, 'a.yml'), 'b: 2\n')
    assert.deepEqual(await run(r.root, start, snap), ['a.yml'])
  })
})
