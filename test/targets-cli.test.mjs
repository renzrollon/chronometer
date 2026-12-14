// bin/targets.mjs: list, install and selftest (spec: eval-targets "Dependency cache built by one
// command", "Installs are offline unless asked", "Target self-test").
// The fixture target's install command is a short node script; no package manager runs.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { main } from '../bin/targets.mjs'

const temps = []
const temp = prefix => {
  const dir = mkdtempSync(join(tmpdir(), `chronometer-cli-${prefix}-`))
  temps.push(dir)
  return dir
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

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
const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { env: GIT_ENV, encoding: 'utf8' }).trim()

// The stub install: records whether the offline variable was set, and fails offline when the
// lockfile says it needs the network.
const INSTALL = [
  "const fs = require('node:fs')",
  "const offline = process.env.FIXTURE_OFFLINE === '1'",
  "if (offline && fs.readFileSync('lock.json', 'utf8').includes('needs-network')) { console.error('ENOTFOUND registry'); process.exit(1) }",
  "fs.mkdirSync('node_modules', { recursive: true })",
  "fs.writeFileSync('node_modules/mode.txt', offline ? 'offline' : 'online')"
].join(';')

const PASSING = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
test('dependencies are placed', () => assert.ok(existsSync('node_modules/mode.txt')))
test('second fixture test', () => assert.equal(1 + 1, 2))
`
const HANGING = `import { test } from 'node:test'
test('this one never ends', () => new Promise(() => setInterval(() => {}, 1000)))
`
const FAILING = `import { test } from 'node:test'
import assert from 'node:assert/strict'
test('this one fails', () => assert.equal(1, 2))
test('this one passes', () => assert.equal(1, 1))
`

/** A harness root with one declared target `fixture` over a one-commit checkout. */
function fixture({ install = true, lock = '{}', test: testSource = PASSING, checkout = true } = {}) {
  const repo = join(temp('repo'), 'checkout')
  const root = temp('root')
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  write(join(repo, 'lock.json'), lock)
  write(join(repo, 'test', 'a.test.mjs'), testSource)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'fixture')
  const commit = git(repo, 'rev-parse', 'HEAD')
  const declaration = {
    name: 'fixture',
    repo: { env: 'FIXTURE_REPO', default: join(repo, 'unused') },
    projectDir: '.',
    node: '20.0.0',
    runner: 'node-test',
    install: install ? { argv: ['node', '-e', INSTALL], inputs: ['lock.json'], dir: 'node_modules', offlineEnv: { FIXTURE_OFFLINE: '1' } } : null,
    testFiles: ['test/**/*.test.mjs'],
    testPaths: ['test/**'],
    sourcePaths: ['src/**'],
    frozen: [],
    strip: [],
    requiredAllowed: [],
    staticTools: [],
    briefLine: 'fixture',
    checkCommit: commit
  }
  write(join(root, 'targets', 'fixture', 'target.json'), `${JSON.stringify(declaration, null, 2)}\n`)
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, FIXTURE_REPO: checkout ? repo : join(repo, 'missing') }
  const out = []
  const err = []
  const io = { env, root, log: line => out.push(line), error: line => err.push(line) }
  const run = (...argv) => main(argv, io)
  const runWithin = (timeoutMs, ...argv) => main(argv, { ...io, timeoutMs })
  const selftest = () => JSON.parse(readFileSync(join(root, '.cache', 'fixture', 'selftest.json'), 'utf8'))
  const entries = () => {
    const dir = join(root, '.cache', 'fixture', 'deps')
    return existsSync(dir) ? readdirSync(dir).filter(name => !name.startsWith('.')) : []
  }
  return { repo, root, env, commit, run, runWithin, out, err, selftest, entries, text: () => [...out, ...err].join('\n') }
}

describe('targets list', () => {
  test('prints every declared target with its checkout and whether it exists', async () => {
    const f = fixture()
    assert.equal(await f.run('list'), 0)
    const lines = f.out
    assert.ok(lines.some(line => line.startsWith('kettle\t')), lines.join('\n'))
    assert.ok(lines.some(line => line.startsWith('griddle\t')))
    const own = lines.find(line => line.startsWith('fixture\t'))
    assert.match(own, /\tpresent$/)
    const missing = fixture({ checkout: false })
    await missing.run('list')
    assert.match(missing.out.find(line => line.startsWith('fixture\t')), /\tmissing$/)
  })
})

describe('targets install', () => {
  test('builds the entry, then reports the existing entry the second time', async () => {
    const f = fixture()
    assert.equal(await f.run('install', 'fixture'), 0)
    assert.match(f.out.at(-1), /installed the dependency entry/)
    assert.equal(f.entries().length, 1)
    assert.equal(await f.run('install', 'fixture'), 0)
    assert.match(f.out.at(-1), /already exists; nothing installed/)
    assert.equal(f.entries().length, 1)
  })

  test('is offline without --online, and not with it', async () => {
    const offline = fixture()
    await offline.run('install', 'fixture')
    const dir = join(offline.root, '.cache', 'fixture', 'deps', offline.entries()[0], 'node_modules', 'mode.txt')
    assert.equal(readFileSync(dir, 'utf8'), 'offline')
    const online = fixture()
    await online.run('install', 'fixture', '--online')
    const file = join(online.root, '.cache', 'fixture', 'deps', online.entries()[0], 'node_modules', 'mode.txt')
    assert.equal(readFileSync(file, 'utf8'), 'online')
  })

  test('a failed offline install prints the --online line and exits non-zero; with --online it succeeds', async () => {
    const f = fixture({ lock: '{"needs-network":true}' })
    assert.equal(await f.run('install', 'fixture'), 1)
    assert.match(f.err.join('\n'), /ENOTFOUND registry/)
    assert.match(f.err.join('\n'), /--online/)
    assert.deepEqual(f.entries(), [], 'a failed install leaves no entry')
    assert.equal(await f.run('install', 'fixture', '--online'), 0)
    assert.equal(f.entries().length, 1)
  })

  test('a target with no install exits 0 and writes nothing', async () => {
    const f = fixture({ install: false })
    assert.equal(await f.run('install', 'fixture'), 0)
    assert.match(f.out.join('\n'), /declares no install/)
    assert.equal(existsSync(join(f.root, '.cache')), false)
  })

  test('an unknown target or task is refused', async () => {
    const f = fixture()
    assert.equal(await f.run('install', 'nope'), 1)
    assert.match(f.err.join('\n'), /not a declared target/)
    assert.equal(await f.run('install', 'fixture', '--task', 'F9'), 1)
    assert.match(f.err.join('\n'), /no task F9/)
  })

  test('--task installs from that task snapshot', async () => {
    const f = fixture()
    write(join(f.root, 'tasks', 'F1', 'task.json'), `${JSON.stringify({ task: 'F1', target: 'fixture', base: f.commit })}\n`)
    assert.equal(await f.run('install', 'fixture', '--task', 'F1'), 0)
    assert.equal(f.entries().length, 1)
  })
})

describe('targets selftest', () => {
  test('a green suite writes the record and exits 0, with the scratch tree removed', async () => {
    const f = fixture()
    await f.run('install', 'fixture')
    const before = readdirSync(tmpdir()).filter(name => name.startsWith('chrono-oracle-'))
    assert.equal(await f.run('selftest', 'fixture'), 0, f.text())
    const record = f.selftest()
    assert.equal(record.schema, 'chronometer.selftest/1')
    assert.equal(record.status, 'pass')
    assert.equal(record.commit, f.commit)
    assert.match(record.depsKey, /-node\d+$/)
    assert.match(record.node, /^v\d+\./)
    assert.equal(record.runner.name, 'node-test')
    assert.deepEqual(record.counts, { total: 2, passed: 2, failed: 0 })
    assert.deepEqual(record.failing, [])
    assert.equal(typeof record.durationMs, 'number')
    const after = readdirSync(tmpdir()).filter(name => name.startsWith('chrono-oracle-'))
    assert.deepEqual(after.filter(name => !before.includes(name)), [])
  })

  test('a failing test is named, and the exit is non-zero', async () => {
    const f = fixture({ test: FAILING })
    await f.run('install', 'fixture')
    assert.equal(await f.run('selftest', 'fixture'), 1)
    const record = f.selftest()
    assert.equal(record.status, 'fail')
    assert.deepEqual(record.failing, ['this one fails'])
    assert.deepEqual(record.counts, { total: 2, passed: 1, failed: 1 })
    assert.match(f.err.join('\n'), /failing: this one fails/)
  })

  test('a runner that never exits is killed at the limit, recorded as a failure, and leaves no scratch tree', async () => {
    const f = fixture({ install: false, test: HANGING })
    const before = readdirSync(tmpdir()).filter(name => name.startsWith('chrono-oracle-'))
    assert.equal(await f.runWithin(2000, 'selftest', 'fixture'), 1)
    const record = f.selftest()
    assert.equal(record.status, 'fail')
    assert.match(record.reason, /^the test command did not complete: timed out after 2000 ms/)
    const after = readdirSync(tmpdir()).filter(name => name.startsWith('chrono-oracle-'))
    assert.deepEqual(after.filter(name => !before.includes(name)), [])
  })

  test('a missing checkout is unobserved with the reason, and exits non-zero', async () => {
    const f = fixture({ checkout: false })
    assert.equal(await f.run('selftest', 'fixture'), 1)
    const record = f.selftest()
    assert.equal(record.status, 'unobserved')
    assert.match(record.reason, /checkout .* does not exist/)
    assert.equal(record.counts, null)
  })

  test('a missing dependency entry is unobserved and names the install command', async () => {
    const f = fixture()
    assert.equal(await f.run('selftest', 'fixture'), 1)
    const record = f.selftest()
    assert.equal(record.status, 'unobserved')
    assert.match(record.reason, /no dependency entry/)
    assert.match(record.reason, /node bin\/targets\.mjs install fixture/)
    assert.match(record.depsKey, /-node\d+$/)
  })

  test('a target with no install self-tests without an entry', async () => {
    const f = fixture({ install: false, test: FAILING.replace('assert.equal(1, 2)', 'assert.equal(2, 2)') })
    assert.equal(await f.run('selftest', 'fixture'), 0, f.text())
    assert.equal(f.selftest().depsKey, null)
  })
})

describe('targets usage', () => {
  test('an unknown command or option prints usage and exits 2', async () => {
    const f = fixture()
    assert.equal(await f.run('frobnicate'), 2)
    assert.equal(await f.run('list', '--bogus'), 2)
    assert.equal(await f.run('install'), 2)
    assert.match(f.err.join('\n'), /usage: node bin\/targets\.mjs list/)
  })
})
