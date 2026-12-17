// The task catalog is open: every directory under tasks/ is a task, validated against the target
// its task.json names. Spec: task-catalog (Task definition, Slice composition, Allowed paths),
// eval-targets (Targets resolve in one place). Every fixture is hand-written in a temporary
// directory; no target source is read.

import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import {
  ROUTE_TASKS,
  TASK_SLICES,
  TASK_SOURCE_COMMIT,
  listTaskIds,
  loadRules,
  validateCatalog,
  validateTaskDir
} from '../lib/catalog.mjs'
import { CODE_ROOT, loadTargets } from '../lib/targets.mjs'
import { TASK_IDS } from '../targets/kettle/rules.mjs'
import { STRIP_LIST } from '../targets/kettle/strip-list.mjs'

const temps = []
const temp = prefix => {
  const dir = mkdtempSync(join(tmpdir(), `chronometer-catalog-${prefix}-`))
  temps.push(dir)
  return dir
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

const write = (path, text) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`)
}
const hash = char => char.repeat(64)
const GRIDDLE_LINE = 'tests required, vitest, no sleeping, no ports, no new dependencies'

/** A valid griddle task manifest; `overrides` replace fields, `undefined` removes one. */
function griddleManifest(id, overrides = {}) {
  const manifest = {
    task: id,
    target: 'griddle',
    base: 'a'.repeat(40),
    commit: 'b'.repeat(40),
    hidden: ['hub/test/x.test.ts'],
    oracle: ['hub/src/services/x.ts'],
    sha256: { 'hub/test/x.test.ts': hash('1'), 'hub/src/services/x.ts': hash('2') },
    ...overrides
  }
  for (const key of Object.keys(manifest)) if (manifest[key] === undefined) delete manifest[key]
  return manifest
}

/** Write tasks/<id> under `root`. A field of `files` replaces the default file body. */
function writeTask(root, id, { manifest = griddleManifest(id), files = {} } = {}) {
  const dir = join(root, 'tasks', id)
  write(join(dir, 'brief.md'), files.brief ?? `Add the thing to the hub.\n\n${GRIDDLE_LINE}\n`)
  write(join(dir, 'contract.md'), files.contract ?? '## hub/src/services/x.ts\n\n- `run()`\n')
  write(join(dir, 'allowed.txt'), files.allowed ?? 'hub/src/**\nhub/test/**\nhub/src/**/*.test.ts\n')
  write(join(dir, 'task.json'), manifest)
  return dir
}

/** A harness root with no declarations of its own, so the shipped ones apply. */
const emptyRoot = prefix => temp(prefix)

describe('listTaskIds', () => {
  test('lists the directories under tasks/ in natural order and ignores files', () => {
    const root = emptyRoot('list')
    for (const id of ['T10', 'T2', 'T1', 'griddle-1']) mkdirSync(join(root, 'tasks', id), { recursive: true })
    writeFileSync(join(root, 'tasks', 'README.md'), 'not a task\n')
    assert.deepEqual(listTaskIds(root), ['griddle-1', 'T1', 'T2', 'T10'])
  })

  test('is empty when tasks/ does not exist', () => {
    assert.deepEqual(listTaskIds(emptyRoot('none')), [])
  })

  test('the shipped catalog is the detailed tasks, kettle\'s ten and griddle-1 to griddle-6, plus open tasks (task-catalog: The four open tasks)', () => {
    const shipped = listTaskIds(CODE_ROOT)
    const detailed = id => TASK_IDS.includes(id) || /^griddle-[1-6]$/.test(id)
    assert.deepEqual(shipped.filter(detailed).filter(id => !/^griddle-/.test(id)), TASK_IDS)
    assert.deepEqual(shipped.filter(id => /^griddle-[1-6]$/.test(id)), [1, 2, 3, 4, 5, 6].map(n => `griddle-${n}`))
    // any other folder of tasks/ is an open task, counted in the catalog's size
    for (const id of shipped.filter(id => !detailed(id))) {
      const manifest = JSON.parse(readFileSync(join(CODE_ROOT, 'tasks', id, 'task.json'), 'utf8'))
      assert.equal(manifest.style, 'open', `${id} is neither a detailed task nor an open one`)
    }
  })
})

describe('griddle task rules', () => {
  const CONTRACT = [
    '# Contract',
    '',
    '## hub/src/services/payments.ts',
    '',
    '- `confirmPayments(ids: string[])`',
    '- `POST /api/payments/confirm`',
    '1. `export const PAYMENT_LIMIT`',
    ''
  ].join('\n')
  const check = async contract => {
    const root = emptyRoot('rules')
    return validateTaskDir(writeTask(root, 'griddle-1', { files: { contract } }), { root })
  }

  test('a contract of names passes', async () => {
    assert.deepEqual(await check(CONTRACT), [])
  })

  test('a list item that states behaviour fails, naming the task and the line', async () => {
    const line = '- `confirmPayments(ids)` returns the ids it could not confirm, throws when the caller is not an officer, and never confirms a payment twice'
    const errors = await check(`${CONTRACT}${line}\n`)
    assert.equal(errors.length, 1)
    assert.match(errors[0], /^griddle-1: contract\.md line 8 /)
    assert.ok(errors[0].includes('confirmPayments(ids)'))
  })

  test('a list item with no code span fails', async () => {
    const errors = await check(`${CONTRACT}- the payments service\n`)
    assert.match(errors.join('\n'), /griddle-1: contract\.md line 8 .*no code span/)
  })

  test('a paragraph fails', async () => {
    const errors = await check(`${CONTRACT}The service lives in hub/src/services/x.ts and exports run().\n`)
    assert.match(errors.join('\n'), /griddle-1: contract\.md line 8 .*not blank, a heading or a list item/)
  })

  test('twelve words outside code spans pass and thirteen fail', async () => {
    const twelve = '- `x` one two three four five six seven eight nine ten eleven twelve'
    assert.deepEqual(await check(`${twelve}\n`), [])
    assert.equal((await check(`${twelve} thirteen\n`)).length, 1)
  })

  test('a kettle contract is not checked', async () => {
    const rules = await loadRules('griddle')
    assert.deepEqual(await rules.validateTask({ id: 'griddle-1', text: {} }), [])
    const root = emptyRoot('kettle-prose')
    const dir = writeTask(root, 'T9', { manifest: griddleManifest('T9', { target: 'kettle' }), files: { contract: 'The order of checks is first the token, then the body, then the limit.\n' } })
    const errors = await validateTaskDir(dir, { root })
    assert.ok(errors.every(e => !/contract\.md line/.test(e)), errors.join('\n'))
  })

  test('a task without a required glob fails, naming it', async () => {
    const root = emptyRoot('required')
    const errors = await validateTaskDir(writeTask(root, 'griddle-1', { files: { allowed: 'hub/src/**\nhub/test/**\n' } }), { root })
    assert.deepEqual(errors, ['griddle-1: allowed.txt is missing hub/src/**/*.test.ts'])
  })

  test('the declaration requires the two test globs and keeps its strip and install', async () => {
    const { loadTargets } = await import('../lib/targets.mjs')
    const griddle = loadTargets(CODE_ROOT).griddle
    assert.deepEqual(griddle.requiredAllowed, ['hub/test/**', 'hub/src/**/*.test.ts'])
    assert.deepEqual(griddle.strip, [])
    assert.deepEqual(griddle.install, {
      argv: ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
      inputs: ['hub/package.json', 'hub/package-lock.json'],
      dir: 'hub/node_modules',
      offlineEnv: { npm_config_offline: 'true' }
    })
  })
})

describe('a target\'s session note', () => {
  test('griddle has a note that names no arm, kettle has none', () => {
    const targets = loadTargets(CODE_ROOT)
    assert.match(targets.griddle.sessionNote, /^## Workflow in this session\n/)
    assert.ok(!Object.hasOwn(targets.kettle, 'sessionNote'))
    const arms = readdirSync(join(CODE_ROOT, 'arms')).filter(name => !name.startsWith('_'))
    for (const arm of arms) assert.ok(!targets.griddle.sessionNote.toLowerCase().includes(arm.toLowerCase()), `the note names ${arm}`)
  })

  test('a target of a fixture root gets its own note, and one without a file gets none', () => {
    const root = emptyRoot('note')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration())
    write(join(root, 'targets', 'alpha', 'CLAUDE.append.md'), 'alpha note\n')
    const targets = loadTargets(root)
    assert.equal(targets.alpha.sessionNote, 'alpha note\n')
    assert.ok(!Object.hasOwn(targets.kettle, 'sessionNote'))
    assert.match(targets.griddle.sessionNote, /^## Workflow in this session/)
  })
})

describe('the open catalog', () => {
  test('a griddle task with a starting commit validates, with no code change for its id', async () => {
    const root = emptyRoot('ok')
    const dir = writeTask(root, 'griddle-1')
    assert.deepEqual(await validateTaskDir(dir), [])
    assert.deepEqual(await validateTaskDir(dir, { root }), [])
  })

  test('a starting commit may carry strip globs', async () => {
    const root = emptyRoot('strip')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { strip: ['hub/docs/**'] }) })
    assert.deepEqual(await validateTaskDir(dir), [])
  })

  test('strip beside a snapshot id is rejected', async () => {
    const root = emptyRoot('strip-snap')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration({ snapshots: { pinned: {} } }))
    const dir = writeTask(root, 'alpha-1', {
      manifest: alphaManifest('alpha-1', { base: undefined, snapshot: 'pinned', strip: ['docs/**'] }),
      files: alphaFiles()
    })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('strip is allowed only beside "base"')), errors.join('\n'))
  })

  test('both a snapshot id and a starting commit are rejected, naming that exactly one is required', async () => {
    const root = emptyRoot('both')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { snapshot: 'baseline' }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('exactly one of "snapshot" and "base"')), errors.join('\n'))
  })

  test('neither a snapshot id nor a starting commit is rejected', async () => {
    const root = emptyRoot('neither')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { base: undefined }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('exactly one of "snapshot" and "base"')), errors.join('\n'))
  })

  test('a starting commit that is not 40 hex digits is rejected', async () => {
    const root = emptyRoot('short-base')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { base: 'abc1234' }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('base must be a full 40-digit commit id')), errors.join('\n'))
  })

  test('a snapshot id the target does not define is rejected, naming what it defines', async () => {
    const root = emptyRoot('undefined-snapshot')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { base: undefined, snapshot: 'baseline' }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('snapshot "baseline" is not defined by target griddle')), errors.join('\n'))
  })

  test('an undeclared target is rejected with the declared list', async () => {
    const root = emptyRoot('undeclared')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { target: 'nowhere' }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('"nowhere", which is not declared') && e.includes('griddle') && e.includes('kettle')), errors.join('\n'))
  })

  test('a task naming no target is rejected, never defaulted to kettle', async () => {
    const root = emptyRoot('no-target')
    const dir = writeTask(root, 'griddle-1', { manifest: griddleManifest('griddle-1', { target: undefined }) })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('names no target')), errors.join('\n'))
  })

  for (const id of ['deps', 'snapshots']) {
    test(`the id ${id} is reserved for the target's cache`, async () => {
      const root = emptyRoot(`reserved-${id}`)
      const dir = writeTask(root, id, { manifest: griddleManifest(id) })
      const errors = await validateTaskDir(dir)
      assert.ok(errors.some(e => e.includes(`the name ${id} is reserved for the target's cache`)), errors.join('\n'))
    })
  }

  test('an id with a character outside letters, digits, _ and - is rejected', async () => {
    const root = emptyRoot('bad-id')
    const dir = writeTask(root, 'griddle one', { manifest: griddleManifest('griddle one') })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('is not a task id')), errors.join('\n'))
  })

  test('a hidden test outside the target test paths is rejected, naming the path', async () => {
    const root = emptyRoot('hidden-outside')
    const manifest = griddleManifest('griddle-1', {
      hidden: ['test/x.test.ts'],
      sha256: { 'test/x.test.ts': hash('1'), 'hub/src/services/x.ts': hash('2') }
    })
    const dir = writeTask(root, 'griddle-1', { manifest, files: { allowed: 'hub/src/**\ntest/**\n' } })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('hidden test test/x.test.ts is outside the test paths of target griddle')), errors.join('\n'))
  })

  test('a brief naming a source path the contract does not list is a leak', async () => {
    const root = emptyRoot('leak')
    const dir = writeTask(root, 'griddle-1', {
      files: {
        brief: `Change hub/src/services/x.ts so it rounds.\n\n${GRIDDLE_LINE}\n`,
        contract: 'The service exports run().\n'
      }
    })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('brief.md names hub/src/services/x.ts, which contract.md does not list')), errors.join('\n'))
  })

  test('a brief naming a source path the contract lists is not a leak', async () => {
    const root = emptyRoot('no-leak')
    const dir = writeTask(root, 'griddle-1', {
      files: { brief: `Change hub/src/services/x.ts so it rounds.\n\n${GRIDDLE_LINE}\n` }
    })
    assert.deepEqual(await validateTaskDir(dir), [])
  })

  test('a path outside the target source paths is not a source path, and trailing punctuation is not part of one', async () => {
    const root = emptyRoot('not-source')
    const dir = writeTask(root, 'griddle-1', {
      files: { brief: `See docs/notes.md and then hub/src/services/x.ts.\n\n${GRIDDLE_LINE}\n` }
    })
    assert.deepEqual(await validateTaskDir(dir), [])
  })

  test('a brief that does not end with the target brief line is rejected, naming the line', async () => {
    const root = emptyRoot('brief-line')
    const dir = writeTask(root, 'griddle-1', {
      files: { brief: 'Add the thing.\n\ntests required, node:test, no sleeping, no ports\n' }
    })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes(`brief.md must end with "${GRIDDLE_LINE}"`)), errors.join('\n'))
  })

  test('allowed.txt must cover every hidden and oracle path', async () => {
    const root = emptyRoot('allowed-cover')
    const dir = writeTask(root, 'griddle-1', { files: { allowed: 'hub/test/**\n' } })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('allowed.txt does not cover hub/src/services/x.ts')), errors.join('\n'))
  })

  test('a hash missing for a listed path and a hash with no path are both rejected', async () => {
    const root = emptyRoot('hashes')
    const manifest = griddleManifest('griddle-1', { sha256: { 'hub/test/x.test.ts': hash('1'), 'hub/other.ts': hash('3') } })
    const errors = await validateTaskDir(writeTask(root, 'griddle-1', { manifest }))
    assert.ok(errors.some(e => e.includes('hub/src/services/x.ts has no SHA-256')), errors.join('\n'))
    assert.ok(errors.some(e => e.includes('sha256 holds hub/other.ts')), errors.join('\n'))
  })
})

