// The target registry (lib/targets.mjs), the two shipped declarations and the target-aware
// protected roots. Spec: eval-targets. Every fixture here is hand-written and lives in a temporary
// directory; no target source is read.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { protectedRoots } from '../lib/scratch.mjs'
import {
  CODE_ROOT,
  cacheDir,
  loadTargets,
  readTargetDeclarations,
  repoPath,
  runnerOf,
  snapshotId,
  snapshotOf,
  targetOf,
  testFilesIn,
  testPathsIn,
  validateTarget,
  validateTargetSet
} from '../lib/targets.mjs'
import { BASELINE_COMMIT } from '../targets/kettle/snapshot.mjs'

const temps = []
const temp = prefix => {
  const dir = mkdtempSync(join(tmpdir(), `chronometer-targets-${prefix}-`))
  temps.push(dir)
  return dir
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

const readShipped = name => JSON.parse(readFileSync(join(CODE_ROOT, 'targets', name, 'target.json'), 'utf8'))
const write = (path, text) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** A complete declaration to break one field of at a time. */
const declaration = (overrides = {}) => ({
  name: 'alpha',
  repo: { env: 'ALPHA_REPO', default: '~/IdeaProjects/alpha' },
  projectDir: '.',
  node: '22.0.0',
  runner: 'node-test',
  install: null,
  testFiles: ['test/**/*.test.mjs'],
  testPaths: ['test/**'],
  sourcePaths: ['src/**'],
  frozen: [],
  strip: [],
  requiredAllowed: [],
  staticTools: [],
  briefLine: 'tests required',
  checkCommit: 'a'.repeat(40),
  ...overrides
})

describe('shipped declarations', () => {
  test('kettle and griddle both validate', () => {
    assert.deepEqual(validateTarget(readShipped('kettle'), { dir: 'kettle' }), [])
    assert.deepEqual(validateTarget(readShipped('griddle'), { dir: 'griddle' }), [])
  })

  test('a root with no targets/ gets kettle and griddle', () => {
    const root = temp('plain')
    mkdirSync(join(root, 'tasks'))
    assert.deepEqual(Object.keys(loadTargets(root)), ['griddle', 'kettle'])
    assert.deepEqual(Object.keys(loadTargets()), ['griddle', 'kettle'])
  })

  test('a root with targets/fixture/target.json gets three, and may replace a shipped one', () => {
    const root = temp('fixture')
    write(join(root, 'targets', 'fixture', 'target.json'), JSON.stringify(declaration({ name: 'fixture', repo: { env: 'FIXTURE_REPO', default: '/nowhere' } })))
    assert.deepEqual(Object.keys(loadTargets(root)), ['fixture', 'griddle', 'kettle'])

    write(join(root, 'targets', 'griddle', 'target.json'), JSON.stringify(declaration({ name: 'griddle', repo: { env: 'GRIDDLE_REPO', default: '/elsewhere' } })))
    const targets = loadTargets(root)
    assert.equal(targets.griddle.repo.default, '/elsewhere', 'the root declaration replaces the shipped one')
    assert.equal(targets.kettle.repo.env, 'KETTLE_REPO')
  })

  test("kettle's declaration matches what the old modules held", () => {
    const kettle = readShipped('kettle')
    assert.equal(kettle.install, null)
    assert.deepEqual(kettle.frozen, ['test/legacy-csv.test.mjs'])
    assert.deepEqual(kettle.staticTools, ['eslint', 'jscpd', 'knip'])
    assert.equal(kettle.briefLine, 'tests required, node:test, no sleeping, no ports')
    assert.equal(kettle.snapshots.baseline.ref, 'demo-baseline')
    assert.ok(Object.hasOwn(kettle.snapshots, 'wiring'))
  })

  test("kettle's strip list is the nine entries of strip-list.mjs, in order", async () => {
    const { STRIP_LIST } = await import('../targets/kettle/strip-list.mjs')
    assert.deepEqual(readShipped('kettle').strip, [...STRIP_LIST])
    assert.equal(STRIP_LIST.length, 9)
  })

  test("kettle's check commit begins with its baseline commit", () => {
    assert.ok(readShipped('kettle').checkCommit.startsWith(BASELINE_COMMIT))
    assert.equal(readShipped('kettle').snapshots.baseline.commit, BASELINE_COMMIT)
  })

  test("griddle's declaration is the one the spec describes", () => {
    const griddle = readShipped('griddle')
    assert.equal(griddle.repo.env, 'GRIDDLE_REPO')
    assert.equal(griddle.repo.default, '~/IdeaProjects/griddle')
    assert.equal(griddle.projectDir, 'hub')
    assert.equal(griddle.node, '26.0.0')
    assert.equal(griddle.runner, 'vitest')
    assert.deepEqual(griddle.install.argv, ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'])
    assert.deepEqual(griddle.frozen, ['hub/package-lock.json', 'hub/vitest.config.ts'])
    assert.deepEqual(griddle.staticTools, ['eslint', 'jscpd'])
    assert.equal(griddle.checkCommit, '6b26065a381bab5cd992b66032c348a8c4177341')
    assert.equal(griddle.workers, 1, 'griddle\'s PGlite tests time out under parallel load on a 12-core, 16 GB runner, even at 2 workers')
  })
})

describe('validateTarget', () => {
  const only = (overrides, dir = 'alpha') => validateTarget(declaration(overrides), { dir })

  test('a complete declaration is clean', () => {
    assert.deepEqual(only({}), [])
  })

  test('a missing field is named with the target', () => {
    for (const field of ['briefLine', 'runner', 'repo', 'checkCommit', 'frozen', 'install']) {
      const broken = declaration()
      delete broken[field]
      const problems = validateTarget(broken, { dir: 'alpha' })
      assert.ok(problems.some(p => p.includes('target alpha') && p.includes(`${field} is missing`)), `${field}: ${problems}`)
    }
  })

  test('an unknown runner names the field and the two accepted values', () => {
    const [problem] = only({ runner: 'jest' })
    assert.match(problem, /target alpha/)
    assert.match(problem, /runner/)
    assert.match(problem, /node-test, vitest/)
  })

  test('workers is optional, and when given must be a positive whole number', () => {
    assert.deepEqual(only({ workers: 2 }), [])
    for (const workers of [0, -2, 1.5, '2', null]) {
      const problems = only({ workers })
      assert.ok(problems.some(p => p.includes('target alpha') && p.includes('workers') && p.includes('positive whole number')), `${workers}: ${problems}`)
    }
  })

  test('a name that differs from its directory names both', () => {
    const [problem] = validateTarget(declaration({ name: 'beta' }), { dir: 'alpha' })
    assert.match(problem, /target beta/)
    assert.match(problem, /name/)
    assert.match(problem, /"beta"/)
    assert.match(problem, /targets\/alpha/)
  })

  test('an absolute entry, or one that leaves the checkout, is rejected with list and entry', () => {
    for (const [field, entry] of [['frozen', '../outside.txt'], ['frozen', '/etc/passwd'], ['testFiles', '../x/**'], ['sourcePaths', 'src/../../y'], ['strip', '/abs/**']]) {
      const problems = only({ [field]: [entry] })
      assert.ok(problems.some(p => p.includes('target alpha') && p.includes(field) && p.includes(entry)), `${field} ${entry}: ${problems}`)
    }
    assert.ok(only({ projectDir: '../up' }).some(p => p.includes('projectDir')))
    assert.ok(only({ install: { argv: ['npm', 'ci'], inputs: ['../lock.json'], dir: 'node_modules' } }).some(p => p.includes('install.inputs')))
    assert.ok(only({ install: { argv: ['npm', 'ci'], inputs: ['package.json'], dir: '/abs/node_modules' } }).some(p => p.includes('install.dir')))
  })

  test('a wildcard in frozen says a frozen entry is an exact path', () => {
    const [problem] = only({ frozen: ['hub/*.config.ts'] })
    assert.match(problem, /target alpha/)
    assert.match(problem, /frozen/)
    assert.match(problem, /exact path/)
    assert.deepEqual(only({ frozen: ['hub/vitest.config.ts'] }), [])
  })

  test('an install input that a strip glob matches names the file and the glob', () => {
    const problems = only({
      install: { argv: ['npm', 'ci'], inputs: ['hub/package.json', 'hub/package-lock.json'], dir: 'hub/node_modules' },
      strip: ['hub/package-lock.json']
    })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /target alpha/)
    assert.match(problems[0], /hub\/package-lock\.json/)
    assert.match(problems[0], /strip glob "hub\/package-lock\.json"/)
    const viaWildcard = only({
      install: { argv: ['npm', 'ci'], inputs: ['hub/package.json'], dir: 'hub/node_modules' },
      strip: ['hub/**']
    })
    assert.match(viaWildcard[0], /strip glob "hub\/\*\*"/)
  })

  test('an install may be null, and an empty list is allowed', () => {
    assert.deepEqual(only({ install: null, frozen: [], strip: [], requiredAllowed: [], staticTools: [] }), [])
  })

  test('a static tool outside the supported three is rejected', () => {
    assert.ok(only({ staticTools: ['tsc'] }).some(p => p.includes('staticTools') && p.includes('tsc')))
  })

  test('two targets cannot share a checkout variable', () => {
    const problems = validateTargetSet({
      alpha: declaration(),
      beta: declaration({ name: 'beta' })
    })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /alpha/)
    assert.match(problems[0], /beta/)
    assert.match(problems[0], /ALPHA_REPO/)
  })

  test('loading refuses a shared variable and an unparseable declaration, naming both', () => {
    const root = temp('clash')
    write(join(root, 'targets', 'fixture', 'target.json'), JSON.stringify(declaration({ name: 'fixture', repo: { env: 'KETTLE_REPO', default: '/x' } })))
    write(join(root, 'targets', 'broken', 'target.json'), '{ not json')
    const { problems } = readTargetDeclarations(root)
    assert.ok(problems.some(p => p.includes('KETTLE_REPO') && p.includes('fixture') && p.includes('kettle')), problems.join('\n'))
    assert.ok(problems.some(p => p.includes('broken') && p.includes('does not parse')))
    assert.throws(() => loadTargets(root), /invalid target declarations/)
  })
})

