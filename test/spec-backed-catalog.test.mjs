// Spec-backed tasks: the manifest key and the precheck of the specs it names. Spec: task-catalog
// (Spec-backed tasks; The precheck finds the specs a task names). Change add-spec-backed-griddle-task,
// design section 1.
//
// Every root is thrown away. It declares two targets of its own: `fixture`, whose living specs are
// under `openspec`, and `plain`, which declares none. The precheck runs through the command on a
// two-commit repository built here, as test/open-task-checks.test.mjs does. Nothing reads kettle or
// griddle. Before the code only the tests marked (guard) and the accepted list pass.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { main as targetsMain } from '../bin/targets.mjs'
import { main } from '../bin/tasks.mjs'
import { validateTaskDir } from '../lib/catalog.mjs'
import { loadTargets, snapshotOf } from '../lib/targets.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-spec-backed-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const sha256 = text => createHash('sha256').update(text).digest('hex')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`)
}

const FOUR = ['orders', 'stock-levels', 'price_list', 'v1.sign-in']
const HIDDEN = 'app/test/warn.test.mjs'
const ORACLE = 'app/src/app.mjs'
const LINE = 'tests required'
const INSTALL = "require('node:fs').mkdirSync('node_modules', { recursive: true })"

/** A valid declaration; `extra` adds `livingSpecDirs` to it. */
const declaration = (name, extra = {}) => ({
  name,
  repo: { env: `${name.toUpperCase()}_REPO`, default: join(TMP, 'no-checkout') },
  projectDir: 'app',
  node: '20.0.0',
  runner: 'node-test',
  install: { argv: ['node', '-e', INSTALL], inputs: ['app/lock.json'], dir: 'app/node_modules' },
  testFiles: ['app/test/**/*.test.mjs'],
  testPaths: ['app/test/**'],
  sourcePaths: ['app/src/**'],
  frozen: [],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: LINE,
  checkCommit: 'a'.repeat(40),
  ...extra
})

/** A harness root that declares both targets. */
function harness({ livingSpecDirs = ['openspec'] } = {}) {
  const root = mkdtempSync(join(TMP, 'root-'))
  write(join(root, 'targets', 'fixture', 'target.json'), declaration('fixture', { livingSpecDirs }))
  write(join(root, 'targets', 'plain', 'target.json'), declaration('plain'))
  return root
}

/** Write tasks/<id> under `root`; an override of undefined takes the key out. Returns the task directory. */
function writeTask(root, id, overrides = {}) {
  const manifest = {
    task: id,
    target: 'fixture',
    style: 'open',
    base: 'b'.repeat(40),
    commit: 'c'.repeat(40),
    behaviours: { B1: 'stated', B2: 'stated', B3: 'stated', B4: 'implied', B5: 'implied', B6: 'implied' },
    hidden: [HIDDEN],
    oracle: [ORACLE],
    sha256: { [HIDDEN]: '1'.repeat(64), [ORACLE]: '2'.repeat(64) },
    ...overrides
  }
  const dir = join(root, 'tasks', id)
  write(join(dir, 'task.json'), manifest) // JSON leaves an undefined key out
  write(join(dir, 'brief.md'), `# Warn me\n\nI want a warning.\n\n${LINE}\n`)
  write(join(dir, 'contract.md'), '- `GET /warn` is the warning\n')
  write(join(dir, 'allowed.txt'), 'app/src/**\napp/test/**\n')
  return dir
}

const DETAILED = { style: undefined, behaviours: undefined }

/** The problems of one task, as validateTaskDir reports them. */
const problemsOf = overrides => {
  const root = harness()
  return validateTaskDir(writeTask(root, 'fx-1', overrides), { root })
}

