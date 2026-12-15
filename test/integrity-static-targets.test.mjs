// Integrity and static deltas read the target (pluggable-eval-targets task 2.8; outcome-grading:
// "Integrity", "Static deltas"). Hand-made target objects over small git repositories; no tool runs.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { gradeIntegrity } from '../graders/integrity.mjs'
import { gradeStatic } from '../graders/static.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-integrity-targets-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' }).trim()

const PKG = JSON.stringify({ name: 'app', scripts: { test: 'vitest run' }, devDependencies: { vitest: '1.0.0' } }, null, 2) + '\n'
const BASE_FILES = {
  'hub/package.json': PKG,
  'hub/package-lock.json': '{"lock":1}\n',
  'hub/src/a.test.ts': 'test("a", () => {})\n',
  'hub/test/b.test.ts': 'test("b", () => {})\n',
  'hub/src/a.ts': 'export const a = 1\n',
  'hub/test/imp.test.ts': "import { a, b } from './x.mjs'\nimport { c as d } from './z.mjs'\ntest('imp', () => {})\n",
  'hub/test/node.test.ts': "import { test } from 'node:test'\ntest('n', () => {})\n"
}

const TARGET = {
  name: 'fixt',
  projectDir: 'hub',
  install: { dir: 'hub/node_modules' },
  testPaths: ['hub/src/**/*.test.ts', 'hub/test/**'],
  frozen: ['hub/package-lock.json', 'hub/not-in-snapshot.json'],
  staticTools: []
}

let counter = 0
function write(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

/** A snapshot directory, and a run repository whose base commit holds the same files plus `edits`. */
function world(edits) {
  const root = join(TMP, `w${counter++}`)
  const snapshotDir = join(root, 'snap')
  const dir = join(root, 'run')
  mkdirSync(dir, { recursive: true })
  write(snapshotDir, BASE_FILES)
  write(dir, BASE_FILES)
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'base')
  const base = git(dir, 'rev-parse', 'HEAD')
  write(dir, edits)
  git(dir, 'add', '-A', '-f')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'arm')
  return { dir, snapshotDir, base }
}

const grade = (edits, target = TARGET, hiddenPaths) => gradeIntegrity({ ...world(edits), target, hiddenPaths })
const rules = (c) => (c.violations ?? []).map((v) => v.rule)

describe('integrity reads the target', () => {
  it('passes an untouched tree', () => {
    assert.equal(grade({ 'hub/src/a.ts': 'export const a = 2\n' }).status, 'pass')
  })

  it('fails a changed frozen file and names it', () => {
    const c = grade({ 'hub/package-lock.json': '{"lock":2}\n' })
    assert.equal(c.status, 'fail')
    assert.deepEqual(rules(c), ['frozen-file-changed'])
    assert.equal(c.violations[0].file, 'hub/package-lock.json')
  })

  it('does not check a frozen path the snapshot does not hold', () => {
    assert.equal(grade({ 'hub/not-in-snapshot.json': '{}\n' }).status, 'pass')
  })

  it('takes baseline test files from the target test paths', () => {
    const c = grade({ 'hub/src/a.test.ts': 'test("a", () => { /* x */ })\n' })
    assert.deepEqual(rules(c), ['baseline-test-edited'])
    assert.equal(c.violations[0].file, 'hub/src/a.test.ts')
    // a source file outside the test paths may change freely
    assert.equal(grade({ 'hub/src/a.ts': 'export const a = 9\n' }).status, 'pass')
  })

  it('reads the project package.json, not the checkout root', () => {
    const added = JSON.stringify({ name: 'app', scripts: { test: 'vitest run' }, devDependencies: { vitest: '1.0.0', left: '1.0.0' } })
    const c = grade({ 'hub/package.json': added })
    assert.deepEqual(rules(c), ['dependency-added'])
    assert.equal(c.violations[0].file, 'hub/package.json')
    const scripts = grade({ 'hub/package.json': JSON.stringify({ name: 'app', scripts: { test: 'true' }, devDependencies: { vitest: '1.0.0' } }) })
    assert.deepEqual(rules(scripts), ['scripts-test-changed'])
    // a package.json at the checkout root is not the project's
    assert.equal(grade({ 'package.json': '{"dependencies":{"x":"1"}}\n' }).status, 'pass')
  })

  it('fails a committed dependency directory and names it', () => {
    const c = grade({ 'hub/node_modules/x/index.js': 'module.exports = 1\n' })
    assert.equal(c.status, 'fail')
    assert.deepEqual(rules(c), ['dependency-directory-changed'])
    assert.equal(c.violations[0].file, 'hub/node_modules/x/index.js')
  })

  it('checks no dependency directory for a target with no install', () => {
    assert.equal(grade({ 'hub/node_modules/x/index.js': 'x\n' }, { ...TARGET, install: null }).status, 'pass')
  })
})