describe('resolving a target', () => {
  const targets = () => loadTargets()

  test('the environment variable wins over the declared default', () => {
    const { kettle, griddle } = targets()
    assert.equal(repoPath(kettle, { KETTLE_REPO: '/tmp/elsewhere' }, '/home/x'), '/tmp/elsewhere')
    assert.equal(repoPath(kettle, {}, '/home/x'), '/home/x/IdeaProjects/kettle')
    assert.equal(repoPath(kettle, { KETTLE_REPO: '' }, '/home/x'), '/home/x/IdeaProjects/kettle', 'an empty variable is unset')
    assert.equal(repoPath(griddle, { KETTLE_REPO: '/tmp/elsewhere' }, '/home/x'), '/home/x/IdeaProjects/griddle', "another target's variable does not apply")
    assert.equal(repoPath(griddle, { GRIDDLE_REPO: '/srv/griddle' }, '/home/x'), '/srv/griddle')
    assert.equal(repoPath(kettle, {}), join(homedir(), 'IdeaProjects', 'kettle'), 'the home directory defaults to the real one')
  })

  test('an undeclared target is refused with the list of declared ones', () => {
    assert.throws(() => targetOf({ task: 'T1', target: 'nonesuch' }, targets()), error => {
      assert.match(error.message, /nonesuch/)
      assert.match(error.message, /griddle, kettle/)
      return true
    })
    assert.throws(() => targetOf({ task: 'T1' }, targets()), /names no target/)
    assert.equal(targetOf({ task: 'T1', target: 'kettle' }, targets()).name, 'kettle')
    assert.throws(() => targetOf({ target: 'constructor' }, targets()), /not declared/)
  })

  test('cacheDir and runnerOf', () => {
    const { kettle, griddle } = targets()
    assert.equal(cacheDir('/r', kettle), '/r/.cache/kettle')
    assert.equal(runnerOf(kettle), 'node-test')
    assert.equal(runnerOf(griddle), 'vitest')
    assert.throws(() => runnerOf({ name: 'x', runner: 'jest' }), /not one of/)
  })
})