// A second, hand-written target for the rules that a declaration states and the shipped two do not.
const alphaDeclaration = (overrides = {}) => ({
  name: 'alpha',
  repo: { env: 'ALPHA_REPO', default: '~/IdeaProjects/alpha' },
  projectDir: '.',
  node: '22.0.0',
  runner: 'node-test',
  install: null,
  testFiles: ['test/**/*.test.mjs'],
  testPaths: ['test/**'],
  sourcePaths: ['lib/**'],
  frozen: [],
  strip: [],
  requiredAllowed: ['CHANGELOG.md'],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'c'.repeat(40),
  ...overrides
})
const alphaManifest = (id, overrides = {}) => ({
  task: id,
  target: 'alpha',
  base: 'd'.repeat(40),
  commit: 'e'.repeat(40),
  hidden: ['test/a.test.mjs'],
  oracle: ['lib/a.mjs'],
  sha256: { 'test/a.test.mjs': hash('1'), 'lib/a.mjs': hash('2') },
  ...overrides
})
const alphaFiles = (files = {}) => ({
  brief: 'Make a.\n\ntests required\n',
  contract: 'lib/a.mjs exports a().\n',
  allowed: 'lib/**\ntest/**\nCHANGELOG.md\n',
  ...files
})

describe('a target declaration states the rules', () => {
  test('a required glob missing from allowed.txt is rejected, naming the glob', async () => {
    const root = emptyRoot('required-glob')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration())
    const ok = writeTask(root, 'alpha-1', { manifest: alphaManifest('alpha-1'), files: alphaFiles() })
    assert.deepEqual(await validateTaskDir(ok), [])
    const dir = writeTask(root, 'alpha-2', {
      manifest: alphaManifest('alpha-2'),
      files: alphaFiles({ allowed: 'lib/**\ntest/**\n' })
    })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('allowed.txt is missing CHANGELOG.md')), errors.join('\n'))
  })

  test('a declared snapshot id is accepted', async () => {
    const root = emptyRoot('declared-snapshot')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration({ snapshots: { pinned: {} } }))
    const dir = writeTask(root, 'alpha-1', {
      manifest: alphaManifest('alpha-1', { base: undefined, snapshot: 'pinned' }),
      files: alphaFiles()
    })
    assert.deepEqual(await validateTaskDir(dir), [])
  })

  test('the source-path pattern comes from the declaration, not from kettle', async () => {
    const root = emptyRoot('alpha-leak')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration())
    const dir = writeTask(root, 'alpha-1', {
      manifest: alphaManifest('alpha-1'),
      files: alphaFiles({ brief: 'Change lib/b.mjs too.\n\ntests required\n' })
    })
    const errors = await validateTaskDir(dir)
    assert.ok(errors.some(e => e.includes('brief.md names lib/b.mjs')), errors.join('\n'))
  })
})

