// lib/snapshot.mjs buildArchiveSnapshot on a fixture repository (task 1.5, eval-targets "Snapshot by starting commit").

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { buildArchiveSnapshot } from '../lib/snapshot.mjs'

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
  NODE_TEST_CONTEXT: undefined
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' }).trim()

const FILES = {
  'src/a.js': 'export const a = 1\n',
  'src/deep/b.js': 'export const b = 2\n',
  'test/a.test.js': 'import "../src/a.js"\n',
  'answer/key.md': 'the answer\n',
  'notes/only/answer.txt': 'also the answer\n',
  'README.md': '# fixture\n'
}
const STRIP = ['answer/**', 'notes/**']

function listAll(dir, rel = '') {
  const out = []
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...listAll(dir, path))
    else out.push(path)
  }
  return out.sort()
}

describe('buildArchiveSnapshot', () => {
  let work
  let repo
  let commit

  before(() => {
    work = mkdtempSync(join(tmpdir(), 'chrono-snap-'))
    repo = join(work, 'repo')
    mkdirSync(repo)
    git(repo, 'init', '-q')
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), text)
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'start')
    commit = git(repo, 'rev-parse', 'HEAD')
  })
  after(() => rmSync(work, { recursive: true, force: true }))

  test('stripped paths are absent, every other file matches the commit, and emptied directories go', async () => {
    const outDir = join(work, 'out-a')
    const built = await buildArchiveSnapshot({ repo, commit: commit.slice(0, 12), strip: STRIP, outDir })
    assert.equal(built.commit, commit)
    assert.equal(built.outDir, outDir)
    const kept = Object.keys(FILES).filter(path => !path.startsWith('answer/') && !path.startsWith('notes/')).sort()
    assert.deepEqual(listAll(outDir), kept)
    for (const path of kept) assert.equal(readFileSync(join(outDir, path), 'utf8'), FILES[path])
    assert.equal(existsSync(join(outDir, 'answer')), false)
    assert.equal(existsSync(join(outDir, 'notes')), false)
  })

  test('the result has no .git and no temporary sibling is left', async () => {
    const outDir = join(work, 'out-b')
    await buildArchiveSnapshot({ repo, commit, strip: [], outDir })
    assert.equal(existsSync(join(outDir, '.git')), false)
    assert.deepEqual(readdirSync(work).filter(name => name.includes('.tmp-')), [])
    assert.deepEqual(listAll(outDir), Object.keys(FILES).sort())
  })

  test('an unresolvable commit names the commit and the checkout and leaves nothing', async () => {
    const outDir = join(work, 'out-c')
    const bad = 'f'.repeat(40)
    await assert.rejects(
      buildArchiveSnapshot({ repo, commit: bad, strip: STRIP, outDir }),
      error => error.message.includes(bad) && error.message.includes(repo)
    )
    assert.equal(existsSync(outDir), false)
    assert.deepEqual(readdirSync(work).filter(name => name.includes('.tmp-')), [])
  })

  test('a missing checkout is refused, naming the path it was given', async () => {
    const missing = join(work, 'nowhere')
    await assert.rejects(buildArchiveSnapshot({ repo: missing, commit, outDir: join(work, 'out-d') }), error => error.message.includes(missing))
  })

  test('an output directory inside the checkout is refused', async () => {
    const outDir = join(repo, 'snap')
    await assert.rejects(buildArchiveSnapshot({ repo, commit, outDir }), /inside the checkout/)
    assert.equal(existsSync(outDir), false)
  })

  test('a rebuild replaces the old tree', async () => {
    const outDir = join(work, 'out-e')
    await buildArchiveSnapshot({ repo, commit, strip: [], outDir })
    writeFileSync(join(outDir, 'stray.txt'), 'x')
    await buildArchiveSnapshot({ repo, commit, strip: STRIP, outDir })
    assert.equal(existsSync(join(outDir, 'stray.txt')), false)
    assert.equal(existsSync(join(outDir, 'answer')), false)
  })
})