describe('snapshots', () => {
  const commit = '0123456789abcdef0123456789abcdef01234567'

  test('the id is 12 hex of the commit, a dash and 8 hex of the strip-union hash', () => {
    assert.match(snapshotId({ commit, strip: ['a/**'] }), /^0123456789ab-[0-9a-f]{8}$/)
  })

  test('the order and repeats of the strip globs do not matter', () => {
    assert.equal(snapshotId({ commit, strip: ['b', 'a'] }), snapshotId({ commit, strip: ['a', 'b', 'a'] }))
  })

  test('two strip lists give two ids, and a glob added to the target list changes the id', () => {
    const { kettle } = loadTargets()
    const taskOne = { task: 'X1', target: 'kettle', base: commit, strip: ['openspec/changes/one/**'] }
    const taskTwo = { task: 'X2', target: 'kettle', base: commit, strip: ['openspec/changes/two/**'] }
    const one = snapshotOf({ root: '/r', target: kettle, manifest: taskOne })
    const two = snapshotOf({ root: '/r', target: kettle, manifest: taskTwo })
    assert.notEqual(one.id, two.id)
    assert.equal(one.dir, `/r/.cache/kettle/snapshots/${one.id}`)

    const widened = { ...kettle, strip: [...kettle.strip, 'docs/extra/**'] }
    const after = snapshotOf({ root: '/r', target: widened, manifest: taskOne })
    assert.notEqual(after.id, one.id, 'a new target glob must not be served from an older snapshot')
    assert.equal(after.id.slice(0, 12), one.id.slice(0, 12))
  })

  test('a named snapshot keeps its id and its path', () => {
    const { kettle } = loadTargets()
    assert.deepEqual(snapshotOf({ root: '/r', target: kettle, manifest: { task: 'T1', target: 'kettle', snapshot: 'baseline' } }), {
      id: 'baseline',
      dir: '/r/.cache/kettle/snapshots/baseline'
    })
  })

  test('a task names exactly one of snapshot and base, and the id is usable', () => {
    const { kettle } = loadTargets()
    assert.throws(() => snapshotOf({ root: '/r', target: kettle, manifest: { task: 'T1' } }), /exactly one/)
    assert.throws(() => snapshotOf({ root: '/r', target: kettle, manifest: { task: 'T1', snapshot: 'baseline', base: commit } }), /exactly one/)
    assert.throws(() => snapshotOf({ root: '/r', target: kettle, manifest: { task: 'T1', snapshot: '../escape' } }), /no usable snapshot/)
    assert.throws(() => snapshotOf({ root: '/r', target: kettle, manifest: { task: 'T1', base: 'abc' } }), /40 digit/)
  })
})