describe('validateCatalog', () => {
  const notArms = errors => errors.filter(e => !e.startsWith('arms/'))

  test('the shipped catalog validates, T1 to T10 as before', async () => {
    assert.deepEqual(await validateCatalog(CODE_ROOT), [])
  })

  test('the slice checks ignore a task of another target', async () => {
    const root = emptyRoot('mixed')
    cpSync(join(CODE_ROOT, 'tasks'), join(root, 'tasks'), { recursive: true })
    writeTask(root, 'griddle-1')
    // An oracle path that no kettle slice holds and a path that T1 also lists: neither concerns kettle.
    writeTask(root, 'griddle-2', {
      manifest: griddleManifest('griddle-2', {
        oracle: ['src/sold-out/check.mjs'],
        sha256: { 'hub/test/x.test.ts': hash('1'), 'src/sold-out/check.mjs': hash('2') }
      }),
      files: { allowed: 'hub/**\nsrc/**\nhub/test/**\nhub/src/**/*.test.ts\n', contract: '- `src/sold-out/check.mjs`: `check()`\n' }
    })
    assert.deepEqual(notArms(await validateCatalog(root)), [])
  })

  test('kettle tasks stay held to the slice table beside another target', async () => {
    const root = emptyRoot('mixed-kettle')
    cpSync(join(CODE_ROOT, 'tasks'), join(root, 'tasks'), { recursive: true })
    writeTask(root, 'griddle-1')
    const path = join(root, 'tasks', 'T1', 'task.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    manifest.snapshot = 'wiring'
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
    const errors = notArms(await validateCatalog(root))
    assert.ok(errors.some(e => e.includes('T1: snapshot must be "baseline"')), errors.join('\n'))
  })

  test('a missing kettle task is reported once kettle has any task', async () => {
    const root = emptyRoot('missing-kettle')
    cpSync(join(CODE_ROOT, 'tasks'), join(root, 'tasks'), { recursive: true })
    rmSync(join(root, 'tasks', 'T5'), { recursive: true })
    const errors = notArms(await validateCatalog(root))
    assert.ok(errors.some(e => e.includes('T5: a kettle task is missing')), errors.join('\n'))
  })

  test('a root holding only another target has no kettle problems', async () => {
    const root = emptyRoot('only-griddle')
    writeTask(root, 'griddle-1')
    assert.deepEqual(notArms(await validateCatalog(root)), [])
  })

  test('a declaration with snapshots and no builder is rejected, and kettle is not', async () => {
    const root = emptyRoot('no-builder')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration({ snapshots: { pinned: {} } }))
    const errors = notArms(await validateCatalog(root))
    assert.ok(
      errors.some(e => e.includes('target alpha: declares the snapshots pinned') && e.includes('exports no buildSnapshot')),
      errors.join('\n')
    )
    assert.ok(!errors.some(e => e.includes('kettle')), errors.join('\n'))
    const rules = await loadRules('kettle')
    assert.equal(typeof rules.buildSnapshot, 'function')
  })

  test('a declaration with no snapshots needs no builder', async () => {
    const root = emptyRoot('no-snapshots')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration())
    writeTask(root, 'alpha-1', { manifest: alphaManifest('alpha-1'), files: alphaFiles() })
    assert.deepEqual(notArms(await validateCatalog(root)), [])
  })

  test('an invalid declaration is reported by the catalog', async () => {
    const root = emptyRoot('bad-declaration')
    write(join(root, 'targets', 'alpha', 'target.json'), alphaDeclaration({ runner: 'jest' }))
    const errors = notArms(await validateCatalog(root))
    assert.ok(errors.some(e => e.includes('target alpha: runner')), errors.join('\n'))
  })

  test('a reserved directory name is reported by the catalog', async () => {
    const root = emptyRoot('reserved-catalog')
    writeTask(root, 'deps')
    const errors = notArms(await validateCatalog(root))
    assert.ok(errors.some(e => e.includes('deps: the name deps is reserved')), errors.join('\n'))
  })
})