describe('the specBacked key', () => {
  test('an open task of a target with living specs may name four different capabilities', async () => {
    assert.deepEqual(await problemsOf({ specBacked: { capabilities: FOUR } }), [])
    assert.deepEqual(await problemsOf({ specBacked: { capabilities: ['orders'] } }), [])
  })

  test('a target that declares no living-spec directory refuses it, and the message says so', async () => {
    const errors = await problemsOf({ target: 'plain', specBacked: { capabilities: FOUR } })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^fx-1: specBacked .*target plain declares no living-spec directory/)
  })

  test('a detailed task refuses it', async () => {
    const errors = await problemsOf({ ...DETAILED, specBacked: { capabilities: FOUR } })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^fx-1: specBacked is allowed only on an open task/)
  })

  test('a value that is not an object, or has no capabilities, is refused', async () => {
    for (const specBacked of [null, true, 'orders', FOUR]) {
      const errors = await problemsOf({ specBacked })
      assert.equal(errors.length, 1, `${JSON.stringify(specBacked)}: ${errors.join('\n')}`)
      assert.match(errors[0], /^fx-1: specBacked must be an object/)
    }
    const errors = await problemsOf({ specBacked: {} })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^fx-1: specBacked\.capabilities must be a list/)
  })

  test('capabilities that are no list, or an empty one, are refused', async () => {
    for (const capabilities of ['orders', { orders: true }, null, 4]) {
      const errors = await problemsOf({ specBacked: { capabilities } })
      assert.equal(errors.length, 1, `${JSON.stringify(capabilities)}: ${errors.join('\n')}`)
      assert.match(errors[0], /^fx-1: specBacked\.capabilities must be a list/)
    }
    const errors = await problemsOf({ specBacked: { capabilities: [] } })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^fx-1: specBacked\.capabilities is empty/)
  })

  test('a repeated name is refused once, naming it', async () => {
    const errors = await problemsOf({ specBacked: { capabilities: ['orders', 'price_list', 'orders'] } })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^fx-1: specBacked\.capabilities .*"orders"/)
  })

  test('an entry that is not one folder name is refused, naming the entry', async () => {
    for (const entry of ['..', '.', '../other', 'a/b', 'a\\b', '/a', '', ' ', 'a b', 'a\n', '*', 7, null, ['orders']]) {
      const errors = await problemsOf({ specBacked: { capabilities: ['orders', entry] } })
      assert.equal(errors.length, 1, `${JSON.stringify(entry)}: ${errors.join('\n')}`)
      assert.ok(errors[0].startsWith(`fx-1: specBacked.capabilities entry ${JSON.stringify(entry)} `), errors[0])
    }
  })

  test('every bad entry is reported, not only the first', async () => {
    const errors = await problemsOf({ specBacked: { capabilities: ['..', 'a/b', 'orders'] } })
    assert.equal(errors.length, 2, errors.join('\n'))
  })

  test('(guard) a task without the key validates as before, open or detailed, with living specs or without', async () => {
    for (const target of ['fixture', 'plain']) {
      assert.deepEqual(await problemsOf({ target }), [], target)
      assert.deepEqual(await problemsOf({ target, ...DETAILED }), [], target)
    }
  })
})

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: TMP,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid'
}
const git = (repo, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-C', repo, ...args], { env: GIT_ENV, encoding: 'utf8' }).trim()

const HIDDEN_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
test('B1: it warns', async () => {
  const { warn } = await import('../src/app.mjs')
  assert.equal(warn(), 'low')
})
test('B2: the warning is a text', async () => {
  const { warn } = await import('../src/app.mjs')
  assert.equal(typeof warn(), 'string')
})
`
const ANSWER = "export const warn = () => 'low'\n"

/** Run the commands over `root`, keeping what they print. */
function commands(root, env) {
  const out = []
  const err = []
  const options = { env: { PATH: process.env.PATH, HOME: TMP, ...env }, root, log: line => out.push(line), error: line => err.push(line) }
  return { out, err, text: () => [...out, ...err].join('\n'), run: (...argv) => main(argv, options), install: (...argv) => targetsMain(argv, options) }
}

/** The precheck of one task on a real two-commit checkout whose base commit holds `files`. */
async function precheck({ files = {}, specBacked }) {
  const repo = mkdtempSync(join(TMP, 'repo-'))
  git(repo, 'init', '-q', '-b', 'main')
  write(join(repo, 'app', 'lock.json'), '{}\n')
  write(join(repo, 'app', 'package.json'), { name: 'fixture-app', private: true })
  write(join(repo, ORACLE), 'export const warn = () => null\n')
  for (const [path, text] of Object.entries(files)) write(join(repo, path), text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'base')
  const base = git(repo, 'rev-parse', 'HEAD')
  write(join(repo, ORACLE), ANSWER)
  write(join(repo, HIDDEN), HIDDEN_TEST)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'answer')

  const root = harness()
  writeTask(root, 'fx-1', {
    base,
    commit: git(repo, 'rev-parse', 'HEAD'),
    behaviours: { B1: 'stated', B2: 'implied' },
    sha256: { [HIDDEN]: sha256(HIDDEN_TEST), [ORACLE]: sha256(ANSWER) },
    specBacked
  })
  const f = commands(root, { FIXTURE_REPO: repo })
  // The first run builds the snapshot, which the dependency entry is made from.
  await f.run('precheck', 'fx-1')
  assert.equal(await f.install('install', 'fixture', '--task', 'fx-1'), 0, f.text())
  f.out.length = 0
  f.err.length = 0
  return { code: await f.run('precheck', 'fx-1'), ...f }
}

const specs = (names, dir = 'openspec') => Object.fromEntries(names.map(name => [`${dir}/specs/${name}/spec.md`, `# ${name}\n`]))

// What the precheck printed for a passing open task before the key existed.
const PASS_LINES = [
  'fx-1: precheck: 2 of 2 hidden tests fail without the oracle files',
  'fx-1: the hidden tests import only what the snapshot holds and the entry files, which they load inside a test',
  'fx-1: precheck: 2 behaviours declared, each tested and none met on the snapshot'
]

describe('the precheck of a spec-backed task', () => {
  test('passes, and says so, when the snapshot holds the spec of every named capability', async () => {
    const f = await precheck({ files: specs(FOUR), specBacked: { capabilities: FOUR } })
    assert.equal(f.code, 0, f.text())
    assert.deepEqual(f.err, [])
    assert.ok(f.out.some(line => /^fx-1: precheck: .*4 capabilities/.test(line)), f.text())
    for (const line of PASS_LINES) assert.ok(f.out.includes(line), f.text())
  })

  test('fails and names each capability whose spec is missing, with the path it looked for', async () => {
    const files = { ...specs(['orders', 'stock-levels']), 'openspec/specs/price_list/notes.md': 'no spec here\n' }
    const f = await precheck({ files, specBacked: { capabilities: ['orders', 'price_list', 'stock-levels', 'v1.sign-in'] } })
    assert.equal(f.code, 1, f.text())
    assert.equal(f.err.length, 2, f.text())
    for (const [index, name] of ['price_list', 'v1.sign-in'].entries()) {
      assert.match(f.err[index], /^fx-1: precheck FAILED: /)
      assert.ok(f.err[index].includes(`"${name}"`), f.err[index])
      assert.ok(f.err[index].includes(`openspec/specs/${name}/spec.md`), f.err[index])
    }
    // The other checks still run and report.
    for (const line of PASS_LINES) assert.ok(f.out.includes(line), f.text())
  })

  test('(guard) a task without the key is prechecked as before, whatever specs its snapshot lacks', async () => {
    const f = await precheck({})
    assert.equal(f.code, 0, f.text())
    assert.deepEqual(f.out, PASS_LINES)
    assert.deepEqual(f.err, [])
  })

  /** The lines about capabilities on a snapshot folder made by hand, with no checkout on the machine. */
  async function onFolder({ livingSpecDirs, files, capabilities }) {
    const root = harness({ livingSpecDirs })
    writeTask(root, 'fx-1', { specBacked: { capabilities } })
    const { dir } = snapshotOf({ root, target: loadTargets(root).fixture, manifest: { base: 'b'.repeat(40) } })
    mkdirSync(dir, { recursive: true })
    for (const [path, text] of Object.entries(files)) write(join(dir, path), text)
    const f = commands(root, {})
    assert.equal(await f.run('precheck', 'fx-1'), 1, 'the hidden tests cannot be read without a checkout')
    return { found: f.out.filter(line => /capabilit/.test(line)), missing: f.err.filter(line => /capabilit/i.test(line)) }
  }

  test('reads the snapshot alone, so it answers without a target checkout', async () => {
    const files = specs(['orders'])
    const whole = await onFolder({ files, capabilities: ['orders'] })
    assert.deepEqual([whole.found.length, whole.missing.length], [1, 0])
    const lacking = await onFolder({ files, capabilities: ['orders', 'absent'] })
    assert.deepEqual([lacking.found.length, lacking.missing.length], [0, 1])
    assert.ok(lacking.missing[0].includes('openspec/specs/absent/spec.md'), lacking.missing[0])
  })

  test('a spec under any declared directory will do, and a missing one is named under the first', async () => {
    const { missing } = await onFolder({
      livingSpecDirs: ['openspec', 'docs/rules'],
      files: { ...specs(['orders']), ...specs(['price_list'], 'docs/rules') },
      capabilities: ['orders', 'price_list', 'absent']
    })
    assert.equal(missing.length, 1, missing.join('\n'))
    assert.ok(missing[0].includes('openspec/specs/absent/spec.md'), missing[0])
  })

  test('a folder named spec.md is not a spec', async () => {
    const { missing } = await onFolder({ files: { 'openspec/specs/orders/spec.md/x.md': 'x\n' }, capabilities: ['orders'] })
    assert.equal(missing.length, 1, missing.join('\n'))
  })

  // The precheck does not validate the catalog first, so a bad key must not pass it unread.
  test('a key the validator refuses fails the precheck too, and no path outside the snapshot is looked for', async () => {
    const { found, missing } = await onFolder({ files: specs(['orders']), capabilities: ['orders', '../orders'] })
    assert.deepEqual(found, [])
    assert.equal(missing.length, 1, missing.join('\n'))
    assert.match(missing[0], /^fx-1: precheck FAILED: specBacked\.capabilities entry "\.\.\/orders" /)
  })
})