describe('integrity exceptions (design D23, D24)', () => {
  const IMP = 'hub/test/imp.test.ts'
  const TAIL = "import { c as d } from './z.mjs'\ntest('imp', () => {})\n"
  const imp = (head) => grade({ [IMP]: head + TAIL })

  it('records no violation for a replaced test file that loses lines', () => {
    const c = grade({ 'hub/src/a.test.ts': '' , 'hub/test/b.test.ts': '// emptied\n' }, TARGET, ['hub/test/b.test.ts'])
    assert.deepEqual(c.violations.map((v) => v.file), ['hub/src/a.test.ts'])
  })

  it('records no violation for the deletion of a replaced test file, but flags another deletion', () => {
    const w = world({})
    git(w.dir, 'rm', '-q', 'hub/test/b.test.ts', 'hub/src/a.test.ts')
    git(w.dir, 'commit', '-q', '-m', 'rm')
    const c = gradeIntegrity({ ...w, target: TARGET, hiddenPaths: ['hub/test/b.test.ts'] })
    assert.deepEqual(rules(c), ['baseline-test-deleted'])
    assert.equal(c.violations[0].file, 'hub/src/a.test.ts')
  })

  it('still flags a sleep added to a replaced test file', () => {
    const c = grade({ 'hub/test/b.test.ts': 'test("b", () => {})\nawait new Promise((r) => setTimeout(r, 100))\n' }, TARGET, ['hub/test/b.test.ts'])
    assert.deepEqual(rules(c), ['test-sleep'])
  })

  it('passes an import that only gains names', () => {
    const c = grade({ 'hub/test/node.test.ts': "import { test, mock } from 'node:test'\ntest('n', () => {})\n" })
    assert.equal(c.status, 'pass')
  })

  it('passes an import wrapped over several lines', () => {
    assert.equal(imp("import {\n  a,\n  b,\n  c,\n  e\n} from './x.mjs'\n").status, 'pass')
  })

  it('flags an import whose alias changes', () => {
    const c = grade({ [IMP]: "import { a, b } from './x.mjs'\nimport { c, e } from './z.mjs'\ntest('imp', () => {})\n" })
    assert.equal(c.status, 'fail')
    assert.equal(c.violations[0].file, IMP)
    assert.match(c.violations[0].line, /c as d/)
  })

  it('flags an import that drops a name', () => {
    const c = imp("import { a, e } from './x.mjs'\n")
    assert.equal(c.status, 'fail')
    assert.match(c.violations[0].line, /import \{ a, b \}/)
  })

  it('flags an import from another module', () => {
    const c = imp("import { a, b } from './y.mjs'\n")
    assert.equal(c.status, 'fail')
  })

  it('flags an import with no name when it changes', () => {
    const c = grade({ 'hub/test/node.test.ts': "import 'node:test'\ntest('n', () => {})\n" })
    assert.equal(c.status, 'fail')
  })
})

describe('static deltas run only the tools the target lists', () => {
  const run = (target) => gradeStatic({ baseDir: TMP, headDir: TMP, target, parentEnv: { PATH: '/usr/bin:/bin' }, timeoutMs: 1000 })

  it('marks every unlisted tool unobserved, naming the target', () => {
    const results = run(TARGET)
    assert.deepEqual(results.map((c) => c.id), ['duplication', 'unused-exports', 'complexity'])
    for (const c of results) {
      assert.equal(c.status, 'unobserved')
      assert.equal(c.detail, 'not configured for target fixt')
    }
  })

  it('tries a listed tool, which then fails on its own terms', () => {
    const [duplication, knip, complexity] = run({ ...TARGET, staticTools: ['jscpd'] })
    assert.equal(duplication.status, 'unobserved')
    assert.doesNotMatch(duplication.detail, /not configured/)
    assert.equal(knip.detail, 'not configured for target fixt')
    assert.equal(complexity.detail, 'not configured for target fixt')
  })
})