describe('kettle rules module', () => {
  test('exports the validators and the builder, and the catalog re-exports its constants', async () => {
    const rules = await loadRules('kettle')
    assert.equal(typeof rules.validateTask, 'function')
    assert.equal(typeof rules.validateTasks, 'function')
    assert.equal(typeof rules.buildSnapshot, 'function')
    assert.equal(rules.TASK_SLICES, TASK_SLICES)
    assert.deepEqual(rules.ROUTE_TASKS, ROUTE_TASKS)
    assert.equal(rules.TASK_SOURCE_COMMIT, TASK_SOURCE_COMMIT)
    assert.equal(TASK_SOURCE_COMMIT, '4a65c70')
    assert.deepEqual(TASK_IDS, ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10'])
  })

  test('griddle has a rules module that checks name-only contracts', async () => {
    const rules = await loadRules('griddle')
    assert.equal(typeof rules.validateTask, 'function')
  })

  test('buildSnapshot refuses an id kettle does not define', async () => {
    const rules = await loadRules('kettle')
    await assert.rejects(rules.buildSnapshot({ id: 'nightly', repo: '/nowhere', outDir: '/nowhere/out' }), /baseline and wiring, not "nightly"/)
  })

  test('validateTask names a kettle task outside T1 to T10', () => {
    const rules = { id: 'T11', manifest: {}, text: {} }
    return loadRules('kettle').then(m => assert.deepEqual(m.validateTask(rules), ['T11: not one of T1, T2, T3, T4, T5, T6, T7, T8, T9, T10']))
  })

  test('the strip list is the declaration, frozen, with the nine entries', () => {
    const declared = JSON.parse(readFileSync(join(CODE_ROOT, 'targets', 'kettle', 'target.json'), 'utf8')).strip
    assert.deepEqual([...STRIP_LIST], declared)
    assert.equal(STRIP_LIST.length, 9)
    assert.ok(Object.isFrozen(STRIP_LIST))
  })
})