describe('test file lists', () => {
  test('testFilesIn keeps runnable test files, testPathsIn keeps everything under the test paths', () => {
    const dir = temp('lists')
    const files = {
      'src/a.mjs': '',
      'test/a.test.mjs': '',
      'test/deep/b.spec.js': '',
      'test/helper.mjs': '',
      'test/fixtures/data.json': '',
      'test/c.test.ts': '',
      'node_modules/x/y.test.mjs': ''
    }
    for (const [path, text] of Object.entries(files)) write(join(dir, path), text)
    const { kettle } = loadTargets()
    assert.deepEqual(testFilesIn({ target: kettle, snapshotDir: dir }), ['test/a.test.mjs', 'test/deep/b.spec.js'])
    assert.deepEqual(testPathsIn({ target: kettle, snapshotDir: dir }), [
      'test/a.test.mjs',
      'test/c.test.ts',
      'test/deep/b.spec.js',
      'test/fixtures/data.json',
      'test/helper.mjs'
    ])
  })

  test('a project directory scopes the lists, and a missing directory has none', () => {
    const dir = temp('hub')
    for (const path of ['hub/src/x.test.ts', 'hub/test/y.test.ts', 'hub/test/util.ts', 'other/z.test.ts']) write(join(dir, path), '')
    const { griddle } = loadTargets()
    assert.deepEqual(testFilesIn({ target: griddle, snapshotDir: dir }), ['hub/src/x.test.ts', 'hub/test/y.test.ts'])
    assert.deepEqual(testPathsIn({ target: griddle, snapshotDir: dir }), ['hub/src/x.test.ts', 'hub/test/util.ts', 'hub/test/y.test.ts'])
    assert.deepEqual(testFilesIn({ target: griddle, snapshotDir: join(dir, 'missing') }), [])
  })
})

describe('protectedRoots', () => {
  // an existing home, so realish resolves every checkout path the same way on every machine
  const home = realpathSync(temp('home'))
  const under = (...parts) => join(home, ...parts)

  test('a fixture root lists both shipped checkouts, then the repository, .cache and runs', () => {
    const root = realpathSync(temp('roots'))
    const roots = protectedRoots({ repoRoot: root, env: {}, home })
    assert.deepEqual(roots, [under('IdeaProjects', 'griddle'), under('IdeaProjects', 'kettle'), root, join(root, '.cache'), join(root, 'runs')])
  })

  test("each target's own variable moves its checkout", () => {
    const root = temp('roots-env')
    const griddle = realpathSync(temp('griddle'))
    const kettle = realpathSync(temp('kettle'))
    const roots = protectedRoots({ repoRoot: root, env: { GRIDDLE_REPO: griddle, KETTLE_REPO: kettle }, home })
    assert.ok(roots.includes(griddle))
    assert.ok(roots.includes(kettle))
  })

  test("a root's own target adds its checkout", () => {
    const root = temp('roots-fixture')
    const checkout = realpathSync(temp('checkout'))
    write(join(root, 'targets', 'fixture', 'target.json'), JSON.stringify(declaration({ name: 'fixture', repo: { env: 'FIXTURE_REPO', default: checkout } })))
    const roots = protectedRoots({ repoRoot: root, env: {}, home })
    assert.ok(roots.includes(checkout))
    assert.equal(roots.length, 6)
  })
})

test('every kettle task names the kettle target', () => {
  for (let n = 1; n <= 10; n++) {
    const manifest = JSON.parse(readFileSync(fileURLToPath(new URL(`../tasks/T${n}/task.json`, import.meta.url)), 'utf8'))
    assert.equal(manifest.target, 'kettle', `T${n}`)
  }
})
