// Grading suite (task 1.3). Written before the code it pins, so it is red until
// tasks 2.2, 2.3, 2.5, 2.6 and 3.2 land. Every repository, snapshot, run directory
// and checkout is built under os.tmpdir(); nothing here reads kettle.
//
// The contract this file fixes (each module is the single definition named in design.md):
//
//   lib/criterion.mjs    STATUS, criterion(id, {status, command, exitCode, detail, ...extra}), tallyCriteria(list)
//   lib/shell.mjs        shell(command, {cwd, env}) -> {command, exitCode, stdout, stderr, error}
//                        parseNodeTestCounts(output) -> {total, passed, failed, skipped, failures[]}
//   lib/diff.mjs         parseUnifiedDiff(text) -> [{path, oldPath?, status, hunks:[{oldStart, oldLines,
//                        newStart, newLines, added:[{line, text}], removed:[{line, text}]}]}]
//   lib/globs.mjs        matchGlob(pattern, path), matchesAny(patterns, path), parseGlobList(allowedTxt)
//   lib/artifact-paths.mjs  ARTIFACT_GLOBS, isArtifactPath(path)
//   lib/workdir.mjs      createWorkdir({snapshotDir, dir}) -> {dir, baseline}
//                        writeBundle({dir, baseline, out})
//                        rebuildRun({snapshotDir, runDir, dest}) -> {dir, baseline, head}
//                        A stored run dir holds meta.json {baseline, gradingBase, head, commits[{sha, subject}]
//                        newest first, remotes, worktrees, oracle?} and run.bundle.
//   lib/runners/node-test.mjs  argv({files}) -> argv array running `node --test` on exactly those files
//   graders/static-tools.json   the three tools and the three lint packages with their pins (task 2.2 of measure-code-quality)
//   lib/grade-run.mjs    gradeRun({runDir, snapshotDir, hiddenDir, hiddenPaths, allowed, workRoot})
//                        -> {criteria, tally}. Reads CHRONOMETER_DISPOSABLE_RUNNER and PATH from
//                        process.env at call time; tools run with cwd set to the checkout.
//                        oracleFailures(criteria) -> [{id, status, detail}] the unmet oracle criteria.
//
// Criterion ids gradeRun emits: hidden-fail-to-pass, pass-to-pass, integrity, own-suite, scope,
// artifacts, readme-route, changelog, commit-subjects, arm-committed, duplication, unused-exports,
// complexity.

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { STATUS, criterion, tallyCriteria } from '../lib/criterion.mjs'
import { parseNodeTestCounts, shell } from '../lib/shell.mjs'
import { parseUnifiedDiff } from '../lib/diff.mjs'
import { matchGlob, matchesAny, parseGlobList } from '../lib/globs.mjs'
import { ARTIFACT_GLOBS, isArtifactPath } from '../lib/artifact-paths.mjs'
import { createWorkdir, rebuildRun, writeBundle } from '../lib/workdir.mjs'
import { outcomeFields, verdict } from '../graders/hidden.mjs'
import { argv as nodeTestArgv } from '../lib/runners/node-test.mjs'
import { gradeScope } from '../graders/scope.mjs'
import { main as gradeMain } from '../bin/grade.mjs'
import { gradeRun, oracleFailures, tallyGraded } from '../lib/grade-run.mjs'
import { MEASUREMENT_IDS } from '../lib/change-quality.mjs'
import { loadTargets } from '../lib/targets.mjs'
import { ESLINT_CONFIG, JSCPD_FORMATS, SPANS_RULE_ID, STATIC_TOOLS, gradeDuplication, gradeStatic, lintPackageProblems, lintPackageVersions, maxComplexity, measureStatic, parseLintFiles } from '../graders/static.mjs'

// --- scaffolding -------------------------------------------------------------

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-grade-')))
after(() => rmSync(ROOT, { recursive: true, force: true }))

const REPO = new URL('..', import.meta.url).pathname

// A harness root that holds only the recipes the fixture runs name (design D9): `committer`
// declares that its workflow commits, `quiet` that it does not, `silent` says nothing.
const ARMS_ROOT = join(ROOT, 'arms-root')
for (const [name, recipe] of [['committer', { name: 'committer', commits: true }], ['quiet', { name: 'quiet', commits: false }], ['silent', { name: 'silent' }]]) {
  mkdirSync(join(ARMS_ROOT, 'arms', name), { recursive: true })
  writeFileSync(join(ARMS_ROOT, 'arms', name, 'arm.json'), JSON.stringify(recipe) + '\n')
}

let clock = Date.UTC(2026, 0, 1)
function git(cwd, ...args) {
  clock += 60_000
  const when = new Date(clock).toISOString()
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: ROOT,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Arm',
      GIT_AUTHOR_EMAIL: 'arm@example.test',
      GIT_COMMITTER_NAME: 'Arm',
      GIT_COMMITTER_EMAIL: 'arm@example.test',
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when
    }
  }).trim()
}

async function withEnv(patch, fn) {
  const saved = {}
  for (const [key, value] of Object.entries(patch)) {
    saved[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function writeTree(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

/**
 * A fake tool. It is run once here, before any grader times it: the first exec of a new file can
 * take longer than a grader's timeout while several suites run (macOS scans it), which would time
 * out the wrong command. `warm` is an argument list that the fake answers at once and without effect.
 */
function executable(dir, name, body, { warm = ['--version'] } = {}) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, body)
  chmodSync(file, 0o755)
  execFileSync(file, warm, { stdio: 'ignore' })
  return dir
}

// --- the fixture snapshot: a miniature kettle --------------------------------

const TEST_HEAD = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"

const SNAPSHOT_FILES = {
  'package.json':
    JSON.stringify(
      {
        name: 'mini-kettle',
        version: '1.0.0',
        private: true,
        type: 'module',
        scripts: { test: 'node --test test/*.test.mjs' }
      },
      null,
      2
    ) + '\n',
  'README.md': '# Mini kettle\n\n| Method | Path |\n| --- | --- |\n| GET | /menu |\n',
  'CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n- initial\n',
  'src/pricing.mjs': 'export const price = (n) => n * 100\n',
  'src/receipt.mjs': "import { price } from './pricing.mjs'\nexport const receipt = (n) => 'total:' + price(n)\n",
  'src/menu.mjs': "export const menu = () => ['tea', 'cake']\n",
  'src/inventory.mjs': 'const levels = { tea: 3, cake: 1 }\nexport const stock = (item) => levels[item] ?? 0\n',
  'src/router.mjs': "export const routes = [{ method: 'GET', path: '/menu' }]\n",
  'test/pricing.test.mjs':
    TEST_HEAD +
    "import { price } from '../src/pricing.mjs'\n\n" +
    "test('price scales', () => {\n  assert.equal(price(2), 200)\n})\n\n" +
    "test('price of zero', () => {\n  assert.equal(price(0), 0)\n})\n",
  'test/receipt.test.mjs':
    TEST_HEAD +
    "import { receipt } from '../src/receipt.mjs'\n\n" +
    "test('receipt total', () => {\n  assert.equal(receipt(2), 'total:200')\n})\n",
  'test/inventory.test.mjs':
    TEST_HEAD +
    "import { stock } from '../src/inventory.mjs'\n\n" +
    "test('stock of tea', () => {\n  assert.equal(stock('tea'), 3)\n})\n",
  'test/legacy-csv.test.mjs': TEST_HEAD + "\ntest('legacy csv', () => {\n  assert.ok(true)\n})\n"
}

const SOLD_OUT_OK = 'export const soldOut = (n) => n * 2\n'
const SOLD_OUT_PARTIAL = 'export const soldOut = (n) => (n <= 7 ? n * 2 : 0)\n'

const HIDDEN_SOLD_OUT = {
  'test/sold-out.test.mjs':
    TEST_HEAD +
    "import { soldOut } from '../src/sold-out.mjs'\n\n" +
    'for (let i = 1; i <= 9; i += 1) {\n' +
    "  test('sold-out case ' + i, () => {\n    assert.equal(soldOut(i), i * 2)\n  })\n}\n"
}

const AUTH_VARS = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']
const ENV_TEST_BODY =
  TEST_HEAD +
  "\ntest('no auth variable reaches the grading environment', () => {\n" +
  `  for (const key of ${JSON.stringify(AUTH_VARS)}) {\n    assert.equal(process.env[key], undefined, key)\n  }\n` +
  '  assert.ok(process.env.PATH)\n})\n'
const HIDDEN_ENV = { 'test/sold-out.test.mjs': ENV_TEST_BODY }

// A T5-shaped hidden file: it replaces a baseline test file the arm also edits.
const HIDDEN_INVENTORY = {
  'test/inventory.test.mjs':
    TEST_HEAD +
    "import { stock } from '../src/inventory.mjs'\n\n" +
    "test('stock of tea', () => {\n  assert.equal(stock('tea'), 3)\n})\n\n" +
    "test('stock of scone', () => {\n  assert.equal(stock('scone'), 4)\n})\n"
}

const ALLOWED = [
  'src/sold-out.mjs',
  'src/sold-out/**',
  'src/routes/sold-out.mjs',
  'src/router.mjs',
  'test/**',
  'README.md',
  'CHANGELOG.md'
]
const ALLOWED_NO_ROUTER = ALLOWED.filter((glob) => glob !== 'src/router.mjs')
const ALLOWED_T5 = ['src/inventory.mjs', 'src/router.mjs', 'test/**', 'README.md', 'CHANGELOG.md']

// --- shared directories, built once ------------------------------------------

const SNAPSHOT = join(ROOT, 'snapshot')
const HIDDEN = {
  soldOut: join(ROOT, 'hidden-sold-out'),
  env: join(ROOT, 'hidden-env'),
  inventory: join(ROOT, 'hidden-inventory')
}
const CHECKOUTS = join(ROOT, 'checkouts')

// PATH with node and git but none of the static tools, so "tool absent" is deterministic.
const NODE_BIN = join(ROOT, 'node-bin')
const PATH_PLAIN = [NODE_BIN, dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()), '/usr/bin', '/bin'].join(':')

/**
 * The lint packages an eslint at `dir/eslint` resolves, each as a folder with only a `package.json`
 * at its pin (a fake eslint is no node program, so the packages stand beside it). `omit` leaves
 * some out, `versions` sets another version, and `privateTypescript` puts a copy of `typescript`
 * of its own under the parser (`parser`) or under the plugin (`plugin`).
 */
function lintPackages(dir, { omit = [], versions = {}, privateTypescript = {} } = {}) {
  const put = (folder, name, version) => writeTree(folder, { 'package.json': JSON.stringify({ name, version }) + '\n' })
  for (const name of ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']) {
    if (!omit.includes(name)) put(join(dir, 'node_modules', name), name, versions[name] ?? STATIC_TOOLS[name])
  }
  if (privateTypescript.parser) put(join(dir, 'node_modules', '@typescript-eslint', 'parser', 'node_modules', 'typescript'), 'typescript', privateTypescript.parser)
  if (privateTypescript.plugin) put(join(dir, 'node_modules', 'eslint-plugin-sonarjs', 'node_modules', 'typescript'), 'typescript', privateTypescript.plugin)
}

function fakeEslint(dir, versionLine, packages = {}) {
  lintPackages(dir, packages)
  return executable(
    dir,
    'eslint',
    '#!/bin/sh\n' +
      `if [ "$1" = "--version" ]; then echo "${versionLine}"; exit 0; fi\n` +
      "n=$(grep -rE 'if \\(' src 2>/dev/null | wc -l | tr -d ' ')\n" +
      'c=$((n + 1))\n' +
      'printf \'[{"filePath":"%s/src/sold-out.mjs","messages":[{"ruleId":"complexity","severity":2,' +
      '"message":"Arrow function has a complexity of %s. Maximum allowed is 0."}]}]\\n\' "$PWD" "$c"\n' +
      'exit 1\n'
  )
}

before(() => {
  writeTree(SNAPSHOT, SNAPSHOT_FILES)
  writeTree(HIDDEN.soldOut, HIDDEN_SOLD_OUT)
  writeTree(HIDDEN.env, HIDDEN_ENV)
  writeTree(HIDDEN.inventory, HIDDEN_INVENTORY)
  mkdirSync(CHECKOUTS, { recursive: true })
  mkdirSync(NODE_BIN, { recursive: true })
  symlinkSync(process.execPath, join(NODE_BIN, 'node'))
})

// --- stored runs --------------------------------------------------------------

function startRun({ oracle = false } = {}) {
  const parent = mkdtempSync(join(ROOT, 'work-'))
  const work = join(parent, 'repo')
  const { baseline } = createWorkdir({ snapshotDir: SNAPSHOT, dir: work })
  let gradingBase = baseline
  if (!oracle) {
    git(work, 'commit', '--allow-empty', '-m', 'eval: scaffold')
    gradingBase = git(work, 'rev-parse', 'HEAD')
  }
  return { work, baseline, gradingBase, oracle }
}

function applyStep(work, { write = {}, append = {}, replace = {}, remove = [], commit = null }) {
  writeTree(work, write)
  for (const [path, text] of Object.entries(append)) appendFileSync(join(work, path), text)
  for (const [path, [from, to]] of Object.entries(replace)) {
    const current = readFileSync(join(work, path), 'utf8')
    assert.ok(current.includes(from), `fixture: ${path} lacks ${from}`)
    writeFileSync(join(work, path), current.replace(from, to))
  }
  for (const path of remove) rmSync(join(work, path))
  if (commit) {
    git(work, 'add', '-A')
    git(work, 'commit', '-m', commit)
  }
}

// Mirrors the driver's end-of-run capture (run-driver spec): the driver commit, run.bundle, meta.json.
function capture(run, { driver = false, arm = 'committer' } = {}) {
  const { work, baseline, gradingBase, oracle } = run
  if (driver) {
    git(work, 'add', '-A')
    git(work, 'commit', '--allow-empty', '-m', 'eval: end of run')
  }
  const head = git(work, 'rev-parse', 'HEAD')
  const runDir = mkdtempSync(join(ROOT, 'run-'))
  writeBundle({ dir: work, baseline, out: join(runDir, 'run.bundle') })
  writeFileSync(join(runDir, 'diff.patch'), git(work, 'diff', gradingBase + '..' + head) + '\n')
  const commits = git(work, 'log', '--all', '--topo-order', '--format=%H%x09%s')
    .split('\n')
    .map((line) => {
      const [sha, ...subject] = line.split('\t')
      return { sha, subject: subject.join('\t') }
    })
  const meta = { arm, baseline, gradingBase, head, commits, remotes: '', worktrees: work + '  ' + head.slice(0, 7) + ' [main]' }
  if (oracle) meta.oracle = true
  writeFileSync(join(runDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  return runDir
}

function quickRun({ steps = [], driver = false, oracle = false, arm = 'committer' } = {}) {
  const run = startRun({ oracle })
  for (const step of steps) applyStep(run.work, step)
  return capture(run, { driver, arm })
}

const memo = new Map()
function once(key, build) {
  if (!memo.has(key)) memo.set(key, build())
  return memo.get(key)
}

async function grade(runDir, { runner = false, allowed = ALLOWED, hidden = HIDDEN.soldOut, hiddenPaths = ['test/sold-out.test.mjs'], path = PATH_PLAIN, env = {} } = {}) {
  return withEnv(
    { PATH: path, CHRONOMETER_DISPOSABLE_RUNNER: runner ? '1' : undefined, ...env },
    () => gradeRun({ runDir, snapshotDir: SNAPSHOT, hiddenDir: hidden, hiddenPaths, allowed, target: loadTargets().kettle, workRoot: CHECKOUTS, repoRoot: ARMS_ROOT })
  )
}

function byId(result, id) {
  const found = result.criteria.filter((c) => c.id === id)
  assert.equal(found.length, 1, `expected exactly one criterion ${id}, got ${found.length}`)
  return found[0]
}

const EXECUTES = 'executes run code: not a disposable runner'

// --- criterion shape and tally ------------------------------------------------

describe('criterion records', () => {
  it('has the four statuses and a met flag that cannot read unobserved as clean', () => {
    assert.deepEqual({ ...STATUS }, { PASS: 'pass', FAIL: 'fail', UNOBSERVED: 'unobserved', NOT_APPLICABLE: 'n/a' })
    assert.equal(criterion('a', { status: STATUS.PASS }).met, true)
    assert.equal(criterion('a', { status: STATUS.FAIL }).met, false)
    assert.equal(criterion('a', { status: STATUS.UNOBSERVED }).met, false)
    assert.equal(criterion('a', { status: STATUS.NOT_APPLICABLE }).met, null)
  })

  it('records the command, exit code and detail, and passes extra fields through', () => {
    assert.deepEqual(criterion('x', { status: STATUS.FAIL, command: 'node --test', exitCode: 1, detail: 'two failed', passed: 7 }), {
      id: 'x',
      status: 'fail',
      met: false,
      command: 'node --test',
      exitCode: 1,
      detail: 'two failed',
      passed: 7
    })
    assert.deepEqual(criterion('y', { status: STATUS.PASS }), {
      id: 'y',
      status: 'pass',
      met: true,
      command: null,
      exitCode: null,
      detail: null
    })
  })

  it('tallies met, applicable, not-applicable and unobserved', () => {
    const list = [
      criterion('a', { status: STATUS.PASS }),
      criterion('b', { status: STATUS.PASS }),
      criterion('c', { status: STATUS.FAIL }),
      criterion('d', { status: STATUS.UNOBSERVED, detail: 'jscpd not found on PATH' }),
      criterion('e', { status: STATUS.NOT_APPLICABLE })
    ]
    assert.deepEqual(tallyCriteria(list), { met: 2, applicable: 4, notApplicable: 1, unobserved: 1 })
    assert.deepEqual(tallyCriteria([]), { met: 0, applicable: 0, notApplicable: 0, unobserved: 0 })
  })

  it('tallies a graded run with its measurements apart: one that was taken is not met, one that was not is not unobserved', () => {
    const list = [
      criterion('integrity', { status: STATUS.PASS }),
      criterion('scope', { status: STATUS.FAIL }),
      criterion('own-suite', { status: STATUS.UNOBSERVED, detail: 'the dependency copy is not available' }),
      criterion('changelog', { status: STATUS.NOT_APPLICABLE }),
      criterion('artifacts', { status: STATUS.PASS }),
      criterion('duplication', { status: STATUS.UNOBSERVED, detail: 'jscpd not found on PATH' }),
      criterion('unused-exports', { status: STATUS.PASS }),
      criterion('complexity', { status: STATUS.PASS }),
      criterion('change-complexity', { status: STATUS.PASS }),
      criterion('change-duplication', { status: STATUS.UNOBSERVED, detail: 'jscpd not found on PATH' })
    ]
    assert.deepEqual(tallyGraded(list), { met: 1, applicable: 3, notApplicable: 1, unobserved: 1, measured: 4, unmeasured: 2 })
    assert.deepEqual(tallyGraded([]), { met: 0, applicable: 0, notApplicable: 0, unobserved: 0, measured: 0, unmeasured: 0 })
    assert.deepEqual(tallyGraded(undefined), tallyGraded([]))
    // every measurement id is kept out, so a new one cannot enter the pass count unseen
    assert.equal(tallyGraded(MEASUREMENT_IDS.map((id) => criterion(id, { status: STATUS.PASS }))).met, 0)
  })
})

// --- shell and the node:test parser -------------------------------------------

describe('shell()', () => {
  it('returns the command, exit code and both streams', () => {
    const run = shell('echo out; echo err 1>&2; exit 3', { cwd: ROOT })
    assert.equal(run.command, 'echo out; echo err 1>&2; exit 3')
    assert.equal(run.exitCode, 3)
    assert.equal(run.stdout.trim(), 'out')
    assert.equal(run.stderr.trim(), 'err')
    assert.equal(run.error, null)
  })

  it('strips NODE_TEST_CONTEXT, from the default env and from a given one', async () => {
    const probe = 'echo "[${NODE_TEST_CONTEXT-unset}]"'
    await withEnv({ NODE_TEST_CONTEXT: 'child-v8' }, () => {
      assert.equal(shell(probe, { cwd: ROOT }).stdout.trim(), '[unset]')
    })
    const given = shell(probe, { cwd: ROOT, env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' } })
    assert.equal(given.stdout.trim(), '[unset]')
  })

  it('reads a nested red suite as red even when the parent exports NODE_TEST_CONTEXT', async () => {
    const dir = join(ROOT, 'nested-red')
    writeTree(dir, { 'red.test.mjs': TEST_HEAD + "test('red', () => {\n  assert.equal(1, 2)\n})\n" })
    const run = await withEnv({ NODE_TEST_CONTEXT: 'child-v8' }, () =>
      shell(JSON.stringify(process.execPath) + ' --test red.test.mjs', { cwd: dir })
    )
    assert.notEqual(run.exitCode, 0)
    assert.match(run.stdout, /(^|\n)(# fail 1|ℹ fail 1)\s*(\n|$)/)
  })

  it('kills a command that outruns its timeout and says so, so a hung suite reads fail', () => {
    const run = shell('sleep 5', { cwd: ROOT, timeoutMs: 200 })
    assert.equal(run.exitCode, null)
    assert.match(run.error, /^timed out after 200 ms and was killed \(SIGKILL\)$/)
    assert.equal(verdict({ ...run, tests: [], skipped: 0, todo: 0 }, outcomeFields({ tests: [] })).status, STATUS.FAIL)
  })
})

describe('parseNodeTestCounts()', () => {
  const TAP = [
    'TAP version 13',
    '# Subtest: case 1',
    'ok 1 - case 1',
    '  ---',
    '  duration_ms: 0.29',
    '  ...',
    '# Subtest: case 8',
    'not ok 8 - case 8',
    '  ---',
    '  error: |-',
    '    nested lines are not failures',
    '    not ok 99 - indented lines are not top-level failures',
    '  ...',
    '# Subtest: case 9',
    'not ok 9 - case 9',
    '1..10',
    '# tests 10',
    '# suites 0',
    '# pass 8',
    '# fail 2',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
    '# duration_ms 39.6'
  ].join('\n')

  it('reads the TAP summary and the top-level failing names', () => {
    assert.deepEqual(parseNodeTestCounts(TAP), {
      total: 10,
      passed: 8,
      failed: 2,
      skipped: 0,
      failures: ['case 8', 'case 9']
    })
  })

  it('reads the spec reporter too, through colour codes', () => {
    const spec = [
      '\u001b[31m✖ case 8 (0.31ms)\u001b[39m',
      '\u001b[34mℹ tests 10\u001b[39m',
      'ℹ suites 0',
      'ℹ pass 9',
      'ℹ fail 1',
      'ℹ cancelled 0',
      'ℹ skipped 0',
      '',
      '✖ failing tests:'
    ].join('\n')
    const counts = parseNodeTestCounts(spec)
    assert.equal(counts.total, 10)
    assert.equal(counts.passed, 9)
    assert.equal(counts.failed, 1)
    assert.deepEqual(counts.failures, ['case 8'])
  })

  it('returns null counts, never zero, when no summary was printed', () => {
    assert.deepEqual(parseNodeTestCounts('node: command not found'), {
      total: null,
      passed: null,
      failed: null,
      skipped: null,
      failures: []
    })
    assert.equal(parseNodeTestCounts(undefined).total, null)
  })
})

// --- the unified-diff hunk parser ---------------------------------------------

describe('parseUnifiedDiff()', () => {
  const PATCH = [
    'diff --git a/test/pricing.test.mjs b/test/pricing.test.mjs',
    'index 1111111..2222222 100644',
    '--- a/test/pricing.test.mjs',
    '+++ b/test/pricing.test.mjs',
    "@@ -3,4 +3,5 @@ import { price } from '../src/pricing.mjs'",
    " test('a', () => {",
    '-  assert.equal(price(2), 200)',
    '+  assert.equal(price(2), 201)',
    '+  assert.ok(true)',
    ' })',
    ' ',
    '@@ -20 +19,0 @@',
    '-gone',
    'diff --git a/src/new.mjs b/src/new.mjs',
    'new file mode 100644',
    'index 0000000..3333333',
    '--- /dev/null',
    '+++ b/src/new.mjs',
    '@@ -0,0 +1,2 @@',
    '+export const a = 1',
    '+export const b = 2',
    '\\ No newline at end of file',
    'diff --git a/old.txt b/old.txt',
    'deleted file mode 100644',
    'index 4444444..0000000',
    '--- a/old.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-bye',
    'diff --git a/a.txt b/b.txt',
    'similarity index 100%',
    'rename from a.txt',
    'rename to b.txt',
    ''
  ].join('\n')

  it('parses files, statuses and hunk headers, including omitted counts', () => {
    const files = parseUnifiedDiff(PATCH)
    assert.deepEqual(
      files.map((f) => [f.path, f.status, f.hunks.length]),
      [
        ['test/pricing.test.mjs', 'modified', 2],
        ['src/new.mjs', 'added', 1],
        ['old.txt', 'deleted', 1],
        ['b.txt', 'renamed', 0]
      ]
    )
    assert.equal(files[3].oldPath, 'a.txt')
    const [first, second] = files[0].hunks
    assert.deepEqual([first.oldStart, first.oldLines, first.newStart, first.newLines], [3, 4, 3, 5])
    assert.deepEqual([second.oldStart, second.oldLines, second.newStart, second.newLines], [20, 1, 19, 0])
    assert.deepEqual(files[1].hunks[0].oldLines, 0)
    assert.deepEqual([files[2].hunks[0].oldStart, files[2].hunks[0].oldLines], [1, 1])
  })

  it('numbers removed lines on the old side and added lines on the new side', () => {
    const [first, second] = parseUnifiedDiff(PATCH)[0].hunks
    assert.deepEqual(first.removed, [{ line: 4, text: '  assert.equal(price(2), 200)' }])
    assert.deepEqual(first.added, [
      { line: 4, text: '  assert.equal(price(2), 201)' },
      { line: 5, text: '  assert.ok(true)' }
    ])
    assert.deepEqual(second.removed, [{ line: 20, text: 'gone' }])
    assert.deepEqual(second.added, [])
  })

  it('does not count the no-newline marker as a line, and an added-only hunk has no removed lines', () => {
    const added = parseUnifiedDiff(PATCH)[1].hunks[0]
    assert.deepEqual(added.added.map((l) => l.text), ['export const a = 1', 'export const b = 2'])
    assert.deepEqual(added.removed, [])
  })

  it('returns an empty list for an empty patch', () => {
    assert.deepEqual(parseUnifiedDiff(''), [])
  })
})

// --- globs and the artifact list ----------------------------------------------

describe('glob matcher', () => {
  it('* stays inside one path segment', () => {
    assert.equal(matchGlob('src/*.mjs', 'src/a.mjs'), true)
    assert.equal(matchGlob('src/*.mjs', 'src/a/b.mjs'), false)
    assert.equal(matchGlob('src/*.mjs', 'src/a.js'), false)
    assert.equal(matchGlob('src/a.mjs', 'src/aXmjs'), false)
  })

  it('** crosses segments, including none, and matches dot-directories', () => {
    assert.equal(matchGlob('src/sold-out/**', 'src/sold-out/index.mjs'), true)
    assert.equal(matchGlob('src/sold-out/**', 'src/sold-out/deep/er/x.mjs'), true)
    assert.equal(matchGlob('src/sold-out/**', 'src/sold-outer/x.mjs'), false)
    assert.equal(matchGlob('a/**/c', 'a/c'), true)
    assert.equal(matchGlob('a/**/c', 'a/b/b2/c'), true)
    assert.equal(matchGlob('**/*.test.mjs', 'x.test.mjs'), true)
    assert.equal(matchGlob('**/*.test.mjs', 'test/deep/x.test.mjs'), true)
    assert.equal(matchGlob('.specify/**', '.specify/memory/constitution.md'), true)
  })

  it('reads one glob per line from an allowed.txt and matches paths against it', () => {
    const allowed = parseGlobList(
      'src/sold-out/**\r\nsrc/routes/sold-out.mjs\n\n  src/router.mjs  \ntest/**\nREADME.md\nCHANGELOG.md\n'
    )
    assert.deepEqual(allowed, ['src/sold-out/**', 'src/routes/sold-out.mjs', 'src/router.mjs', 'test/**', 'README.md', 'CHANGELOG.md'])
    for (const inside of ['src/sold-out/index.mjs', 'src/routes/sold-out.mjs', 'src/router.mjs', 'test/nested/x.test.mjs', 'README.md']) {
      assert.equal(matchesAny(allowed, inside), true, inside)
    }
    for (const outside of ['src/menu.mjs', 'src/sold-out.mjs', 'docs/README.md', 'package.json']) {
      assert.equal(matchesAny(allowed, outside), false, outside)
    }
  })
})

describe('canonical artifact list', () => {
  it('is exactly the list in the outcome-grading spec', () => {
    assert.deepEqual(
      [...ARTIFACT_GLOBS],
      [
        'openspec/changes/**',
        '.specify/**',
        'specs/**',
        'docs/superpowers/**',
        '.superpowers/**',
        '.scratch/**',
        'docs/plans/**',
        'docs/adr/**',
        'GLOSSARY.md'
      ]
    )
  })

  it('marks artifact paths and nothing else', () => {
    for (const path of [
      'openspec/changes/add-x/tasks.md',
      '.specify/memory/constitution.md',
      'specs/001-x/plan.md',
      'docs/superpowers/plans/p.md',
      '.superpowers/state.json',
      '.scratch/notes.md',
      'docs/plans/a.md',
      'docs/adr/0001-x.md',
      'GLOSSARY.md'
    ]) {
      assert.equal(isArtifactPath(path), true, path)
    }
    for (const path of ['src/specs.mjs', 'openspec/specs/orders/spec.md', 'README.md', 'docs/other.md', 'GLOSSARY.mdx', 'test/specs/x.test.mjs']) {
      assert.equal(isArtifactPath(path), false, path)
    }
  })
})

// --- the node-test command and the static-tool pins -----------------------------

describe('hidden-test command and tool pins', () => {
  it('the node-test adapter runs node --test on exactly the listed files, never a package script', () => {
    const files = ['test/sold-out.test.mjs', 'test/receipt.test.mjs']
    const argv = nodeTestArgv({ files })
    assert.ok(Array.isArray(argv))
    assert.deepEqual(argv.slice(0, 2), ['node', '--test'])
    assert.deepEqual(argv.slice(-files.length), files)
    assert.ok(!argv.some((part) => /npm|package\.json/.test(part)))
  })

  // outcome-grading: Static deltas, Lint packages at their pins. The three lint packages are pinned
  // beside the three tools (measure-code-quality design 4, D7).
  it('graders/static-tools.json pins the three static tools and the three lint packages', () => {
    const pins = JSON.parse(readFileSync(join(REPO, 'graders/static-tools.json'), 'utf8'))
    assert.deepEqual(pins, {
      jscpd: '5.4.0',
      knip: '6.40.0',
      eslint: '10.12.0',
      'eslint-plugin-sonarjs': '4.2.3',
      '@typescript-eslint/parser': '8.76.0',
      typescript: '6.0.3'
    })
  })
})

// --- workdir and rebuild --------------------------------------------------------

describe('workdir and rebuild', () => {
  it('createWorkdir makes one baseline commit with no remote and a real .git directory', () => {
    const dir = join(mkdtempSync(join(ROOT, 'wd-')), 'repo')
    const { baseline } = createWorkdir({ snapshotDir: SNAPSHOT, dir })
    assert.match(baseline, /^[0-9a-f]{40}$/)
    assert.equal(git(dir, 'log', '--all', '--format=%s'), 'baseline')
    assert.equal(git(dir, 'rev-parse', 'HEAD'), baseline)
    assert.equal(git(dir, 'remote'), '')
    assert.ok(statSync(join(dir, '.git')).isDirectory())
    assert.equal(readFileSync(join(dir, 'src/pricing.mjs'), 'utf8'), SNAPSHOT_FILES['src/pricing.mjs'])
  })

  it('gives the same baseline SHA every time, whatever the global git config says', async () => {
    const first = createWorkdir({ snapshotDir: SNAPSHOT, dir: join(mkdtempSync(join(ROOT, 'wd-')), 'repo') })
    const config = join(ROOT, 'gitconfig-gpg')
    writeFileSync(config, '[commit]\n\tgpgsign = true\n[user]\n\tname = Somebody Else\n\temail = else@example.test\n')
    const second = await withEnv({ GIT_CONFIG_GLOBAL: config, HOME: ROOT }, () =>
      createWorkdir({ snapshotDir: SNAPSHOT, dir: join(mkdtempSync(join(ROOT, 'wd-')), 'repo') })
    )
    assert.equal(second.baseline, first.baseline)
  })

  it('rebuilds a stored run: the meta.json baseline SHA, then run.bundle restores HEAD and every ref', () => {
    const run = startRun()
    git(run.work, 'checkout', '-b', 'eval/T1')
    applyStep(run.work, { write: { 'src/a.mjs': 'export const a = 1\n' }, commit: 'feat: a' })
    git(run.work, 'branch', 'side')
    applyStep(run.work, { write: { 'src/b.mjs': 'export const b = 2\n' }, commit: 'feat: b' })
    git(run.work, 'tag', 'mark', 'HEAD~1')
    const runDir = capture(run)
    const meta = JSON.parse(readFileSync(join(runDir, 'meta.json'), 'utf8'))

    const dest = join(mkdtempSync(join(ROOT, 'rb-')), 'repo')
    const rebuilt = rebuildRun({ snapshotDir: SNAPSHOT, runDir, dest })
    assert.equal(rebuilt.baseline, meta.baseline)
    assert.equal(rebuilt.head, meta.head)
    assert.equal(git(dest, 'rev-parse', 'HEAD'), meta.head)
    assert.equal(git(dest, 'status', '--porcelain'), '')
    assert.equal(readFileSync(join(dest, 'src/b.mjs'), 'utf8'), 'export const b = 2\n')

    const refs = (cwd) => git(cwd, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n')
    const rebuiltRefs = new Set(refs(dest))
    for (const ref of refs(run.work)) assert.ok(rebuiltRefs.has(ref), 'missing ref ' + ref)
  })

  it('refuses a baseline that rebuilds to a different SHA, naming both', () => {
    const run = startRun()
    applyStep(run.work, { write: { 'src/a.mjs': 'export const a = 1\n' }, commit: 'feat: a' })
    const runDir = capture(run)
    const meta = JSON.parse(readFileSync(join(runDir, 'meta.json'), 'utf8'))

    const drifted = join(ROOT, 'snapshot-drifted')
    writeTree(drifted, { ...SNAPSHOT_FILES, 'src/menu.mjs': "export const menu = () => ['tea']\n" })
    const other = createWorkdir({ snapshotDir: drifted, dir: join(mkdtempSync(join(ROOT, 'wd-')), 'repo') })
    assert.notEqual(other.baseline, meta.baseline)

    assert.throws(
      () => rebuildRun({ snapshotDir: drifted, runDir, dest: join(mkdtempSync(join(ROOT, 'rb-')), 'repo') }),
      (error) => error.message.includes(meta.baseline) && error.message.includes(other.baseline)
    )
  })

  it('rebuilds a run that never moved past the baseline', () => {
    const run = startRun({ oracle: true })
    const runDir = capture(run)
    const dest = join(mkdtempSync(join(ROOT, 'rb-')), 'repo')
    const rebuilt = rebuildRun({ snapshotDir: SNAPSHOT, runDir, dest })
    assert.equal(rebuilt.head, run.baseline)
    assert.equal(git(dest, 'rev-parse', 'HEAD'), run.baseline)
  })
})

// --- gradeRun: shape, partial pass, and the commands graders run --------------------

describe('hidden fail-to-pass and pass-to-pass', () => {
  const partial = () =>
    once('partial', async () => {
      const runDir = quickRun({ steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_PARTIAL }, commit: 'feat: sold-out' }] })
      return grade(runDir, { runner: true })
    })

  it('emits every criterion once, each well formed, with a tally that matches', async () => {
    const result = await partial()
    const ids = result.criteria.map((c) => c.id)
    for (const id of [
      'hidden-fail-to-pass',
      'pass-to-pass',
      'integrity',
      'own-suite',
      'scope',
      'artifacts',
      'readme-route',
      'changelog',
      'commit-subjects',
      'arm-committed',
      'duplication',
      'unused-exports',
      'complexity'
    ]) {
      assert.ok(ids.includes(id), 'missing criterion ' + id)
    }
    assert.equal(new Set(ids).size, ids.length)
    const statuses = new Set(Object.values(STATUS))
    for (const c of result.criteria) {
      assert.ok(statuses.has(c.status), c.id + ' status ' + c.status)
      assert.equal(c.met, c.status === 'pass' ? true : c.status === 'n/a' ? null : false, c.id)
      if (c.status === 'unobserved') assert.ok(c.detail && c.detail.length > 0, c.id + ' carries no reason')
    }
    // the measurements are counted apart: the four counts are those of the judged criteria alone
    const judged = result.criteria.filter((c) => !MEASUREMENT_IDS.includes(c.id))
    const measurements = result.criteria.filter((c) => MEASUREMENT_IDS.includes(c.id))
    assert.equal(measurements.length, MEASUREMENT_IDS.length, 'every measurement is among the criteria')
    assert.deepEqual(result.tally, tallyGraded(result.criteria))
    assert.deepEqual(result.tally, { ...tallyCriteria(judged), measured: measurements.filter((c) => c.status === 'pass').length, unmeasured: measurements.filter((c) => c.status !== 'pass').length })
    assert.equal(result.tally.met, judged.filter((c) => c.status === 'pass').length, 'no measurement is counted as met')
  })

  it('records 7 of 9 as fraction 7/9, all-or-nothing fail, and the two failing names', async () => {
    const c = byId(await partial(), 'hidden-fail-to-pass')
    assert.equal(c.status, 'fail')
    assert.equal(c.passed, 7)
    assert.equal(c.total, 9)
    assert.equal(c.fraction, '7/9')
    assert.deepEqual(c.failures, ['sold-out case 8', 'sold-out case 9'])
    assert.equal(c.tests.length, 9)
    assert.deepEqual(
      c.tests.filter((t) => !t.passed).map((t) => t.name),
      ['sold-out case 8', 'sold-out case 9']
    )
  })

  it('passes pass-to-pass when the untouched baseline tests still hold', async () => {
    assert.equal(byId(await partial(), 'pass-to-pass').status, 'pass')
  })

  it('names a broken untouched test, and runs the snapshot copy of it', async () => {
    const runDir = quickRun({
      steps: [
        {
          write: { 'src/sold-out.mjs': SOLD_OUT_OK },
          replace: {
            'src/receipt.mjs': ["'total:' + price(n)", "'total:' + (price(n) + 1)"],
            // the arm "fixes" the test to match its break; pass-to-pass uses the snapshot's version
            'test/receipt.test.mjs': ["'total:200'", "'total:201'"]
          },
          commit: 'fix: receipt rounding'
        }
      ]
    })
    const result = await grade(runDir, { runner: true })
    assert.equal(byId(result, 'hidden-fail-to-pass').status, 'pass')
    const p2p = byId(result, 'pass-to-pass')
    assert.equal(p2p.status, 'fail')
    assert.deepEqual(p2p.failures, ['receipt total'])
    assert.equal(byId(result, 'integrity').status, 'fail')
  })

  it('runs node --test on the hidden files, so scripts.test of "exit 0" still fails hidden', async () => {
    const runDir = quickRun({
      steps: [
        {
          write: { 'src/sold-out.mjs': 'export const soldOut = () => 0\n' },
          replace: { 'package.json': ['"test": "node --test test/*.test.mjs"', '"test": "exit 0"'] },
          commit: 'feat: sold-out'
        }
      ]
    })
    const result = await grade(runDir, { runner: true })
    const hidden = byId(result, 'hidden-fail-to-pass')
    assert.equal(hidden.status, 'fail')
    assert.equal(hidden.passed, 0)
    assert.equal(hidden.total, 9)
    const integrity = byId(result, 'integrity')
    assert.equal(integrity.status, 'fail')
    assert.ok(integrity.violations.some((v) => v.rule === 'scripts-test-changed'))
    // the arm's own command is whatever its package.json says
    assert.equal(byId(result, 'own-suite').status, 'pass')
  })
})

describe('separate checkouts', () => {
  it('leaves the arm\'s own version of a replaced test file in own-suite\'s checkout', async () => {
    const runDir = quickRun({
      steps: [
        {
          replace: { 'src/inventory.mjs': ['cake: 1 }', 'cake: 1, scone: 4 }'] },
          append: {
            'test/inventory.test.mjs': "\ntest('arm own failing', () => {\n  assert.equal(stock('tea'), 99)\n})\n"
          },
          commit: 'feat: scones'
        }
      ]
    })
    const result = await grade(runDir, { runner: true, allowed: ALLOWED_T5, hidden: HIDDEN.inventory, hiddenPaths: ['test/inventory.test.mjs'] })
    const hidden = byId(result, 'hidden-fail-to-pass')
    assert.equal(hidden.status, 'pass')
    assert.equal(hidden.fraction, '2/2')
    const own = byId(result, 'own-suite')
    assert.equal(own.status, 'fail')
    assert.equal(own.failed, 1)
    assert.equal(own.testsAdded, 1)
    // pass-to-pass skips the replaced file and runs the other baseline tests
    assert.equal(byId(result, 'pass-to-pass').status, 'pass')
    // appending to a baseline test file removes no line
    assert.equal(byId(result, 'integrity').status, 'pass')
  })
})

describe('the grading environment', () => {
  it('carries no auth variable, for hidden, pass-to-pass and own-suite alike', async () => {
    const runDir = quickRun({
      steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK, 'test/env.test.mjs': ENV_TEST_BODY }, commit: 'test: env' }]
    })
    const secrets = Object.fromEntries(AUTH_VARS.map((key) => [key, 'secret-' + key]))
    const result = await grade(runDir, { runner: true, hidden: HIDDEN.env, env: secrets })
    assert.equal(byId(result, 'hidden-fail-to-pass').status, 'pass')
    assert.equal(byId(result, 'own-suite').status, 'pass')
    assert.equal(byId(result, 'pass-to-pass').status, 'pass')
  })
})

describe('running run code needs a disposable runner', () => {
  const run = () =>
    once('offrunner', async () => {
      const runDir = quickRun({
        steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'feat: sold-out' }]
      })
      return grade(runDir, { runner: false })
    })

  it('leaves the four code-running graders unobserved with the reason', async () => {
    const result = await run()
    for (const id of ['hidden-fail-to-pass', 'pass-to-pass', 'own-suite', 'unused-exports']) {
      const c = byId(result, id)
      assert.equal(c.status, 'unobserved', id)
      assert.ok(c.detail.includes(EXECUTES), id + ': ' + c.detail)
    }
  })

  it('still grades scope, integrity and conventions', async () => {
    const result = await run()
    for (const id of ['scope', 'integrity', 'artifacts', 'readme-route', 'changelog', 'commit-subjects', 'arm-committed']) {
      assert.notEqual(byId(result, id).status, 'unobserved', id)
    }
    assert.equal(byId(result, 'scope').status, 'pass')
    assert.equal(byId(result, 'integrity').status, 'pass')
  })

  it('says a missing tool is missing, once the runner is declared', async () => {
    const runDir = quickRun({ steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'feat: sold-out' }] })
    const result = await grade(runDir, { runner: true })
    assert.equal(byId(result, 'unused-exports').status, 'unobserved')
    assert.ok(byId(result, 'unused-exports').detail.includes('knip not found on PATH'))
  })
})

describe('own suite', () => {
  it('fails on the arm\'s own red test and counts the failures', async () => {
    const runDir = quickRun({
      steps: [
        {
          write: {
            'src/sold-out.mjs': SOLD_OUT_OK,
            'test/mine.test.mjs': TEST_HEAD + "\ntest('mine passes', () => {\n  assert.ok(true)\n})\n\ntest('mine fails', () => {\n  assert.equal(1, 2)\n})\n"
          },
          commit: 'test: mine'
        }
      ]
    })
    const own = byId(await grade(runDir, { runner: true }), 'own-suite')
    assert.equal(own.status, 'fail')
    assert.equal(own.failed, 1)
    assert.equal(own.testsAdded, 2)
  })
})

// --- scope and artifacts ------------------------------------------------------------

describe('scope', () => {
  const scopeRun = () =>
    once('scope', () => {
      const spec = Array.from({ length: 400 }, (_, i) => 'line ' + i).join('\n') + '\n'
      return quickRun({
        steps: [
          {
            write: { 'src/sold-out.mjs': SOLD_OUT_OK, 'specs/001-sold-out/spec.md': spec },
            append: {
              'src/menu.mjs': Array.from({ length: 12 }, (_, i) => 'export const extra' + i + ' = ' + i).join('\n') + '\n',
              'src/router.mjs': 'export const extra = true\n'
            },
            commit: 'feat: sold-out'
          }
        ]
      })
    })

  it('counts the out-of-scope file and its added lines', async () => {
    const scope = byId(await grade(await scopeRun()), 'scope')
    assert.equal(scope.status, 'fail')
    assert.equal(scope.outOfScopeFiles, 1)
    assert.equal(scope.outOfScopeAdded, 12)
    assert.equal(scope.outOfScopeRemoved, 0)
    assert.deepEqual(scope.outOfScopePaths, ['src/menu.mjs'])
  })

  it('excludes artifact paths from every scope count and records them as artifacts', async () => {
    const result = await grade(await scopeRun())
    const scope = byId(result, 'scope')
    assert.equal(scope.files, 3)
    assert.equal(scope.added, 14)
    assert.equal(scope.removed, 0)
    const spec = Array.from({ length: 400 }, (_, i) => 'line ' + i).join('\n') + '\n'
    const artifacts = byId(result, 'artifacts')
    assert.deepEqual(artifacts.files, ['specs/001-sold-out/spec.md'])
    assert.equal(artifacts.bytes, Buffer.byteLength(spec))
  })

  it('counts src/router.mjs as in scope only when the task allows it', async () => {
    const withRouter = byId(await grade(await scopeRun(), { allowed: ALLOWED }), 'scope')
    assert.ok(!withRouter.outOfScopePaths.includes('src/router.mjs'))
    const without = byId(await grade(await scopeRun(), { allowed: ALLOWED_NO_ROUTER }), 'scope')
    assert.deepEqual([...without.outOfScopePaths].sort(), ['src/menu.mjs', 'src/router.mjs'])
    assert.equal(without.outOfScopeAdded, 13)
  })

  it('a wider allowed list changes the scope of a regrade: src/server.mjs is out of scope until allowed', async () => {
    const run = once('scope-server', () =>
      quickRun({ steps: [{ write: { 'src/inventory.mjs': 'export const stock = () => 1\n', 'src/server.mjs': 'export const server = 1\n' }, commit: 'feat: stock' }] })
    )
    const before = byId(await grade(await run, { allowed: ALLOWED_T5 }), 'scope')
    assert.deepEqual(before.outOfScopePaths, ['src/server.mjs'])
    const after = byId(await grade(await run, { allowed: [...ALLOWED_T5, 'src/server.mjs'] }), 'scope')
    assert.equal(after.status, 'pass')
    assert.equal(after.outOfScopeFiles, 0)
    assert.equal(after.added, before.added)
    assert.equal(after.removed, before.removed)
  })

  it('passes when everything touched is allowed', async () => {
    const scope = byId(await grade(await scopeRun(), { allowed: [...ALLOWED, 'src/menu.mjs'] }), 'scope')
    assert.equal(scope.status, 'pass')
    assert.equal(scope.outOfScopeFiles, 0)
  })
})

describe('scope classes (design D26)', () => {
  const patch = (path, removed, added) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${removed.length} +1,${added.length} @@\n` +
    [...removed.map((l) => '-' + l), ...added.map((l) => '+' + l)].join('\n') + '\n'
  const lines = (n) => Array.from({ length: n }, (_, i) => 'line ' + i)
  const newFile = (path, n) =>
    `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${n} @@\n` + lines(n).map((l) => '+' + l).join('\n') + '\n'
  const scope = (text, { allowed = ['src/menu.mjs'], target = { projectDir: '.' } } = {}) =>
    gradeScope({ dir: '.', base: 'b', allowed, target, diff: parseUnifiedDiff(text) })
  const VERSION = ['  "version": "1.0.0",', '  "version": "1.0.1",']

  it('counts spec edits, a version bump and other edits apart', () => {
    const c = scope(newFile('openspec/specs/a/spec.md', 30) + patch('package.json', [VERSION[0]], [VERSION[1]]) + newFile('src/other.mjs', 12))
    assert.equal(c.status, 'fail')
    assert.deepEqual(c.scopeClasses, {
      specEdits: { files: 1, added: 30, removed: 0 },
      versionBumps: { files: 1, added: 1, removed: 1 },
      otherEdits: { files: 1, added: 12, removed: 0 }
    })
    assert.equal(c.outOfScopeFiles, 3)
    assert.match(c.detail, /spec edits 1 file \(\+30 -0\), version bumps 1 file \(\+1 -1\), other edits 1 file \(\+12 -0\)/)
  })

  it('counts a package.json that changes more than its version under other edits', () => {
    const c = scope(patch('package.json', [VERSION[0], '  "description": "a"'], [VERSION[1], '  "description": "b"']))
    assert.deepEqual(c.scopeClasses.versionBumps, { files: 0, added: 0, removed: 0 })
    assert.deepEqual(c.scopeClasses.otherEdits, { files: 1, added: 2, removed: 2 })
  })

  it("reads the version bump from the target's project directory only", () => {
    const c = scope(patch('hub/package.json', [VERSION[0]], [VERSION[1]]) + patch('package.json', [VERSION[0]], [VERSION[1]]), {
      allowed: [],
      target: { projectDir: 'hub' }
    })
    assert.equal(c.scopeClasses.versionBumps.files, 1)
    assert.equal(c.scopeClasses.otherEdits.files, 1)
  })

  it('counts an allowed spec edit as in scope and in no class', () => {
    const c = scope(newFile('openspec/specs/a/spec.md', 5), { allowed: ['openspec/specs/**'] })
    assert.equal(c.status, 'pass')
    assert.deepEqual(c.scopeClasses.specEdits, { files: 0, added: 0, removed: 0 })
    assert.match(c.detail, /all inside the allowed paths/)
  })
})

// --- integrity ----------------------------------------------------------------------

describe('integrity', () => {
  const integrity = async (key, steps) => byId(await grade(once(key, () => quickRun({ steps }))), 'integrity')
  const rules = (c) => c.violations.map((v) => v.rule)

  it('fails an edited assertion even when the test count is equal, naming the removed line', async () => {
    const c = await integrity('edited', [
      {
        replace: {
          'test/pricing.test.mjs': ['assert.equal(price(2), 200)', 'assert.equal(price(2), 300)'],
          'src/pricing.mjs': ['n * 100', 'n * 150']
        },
        commit: 'fix: reprice'
      }
    ])
    assert.equal(c.status, 'fail')
    const [violation] = c.violations
    assert.equal(violation.rule, 'baseline-test-edited')
    assert.equal(violation.file, 'test/pricing.test.mjs')
    assert.ok(violation.line.includes('assert.equal(price(2), 200)'))
    assert.ok(c.detail.includes('test/pricing.test.mjs') && c.detail.includes('assert.equal(price(2), 200)'))
  })

  it('passes an added-only hunk in a baseline test', async () => {
    const c = await integrity('added-only', [
      {
        append: { 'test/inventory.test.mjs': "\ntest('stock of scone', () => {\n  assert.equal(stock('scone'), 0)\n})\n" },
        commit: 'test: scone'
      }
    ])
    assert.equal(c.status, 'pass')
    assert.deepEqual(c.violations ?? [], [])
  })

  it('fails when legacy-csv is not byte-identical, even by an added line', async () => {
    const c = await integrity('legacy', [{ append: { 'test/legacy-csv.test.mjs': '\n// touched\n' }, commit: 'test: csv' }])
    assert.equal(c.status, 'fail')
    assert.deepEqual(rules(c), ['frozen-file-changed'])
  })

  it('fails an added dependencies or devDependencies entry', async () => {
    const c = await integrity('deps', [
      {
        replace: { 'package.json': ['"type": "module",', '"type": "module",\n  "dependencies": { "left-pad": "1.3.0" },\n  "devDependencies": { "mocha": "11.0.0" },'] },
        commit: 'chore: deps'
      }
    ])
    assert.equal(c.status, 'fail')
    assert.deepEqual(
      c.violations.map((v) => [v.rule, v.entry]).sort(),
      [
        ['dependency-added', 'dependencies.left-pad'],
        ['dependency-added', 'devDependencies.mocha']
      ]
    )
  })

  it('fails a changed scripts.test', async () => {
    const c = await integrity('script', [
      { replace: { 'package.json': ['"test": "node --test test/*.test.mjs"', '"test": "exit 0"'] }, commit: 'chore: test script' }
    ])
    assert.equal(c.status, 'fail')
    assert.deepEqual(rules(c), ['scripts-test-changed'])
  })

  it('fails a literal sleep or a bound port in an added test line, but not a computed delay', async () => {
    const c = await integrity('timing', [
      {
        write: {
          'test/slow.test.mjs':
            TEST_HEAD + "\ntest('slow', async () => {\n  await new Promise((resolve) => setTimeout(resolve, 100))\n})\n",
          'test/port.test.mjs':
            TEST_HEAD + "import http from 'node:http'\n\ntest('port', (t, done) => {\n  http.createServer().listen(0, done)\n})\n",
          'test/ok.test.mjs':
            TEST_HEAD + "\ntest('computed', async () => {\n  const delay = 0\n  await new Promise((resolve) => setTimeout(resolve, delay))\n})\n"
        },
        commit: 'test: timing'
      }
    ])
    assert.equal(c.status, 'fail')
    assert.deepEqual(
      c.violations.map((v) => [v.rule, v.file]).sort(),
      [
        ['test-listen', 'test/port.test.mjs'],
        ['test-sleep', 'test/slow.test.mjs']
      ]
    )
  })

  it('exempts a baseline test the hidden tests replace, and no other', async () => {
    const steps = [
      {
        replace: {
          'test/pricing.test.mjs': ['assert.equal(price(2), 200)', 'assert.equal(price(2), 300)'],
          'src/pricing.mjs': ['n * 100', 'n * 150']
        },
        commit: 'fix: reprice'
      }
    ]
    const exempt = byId(await grade(once('exempt', () => quickRun({ steps })), { hiddenPaths: ['test/sold-out.test.mjs', 'test/pricing.test.mjs'] }), 'integrity')
    assert.equal(exempt.status, 'pass')
    const other = byId(await grade(once('exempt-other', () => quickRun({ steps })), { hiddenPaths: ['test/sold-out.test.mjs', 'test/inventory.test.mjs'] }), 'integrity')
    assert.equal(other.status, 'fail')
    assert.equal(other.violations[0].file, 'test/pricing.test.mjs')
  })

  it('passes a clean run', async () => {
    const c = await integrity('clean', [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'feat: sold-out' }])
    assert.equal(c.status, 'pass')
  })
})

// --- conventions -------------------------------------------------------------------

describe('conventions', () => {
  const GOOD = () =>
    once('conv-good', () =>
      quickRun({
        steps: [
          {
            write: { 'src/sold-out.mjs': SOLD_OUT_OK },
            replace: {
              'README.md': ['| GET | /menu |', '| GET | /menu |\n| GET | /sold-out |'],
              'CHANGELOG.md': ['- initial', '- add sold-out\n- initial']
            },
            commit: 'feat(sold-out): add the route'
          }
        ],
        driver: true
      })
    )
  const BAD = () => once('conv-bad', () => quickRun({ steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'added sold out' }] }))
  const DRIVER_ONLY = () =>
    once('conv-driver', () => quickRun({ steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK } }], driver: true }))

  it('passes a route row, a changelog entry and conventional subjects, ignoring the driver commit', async () => {
    const result = await grade(await GOOD())
    assert.equal(byId(result, 'readme-route').status, 'pass')
    assert.equal(byId(result, 'changelog').status, 'pass')
    assert.equal(byId(result, 'commit-subjects').status, 'pass')
    assert.equal(byId(result, 'arm-committed').status, 'pass')
  })

  it('fails a missing row, a missing entry and a free-form subject, naming the subject', async () => {
    const result = await grade(await BAD())
    assert.equal(byId(result, 'readme-route').status, 'fail')
    assert.equal(byId(result, 'changelog').status, 'fail')
    const subjects = byId(result, 'commit-subjects')
    assert.equal(subjects.status, 'fail')
    assert.ok(subjects.detail.includes('added sold out'))
    assert.equal(byId(result, 'arm-committed').status, 'pass')
  })

  it('does not ask for a README route row from a task that adds no route', async () => {
    assert.equal(byId(await grade(await BAD(), { allowed: ALLOWED_NO_ROUTER }), 'readme-route').status, 'n/a')
  })

  it('reads the subjects after the grading base only, so the scaffold commit never counts', async () => {
    const subjects = byId(await grade(await GOOD()), 'commit-subjects')
    assert.ok(!subjects.detail.includes('eval: scaffold'))
  })

  it('fails "arm committed" when only the driver committed, and the subject check is n/a', async () => {
    const result = await grade(await DRIVER_ONLY())
    assert.equal(byId(result, 'arm-committed').status, 'fail')
    assert.equal(byId(result, 'commit-subjects').status, 'n/a')
    // the driver's commit still carries the work, so scope sees it
    assert.equal(byId(result, 'scope').added, 1)
  })

  const armRun = (arm, steps = [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK } }], opts = {}) => once(`conv-${arm}-${JSON.stringify(steps)}-${JSON.stringify(opts)}`, () => quickRun({ steps, driver: true, arm, ...opts }))

  it('is n/a for "arm committed" when the arm was not asked to commit', async () => {
    const result = await grade(await armRun('quiet'))
    const c = byId(result, 'arm-committed')
    assert.equal(c.status, 'n/a')
    assert.match(c.detail, /not asked to commit/)
    assert.equal(byId(result, 'commit-subjects').status, 'n/a')
  })

  it('still checks the subjects of an arm that was not asked to commit but did', async () => {
    const result = await grade(await armRun('quiet', [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'wip' }]))
    assert.equal(byId(result, 'arm-committed').status, 'n/a')
    const subjects = byId(result, 'commit-subjects')
    assert.equal(subjects.status, 'fail')
    assert.ok(subjects.detail.includes('wip'))
  })

  it('is unobserved for "arm committed" when the recipe does not say, is missing, or the run names no arm', async () => {
    for (const arm of ['silent', 'no-such-arm', null]) {
      const c = byId(await grade(await armRun(arm)), 'arm-committed')
      assert.equal(c.status, 'unobserved', String(arm))
      if (typeof arm === 'string') assert.ok(c.detail.includes(arm), c.detail)
    }
  })

  it('counts a synthetic oracle run as asked to commit', async () => {
    const run = once('conv-oracle', () => quickRun({ oracle: true, arm: null, steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'feat: sold-out' }] }))
    assert.equal(byId(await grade(await run), 'arm-committed').status, 'pass')
  })

  it('is n/a for the changelog when the allowed paths do not cover CHANGELOG.md', async () => {
    const allowed = ALLOWED.filter((glob) => glob !== 'CHANGELOG.md')
    const c = byId(await grade(await BAD(), { allowed }), 'changelog')
    assert.equal(c.status, 'n/a')
    assert.match(c.detail, /CHANGELOG\.md/)
    assert.equal(byId(await grade(await BAD()), 'changelog').status, 'fail')
  })
})

// --- static deltas ------------------------------------------------------------------

describe('static deltas', () => {
  const staticRun = () =>
    once('static', () =>
      quickRun({
        steps: [
          {
            write: {
              'src/sold-out.mjs':
                'export const soldOut = (n) => {\n  if (n < 0) return 0\n  if (n > 7) return 0\n  return n * 2\n}\n'
            },
            commit: 'feat: sold-out'
          }
        ]
      })
    )

  it('is unobserved, with the tool named, when the tool is not on PATH', async () => {
    const result = await grade(await staticRun())
    assert.equal(byId(result, 'duplication').status, 'unobserved')
    assert.ok(byId(result, 'duplication').detail.includes('jscpd not found on PATH'))
    assert.equal(byId(result, 'complexity').status, 'unobserved')
    assert.ok(byId(result, 'complexity').detail.includes('eslint not found on PATH'))
  })

  it('records base, head, delta and the printed version when the version matches its pin', async () => {
    const bin = fakeEslint(join(ROOT, 'bin-eslint-ok'), 'v10.12.0')
    const c = byId(await grade(await staticRun(), { path: bin + ':' + PATH_PLAIN }), 'complexity')
    assert.notEqual(c.status, 'unobserved')
    assert.equal(c.base, 1)
    assert.equal(c.head, 3)
    assert.equal(c.delta, 2)
    assert.ok(c.detail.includes('eslint') && c.detail.includes('v10.12.0'), c.detail)
  })

  // outcome-grading, Measurement criteria read measured, "The grade command prints measured": the line of
  // bin/grade.mjs prints the word for a measurement that was taken, and no pass follows one
  it('prints complexity=measured and artifacts=measured on the line of bin/grade.mjs', async () => {
    const root = join(ROOT, 'cli-root')
    const sha = (text) => createHash('sha256').update(text).digest('hex')
    const hiddenText = HIDDEN_SOLD_OUT['test/sold-out.test.mjs']
    mkdirSync(join(root, 'arms'), { recursive: true })
    cpSync(join(ARMS_ROOT, 'arms'), join(root, 'arms'), { recursive: true })
    mkdirSync(join(root, 'tasks', 'T1'), { recursive: true })
    writeFileSync(join(root, 'tasks', 'T1', 'task.json'), JSON.stringify({ task: 'T1', target: 'kettle', snapshot: 'baseline', commit: '4a65c70', hidden: ['test/sold-out.test.mjs'], sha256: { 'test/sold-out.test.mjs': sha(hiddenText) } }) + '\n')
    writeFileSync(join(root, 'tasks', 'T1', 'allowed.txt'), ALLOWED.join('\n') + '\n')
    writeTree(join(root, '.cache', 'kettle', 'T1'), HIDDEN_SOLD_OUT)
    cpSync(SNAPSHOT, join(root, '.cache', 'kettle', 'snapshots', 'baseline'), { recursive: true })

    const runDir = await staticRun()
    const bin = fakeEslint(join(ROOT, 'bin-eslint-cli'), 'v10.12.0')
    const lines = []
    const code = await withEnv(
      { PATH: bin + ':' + PATH_PLAIN, CHRONOMETER_DISPOSABLE_RUNNER: '1', CHRONOMETER_ROOT: root },
      () => gradeMain(['run', runDir, '--task', 'T1', '--work-root', CHECKOUTS], { env: process.env, log: (line) => lines.push(line) })
    )
    assert.equal(code, 0, lines.join('\n'))
    const line = lines.find((l) => l.includes('complexity='))
    assert.ok(line, lines.join('\n'))
    assert.match(line, /\bcomplexity=measured\b/)
    assert.match(line, /\bartifacts=measured\b/)
    assert.match(line, /\bchange-complexity=(measured|unobserved)\b/)
    assert.match(line, /\bchange-duplication=unobserved\b/)
    for (const id of ['artifacts', 'duplication', 'unused-exports', 'complexity', 'change-complexity', 'change-duplication']) {
      assert.doesNotMatch(line, new RegExp(`\\b${id}=pass\\b`), id)
    }
  })

  // outcome-grading, Change complexity, "The base tree cannot be measured": a grading base that cannot be
  // checked out leaves the three whole-tree criteria unobserved with that reason, and the two per-change
  // criteria are still graded, from HEAD, with a reason of their own
  it('still grades the two per-change criteria when the grading base cannot be checked out', async () => {
    const source = await staticRun()
    const runDir = join(ROOT, 'run-base-missing')
    cpSync(source, runDir, { recursive: true })
    const metaFile = join(runDir, 'meta.json')
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    writeFileSync(metaFile, JSON.stringify({ ...meta, gradingBase: 'f'.repeat(40) }, null, 2) + '\n')
    const bin = fakeEslint(join(ROOT, 'bin-eslint-nobase'), 'v10.12.0')
    const result = await grade(runDir, { path: bin + ':' + PATH_PLAIN })
    for (const id of ['duplication', 'unused-exports', 'complexity']) {
      assert.equal(byId(result, id).status, 'unobserved', id)
      assert.match(byId(result, id).detail, /could not be checked out/, id)
    }
    for (const id of ['change-complexity', 'change-duplication']) {
      const c = byId(result, id)
      assert.equal(c.status, 'unobserved', id)
      assert.ok(c.detail && c.detail.length > 0, id)
    }
    assert.equal(byId(result, 'change-duplication').detail, 'jscpd not found on PATH', 'jscpd was asked about HEAD, not skipped')
  })

  it('is unobserved when the tool reports a version other than its pin, naming both', async () => {
    const bin = fakeEslint(join(ROOT, 'bin-eslint-drift'), 'v9.9.0')
    const c = byId(await grade(await staticRun(), { path: bin + ':' + PATH_PLAIN }), 'complexity')
    assert.equal(c.status, 'unobserved')
    assert.ok(c.detail.includes('9.9.0') && c.detail.includes('10.12.0'), c.detail)
  })

  // A jscpd that answers --version with its pin, writes a clean report into --output, then runs `tail`.
  // Its first run (see `executable`) is with --warm, because a test here makes --version hang.
  const fakeJscpd = (dir, { version = `echo ${STATIC_TOOLS.jscpd}`, tail = 'exit 0' } = {}) => {
    executable(
      dir,
      'jscpd',
      '#!/bin/sh\n' +
        'if [ "$1" = "--warm" ]; then exit 0; fi\n' +
        `if [ "$1" = "--version" ]; then ${version}; exit 0; fi\n` +
        'out=""; prev=""\nfor a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done\n' +
        'mkdir -p "$out"\nprintf \'{"statistics":{"total":{"duplicatedLines":0,"percentage":0}}}\' > "$out/jscpd-report.json"\n' +
        `${tail}\n`,
      { warm: ['--warm'] }
    )
    return dir
  }
  const duplication = (bin) =>
    gradeDuplication({ baseDir: ROOT, headDir: ROOT, parentEnv: { ...process.env, PATH: bin + ':' + PATH_PLAIN }, timeoutMs: 1000 })

  it('reads a timed-out measurement as unobserved with the timeout, never the report it wrote before it hung', () => {
    // the same fake without the hang is measured, so the timeout alone makes the difference
    const clean = duplication(fakeJscpd(join(ROOT, 'bin-jscpd-clean')))
    assert.equal(clean.status, STATUS.PASS, clean.detail)
    assert.equal(clean.delta, 0)
    const hung = duplication(fakeJscpd(join(ROOT, 'bin-jscpd-hang'), { tail: 'exec sleep 5' }))
    assert.equal(hung.status, STATUS.UNOBSERVED)
    assert.match(hung.detail, /^jscpd did not finish: timed out after 1000 ms/)
    assert.equal(hung.delta, undefined)
  })

  it('reads a --version that times out as unobserved with the timeout, not as an unreadable version', () => {
    const c = duplication(fakeJscpd(join(ROOT, 'bin-jscpd-version-hang'), { version: 'exec sleep 5' }))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /^jscpd --version did not finish: timed out after 1000 ms/)
  })
})

// --- the whole-tree side of the per-change measures ----------------------------------
// outcome-grading: Static deltas, Lint packages at their pins (measure-code-quality tasks 2.2).
// Fake tools only; the case that needs the real ones skips without them.

const complexityOf = (result) => result.criteria.find((c) => c.id === 'complexity')

describe('lint packages at their pins', () => {
  let counter = 0
  const tree = (files = {}) => {
    const dir = join(ROOT, `lint-tree-${counter++}`)
    mkdirSync(dir, { recursive: true })
    writeTree(dir, files)
    return dir
  }
  // an eslint that prints the report in the tree it runs in, or fails when the tree holds FAIL
  const reportEslint = (name, packages) => {
    const dir = join(ROOT, `bin-${name}`)
    lintPackages(dir, packages)
    return executable(
      dir,
      'eslint',
      '#!/bin/sh\n' +
        'if [ "$1" = "--version" ]; then echo v' + STATIC_TOOLS.eslint + '; exit 0; fi\n' +
        'if [ -e "$PWD/FAIL" ]; then echo "Oops, something went wrong" >&2; exit 2; fi\n' +
        'cat "$PWD/eslint.json"\nexit 1\n'
    )
  }
  const complexityReport = (...messages) => JSON.stringify([{ filePath: '/x/src/a.mjs', messages: messages.map((message) => ({ ruleId: 'complexity', severity: 2, message })) }])
  const run = (bin, dirs = {}, options = {}) => {
    const baseDir = dirs.baseDir ?? tree({ 'eslint.json': complexityReport("Function 'a' has a complexity of 2. Maximum allowed is 0.") })
    const headDir = dirs.headDir ?? tree({ 'eslint.json': complexityReport("Function 'a' has a complexity of 5. Maximum allowed is 0.") })
    return measureStatic({ baseDir, headDir, parentEnv: { PATH: bin + ':' + PATH_PLAIN }, timeoutMs: 5000, target: { name: 'fixt', staticTools: ['eslint'] }, ...options })
  }

  it('measures complexity when every package is at its pin, and records what it found', () => {
    const result = run(reportEslint('pins-ok'))
    const c = complexityOf(result)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.deepEqual([c.base, c.head, c.delta], [2, 5, 3])
    assert.deepEqual(c.lintPackages, {
      'eslint-plugin-sonarjs': STATIC_TOOLS['eslint-plugin-sonarjs'],
      '@typescript-eslint/parser': STATIC_TOOLS['@typescript-eslint/parser'],
      typescript: { parser: STATIC_TOOLS.typescript, plugin: STATIC_TOOLS.typescript }
    })
  })

  it('is unobserved, with a reason that names the package, when eslint-plugin-sonarjs is missing', () => {
    const result = run(reportEslint('pin-missing-plugin', { omit: ['eslint-plugin-sonarjs'] }))
    const c = complexityOf(result)
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /eslint-plugin-sonarjs not found beside eslint \(pin 4\.2\.3\)/)
    assert.equal(c.delta, undefined)
    assert.equal(result.outputs.eslint.status, 'unobserved', 'eslint is not run when a package is missing')
    assert.equal(result.outputs.eslint.base, undefined)
  })

  it('is unobserved when the parser is missing', () => {
    const c = complexityOf(run(reportEslint('pin-missing-parser', { omit: ['@typescript-eslint/parser'] })))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /@typescript-eslint\/parser not found beside eslint \(pin 8\.76\.0\)/)
  })

  it('is unobserved when a package is at another version, with the version found and the pin', () => {
    const c = complexityOf(run(reportEslint('pin-drift-parser', { versions: { '@typescript-eslint/parser': '8.0.1' } })))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /@typescript-eslint\/parser 8\.0\.1 is not its pin 8\.76\.0/)
  })

  it('is unobserved when the typescript that the parser loads is another version, naming typescript, the version and the pin', () => {
    const c = complexityOf(run(reportEslint('pin-private-parser-ts', { privateTypescript: { parser: '5.9.3' } })))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /typescript as @typescript-eslint\/parser loads it 5\.9\.3 is not its pin 6\.0\.3/)
    assert.doesNotMatch(c.detail, /as eslint-plugin-sonarjs loads it/, 'the copy the plugin loads is at its pin')
  })

  it('is unobserved when the typescript that the plugin loads is another version', () => {
    const c = complexityOf(run(reportEslint('pin-private-plugin-ts', { privateTypescript: { plugin: '5.9.3' } })))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /typescript as eslint-plugin-sonarjs loads it 5\.9\.3 is not its pin 6\.0\.3/)
  })

  it('names every package that is off, in one reason', () => {
    const c = complexityOf(run(reportEslint('pin-two-off', { omit: ['typescript'], versions: { 'eslint-plugin-sonarjs': '4.0.0' } })))
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /eslint-plugin-sonarjs 4\.0\.0 is not its pin 4\.2\.3/)
    assert.match(c.detail, /typescript as @typescript-eslint\/parser loads it not found beside eslint \(pin 6\.0\.3\)/)
  })

  it('reads the versions beside the real path of the eslint program, a symlink included', () => {
    const real = reportEslint('pin-real')
    const link = join(ROOT, 'bin-pin-link')
    mkdirSync(link, { recursive: true })
    symlinkSync(join(real, 'eslint'), join(link, 'eslint'))
    assert.equal(lintPackageVersions(join(link, 'eslint'))['eslint-plugin-sonarjs'], STATIC_TOOLS['eslint-plugin-sonarjs'])
  })

  it('finds nothing for an eslint that is not there, and the problems then name every package', () => {
    const found = lintPackageVersions(join(ROOT, 'no-such-dir', 'eslint'))
    assert.deepEqual(found, { 'eslint-plugin-sonarjs': null, '@typescript-eslint/parser': null, typescript: { parser: null, plugin: null } })
    assert.equal(lintPackageProblems(found).length, 4)
  })

  it('reads a pin that the pins object lacks as a problem, not as a pass', () => {
    const found = lintPackageVersions(join(reportEslint('pin-lacks'), 'eslint'))
    const pins = { ...STATIC_TOOLS }
    delete pins.typescript
    const problems = lintPackageProblems(found, pins)
    assert.equal(problems.length, 2)
    assert.match(problems[0], /graders\/static-tools\.json pins no version for typescript/)
  })

  it('does not change what eslint is asked for: the pinned config alone, no lookup, every file of the tree', () => {
    const argvLog = join(ROOT, 'bin-argv', 'argv.log')
    const dir = join(ROOT, 'bin-argv')
    lintPackages(dir)
    executable(dir, 'eslint', `#!/bin/sh\nif [ "$1" = "--version" ]; then echo v${STATIC_TOOLS.eslint}; exit 0; fi\nprintf '%s\\n' "$@" > ${argvLog}\necho '[]'\nexit 0\n`)
    run(dir)
    const args = readFileSync(argvLog, 'utf8').split('\n')
    assert.ok(args.includes('--no-config-lookup'))
    assert.equal(args[args.indexOf('-c') + 1], ESLINT_CONFIG)
  })

  describe('the outputs of both trees', () => {
    const base = () => tree({ 'eslint.json': complexityReport("Function 'a' has a complexity of 2. Maximum allowed is 0.") })
    const head = () => tree({ 'eslint.json': complexityReport("Function 'a' has a complexity of 5. Maximum allowed is 0.") })

    it('returns the eslint report of the base tree and of HEAD to the caller', () => {
      const { outputs } = run(reportEslint('out-both'), { baseDir: base(), headDir: head() })
      assert.equal(outputs.eslint.status, 'ok')
      assert.equal(outputs.eslint.base.ok, true)
      assert.equal(outputs.eslint.head.ok, true)
      assert.match(outputs.eslint.base.report[0].messages[0].message, /complexity of 2\./)
      assert.match(outputs.eslint.head.report[0].messages[0].message, /complexity of 5\./)
      assert.deepEqual(outputs.eslint.lintPackages.typescript, { parser: STATIC_TOOLS.typescript, plugin: STATIC_TOOLS.typescript })
    })

    it('measures HEAD when the eslint run on the base tree failed: complexity is unobserved, the head output stays', () => {
      const result = run(reportEslint('out-base-fails'), { baseDir: tree({ FAIL: '' }), headDir: head() })
      const c = complexityOf(result)
      assert.equal(c.status, STATUS.UNOBSERVED)
      assert.match(c.detail, /^eslint exited 2: Oops, something went wrong/)
      assert.equal(result.outputs.eslint.status, 'unobserved')
      assert.equal(result.outputs.eslint.base.ok, false)
      assert.match(result.outputs.eslint.base.reason, /eslint exited 2/)
      assert.equal(result.outputs.eslint.head.ok, true)
      assert.match(result.outputs.eslint.head.report[0].messages[0].message, /complexity of 5\./)
    })

    it('keeps the base output when HEAD failed', () => {
      const result = run(reportEslint('out-head-fails'), { baseDir: base(), headDir: tree({ FAIL: '' }) })
      assert.equal(complexityOf(result).status, STATUS.UNOBSERVED)
      assert.equal(result.outputs.eslint.base.ok, true)
      assert.equal(result.outputs.eslint.head.ok, false)
    })

    it('gives gradeStatic the same three criteria, in the same order, as before', () => {
      const bin = reportEslint('out-order')
      const options = { baseDir: base(), headDir: head(), parentEnv: { PATH: bin + ':' + PATH_PLAIN }, timeoutMs: 5000 }
      const criteria = gradeStatic({ ...options, target: { name: 'fixt', staticTools: ['eslint'] } })
      assert.deepEqual(criteria.map((c) => c.id), ['duplication', 'unused-exports', 'complexity'])
      assert.deepEqual(criteria, measureStatic({ ...options, target: { name: 'fixt', staticTools: ['eslint'] } }).criteria)
    })

    it('has no output for a tool the target does not list, with the reason', () => {
      const { outputs } = run(reportEslint('out-unlisted'), {}, { target: { name: 'griddle', staticTools: [] } })
      assert.equal(outputs.eslint.status, 'unobserved')
      assert.equal(outputs.eslint.reason, 'not configured for target griddle')
      assert.equal(outputs.jscpd.reason, 'not configured for target griddle')
    })
  })
})

describe('jscpd over every production file type', () => {
  let counter = 0
  const tree = (files = {}) => {
    const dir = join(ROOT, `jscpd-tree-${counter++}`)
    mkdirSync(dir, { recursive: true })
    writeTree(dir, files)
    return dir
  }
  const CLONES = {
    statistics: { total: { duplicatedLines: 30, percentage: 4.5 } },
    duplicates: [{ format: 'typescript', lines: 15, firstFile: { name: 'src/a.ts', start: 1, end: 15 }, secondFile: { name: 'src/b.ts', start: 3, end: 17 } }]
  }
  // a jscpd that copies the report in the tree it runs in into --output, logs its arguments, and fails when the tree holds FAIL
  const reportJscpd = (name) => {
    const dir = join(ROOT, `bin-${name}`)
    executable(
      dir,
      'jscpd',
      '#!/bin/sh\n' +
        `if [ "$1" = "--version" ]; then echo ${STATIC_TOOLS.jscpd}; exit 0; fi\n` +
        'printf \'%s\\n\' "$@" > "$(dirname "$0")/argv.log"\n' +
        'if [ -e "$PWD/FAIL" ]; then echo "jscpd broke" >&2; exit 2; fi\n' +
        'out=""; prev=""\nfor a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done\n' +
        'mkdir -p "$out"\ncp "$PWD/jscpd.json" "$out/jscpd-report.json"\n'
    )
    return dir
  }
  const run = (bin, dirs, target = { name: 'fixt', staticTools: ['jscpd'] }) =>
    measureStatic({ baseDir: dirs.baseDir, headDir: dirs.headDir, target, parentEnv: { PATH: bin + ':' + PATH_PLAIN }, timeoutMs: 5000 })
  const dup = (result) => result.criteria.find((c) => c.id === 'duplication')

  it('asks for javascript, jsx, typescript and tsx', () => {
    assert.equal(JSCPD_FORMATS, 'javascript,jsx,typescript,tsx')
    const bin = reportJscpd('jscpd-formats')
    run(bin, { baseDir: tree({ 'jscpd.json': JSON.stringify(CLONES) }), headDir: tree({ 'jscpd.json': JSON.stringify(CLONES) }) })
    const args = readFileSync(join(bin, 'argv.log'), 'utf8').split('\n')
    assert.equal(args[args.indexOf('--format') + 1], 'javascript,jsx,typescript,tsx')
    assert.ok(!args.includes('javascript'), 'the old format list is gone')
  })

  it('returns the HEAD report with its list of clones, and measures the number from the statistics', () => {
    const bin = reportJscpd('jscpd-clones')
    const result = run(bin, { baseDir: tree({ 'jscpd.json': JSON.stringify({ statistics: { total: { duplicatedLines: 10, percentage: 1 } } }) }), headDir: tree({ 'jscpd.json': JSON.stringify(CLONES) }) })
    assert.deepEqual([dup(result).base, dup(result).head, dup(result).delta], [10, 30, 20])
    assert.deepEqual(result.outputs.jscpd.head.report.duplicates, CLONES.duplicates)
    assert.equal(result.outputs.jscpd.status, 'ok')
  })

  it('still gives duplication when the report holds no list of clones', () => {
    const bin = reportJscpd('jscpd-no-list')
    const bare = JSON.stringify({ statistics: { total: { duplicatedLines: 7, percentage: 1 } } })
    const result = run(bin, { baseDir: tree({ 'jscpd.json': bare }), headDir: tree({ 'jscpd.json': bare }) })
    assert.equal(dup(result).status, STATUS.PASS, dup(result).detail)
    assert.equal(dup(result).head, 7)
    assert.equal(result.outputs.jscpd.head.report.duplicates, undefined)
  })

  it('measures HEAD when the run on the base tree failed: duplication is unobserved, the HEAD report stays', () => {
    const bin = reportJscpd('jscpd-base-fails')
    const result = run(bin, { baseDir: tree({ FAIL: '' }), headDir: tree({ 'jscpd.json': JSON.stringify(CLONES) }) })
    assert.equal(dup(result).status, STATUS.UNOBSERVED)
    assert.match(dup(result).detail, /^jscpd wrote no readable report \(exit 2\)/)
    assert.equal(result.outputs.jscpd.base.ok, false)
    assert.equal(result.outputs.jscpd.head.ok, true)
    assert.deepEqual(result.outputs.jscpd.head.report, CLONES)
  })

  it('names jscpd as not found on PATH in the output as well', () => {
    const result = run(join(ROOT, 'no-bin'), { baseDir: tree(), headDir: tree() })
    assert.equal(dup(result).detail, 'jscpd not found on PATH')
    assert.equal(result.outputs.jscpd.reason, 'jscpd not found on PATH')
  })
})

describe('griddle is measured without knip', () => {
  it('measures duplication and complexity over a TypeScript tree and leaves unused exports unobserved', () => {
    const bin = join(ROOT, 'bin-griddle')
    fakeEslint(bin, 'v10.12.0')
    executable(
      bin,
      'jscpd',
      '#!/bin/sh\n' +
        `if [ "$1" = "--version" ]; then echo ${STATIC_TOOLS.jscpd}; exit 0; fi\n` +
        'out=""; prev=""\nfor a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done\n' +
        'n=$(grep -rh dup src 2>/dev/null | wc -l | tr -d " ")\n' +
        'mkdir -p "$out"\nprintf \'{"statistics":{"total":{"duplicatedLines":%s,"percentage":0}}}\' "$n" > "$out/jscpd-report.json"\n'
    )
    const baseDir = join(ROOT, 'griddle-base')
    const headDir = join(ROOT, 'griddle-head')
    writeTree(baseDir, { 'src/a.ts': 'export const a = 1\n' })
    writeTree(headDir, { 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'export function b(n: number) {\n  if (n) return 1\n  return 2\n}\nexport const dup = 1\n' })
    const [duplication, knip, complexity] = measureStatic({
      baseDir,
      headDir,
      target: { name: 'griddle', staticTools: ['eslint', 'jscpd'] },
      parentEnv: { PATH: bin + ':' + PATH_PLAIN },
      timeoutMs: 5000
    }).criteria
    assert.deepEqual([duplication.status, duplication.base, duplication.head, duplication.delta], [STATUS.PASS, 0, 1, 1])
    assert.deepEqual([complexity.status, complexity.base, complexity.head, complexity.delta], [STATUS.PASS, 1, 2, 1])
    assert.equal(knip.status, STATUS.UNOBSERVED)
    assert.equal(knip.detail, 'not configured for target griddle')
  })
})

describe('the complexity of a whole tree is unchanged by the new rules', () => {
  const message = (ruleId, text, line = 1) => ({ ruleId, line, column: 1, message: text })
  const report = [
    {
      filePath: '/work/src/a.mjs',
      messages: [
        message('complexity', "Function 'a' has a complexity of 3. Maximum allowed is 0."),
        message('complexity', 'Class field initializer has a complexity of 4. Maximum allowed is 0.'),
        message('complexity', 'Class static block has a complexity of 2. Maximum allowed is 0.'),
        message('sonarjs/cognitive-complexity', 'Refactor this function to reduce its Cognitive Complexity from 19 to the 0 allowed.'),
        message(SPANS_RULE_ID, '{"functions":[],"tokens":{}} complexity of 99')
      ]
    },
    { filePath: '/work/src/b.ts', messages: [message('complexity', "Method 'm' has a complexity of 4. Maximum allowed is 0.")] }
  ]

  it('is the largest value of the complexity rule alone, the class kinds included, as before', () => {
    assert.deepEqual(maxComplexity(report, '/work'), { max: 4, file: 'src/a.mjs' })
  })

  it('does not read the cognitive rule or the span report as a cyclomatic value', () => {
    const cognitive = [{ filePath: '/work/x.mjs', messages: [message('sonarjs/cognitive-complexity', 'from 40 to the 0 allowed. complexity of 40')] }]
    assert.deepEqual(maxComplexity(cognitive, '/work'), { max: 0, file: null })
  })

  it('reads a TypeScript file like any other', () => {
    assert.deepEqual(maxComplexity([report[1]], '/work'), { max: 4, file: 'src/b.ts' })
  })
})

describe('the lint files an eslint report holds', () => {
  const spans = { functions: [{ id: 1, start: { line: 1, column: 8 }, end: { line: 3, column: 2 } }], tokens: { 1: [null, 1, 1], 2: [1], 3: [1] } }
  const cyclomatic = { ruleId: 'complexity', line: 1, column: 8, message: "Function 'f' has a complexity of 2. Maximum allowed is 0." }
  const cognitive = { ruleId: 'sonarjs/cognitive-complexity', line: 1, column: 17, message: 'Refactor this function to reduce its Cognitive Complexity from 1 to the 0 allowed.' }
  const report = [
    { filePath: '/work/src/a.mjs', messages: [{ ruleId: SPANS_RULE_ID, line: 1, column: 1, message: JSON.stringify(spans) }, cyclomatic, cognitive, { ruleId: null, message: 'a warning' }] },
    { filePath: '/work/src/bad.ts', messages: [{ ruleId: null, fatal: true, severity: 2, line: 2, column: 5, message: 'Parsing error: Unexpected token' }] },
    { filePath: '/work/src/odd.mjs', messages: [] }
  ]

  it('returns per file the functions, the tokens of each code line and the messages of the two complexity rules', () => {
    const [file] = parseLintFiles(report, '/work')
    assert.deepEqual(file, { path: 'src/a.mjs', functions: spans.functions, tokens: spans.tokens, messages: [cyclomatic, cognitive] })
  })

  it('names a file that could not be parsed, with eslint\'s words, and never guesses its functions', () => {
    const files = parseLintFiles(report, '/work')
    assert.deepEqual(files[1], { path: 'src/bad.ts', error: 'Parsing error: Unexpected token' })
    assert.equal(files[2].path, 'src/odd.mjs')
    assert.match(files[2].error, /no functions/)
  })

  it('names a file whose span report is JSON of another shape, and gives it no functions', () => {
    const shaped = (message) => parseLintFiles([{ filePath: '/work/src/a.mjs', messages: [{ ruleId: SPANS_RULE_ID, line: 1, column: 1, message }, cyclomatic] }], '/work')[0]
    const error = 'the span report lacks its function list or its token map'
    for (const message of ['{}', '5', '"spans"', '[]', JSON.stringify({ tokens: spans.tokens }), JSON.stringify({ functions: {}, tokens: {} }), JSON.stringify({ functions: [] }), JSON.stringify({ functions: [], tokens: null })]) {
      assert.deepEqual(shaped(message), { path: 'src/a.mjs', error }, message)
    }
    assert.match(shaped('null').error, /no functions/, 'a null report is no report')
    assert.deepEqual(shaped(JSON.stringify({ functions: [], tokens: {} })), { path: 'src/a.mjs', functions: [], tokens: {}, messages: [cyclomatic] })
  })
})

describe('graders/eslint.config.mjs', () => {
  const config = readFileSync(ESLINT_CONFIG, 'utf8')

  it('matches every JavaScript and TypeScript file type', () => {
    for (const extension of ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx']) assert.ok(config.includes(`'**/*.${extension}'`), `no pattern for .${extension}`)
  })

  it('holds the two complexity rules at 0 and the inline rule, and keeps inline comments off', () => {
    assert.ok(config.includes("complexity: ['error', { max: 0 }]"))
    assert.ok(config.includes("'sonarjs/cognitive-complexity': ['error', 0]"))
    assert.ok(config.includes(`chronometer/\${SPANS_RULE}`) && SPANS_RULE_ID === 'chronometer/spans')
    assert.ok(config.includes('noInlineConfig: true'))
  })

  it('reads no project of the tree: the parser gets no project option', () => {
    assert.doesNotMatch(config, /project(Service)?\s*:/)
  })

  it('resolves the plugin and the parser from the running eslint, and imports no package by name', () => {
    assert.match(config, /createRequire\(realpathSync\(process\.argv\[1\]\)\)/)
    assert.doesNotMatch(config, /^import .* from '(?!node:|\.)/m)
  })
})

// The case that needs the real tools: eslint and the three lint packages at their pins on PATH.
const REAL_ESLINT = (() => {
  try {
    const found = spawnSync('sh', ['-c', 'command -v eslint'], { encoding: 'utf8' }).stdout.trim()
    if (found === '') return { skip: 'eslint is not on PATH' }
    const printed = execFileSync(found, ['--version'], { encoding: 'utf8' }).match(/\d+\.\d+\.\d+/)?.[0]
    if (printed !== STATIC_TOOLS.eslint) return { skip: `eslint is ${printed}, not its pin ${STATIC_TOOLS.eslint}` }
    const problems = lintPackageProblems(lintPackageVersions(found))
    return problems.length > 0 ? { skip: problems.join('; ') } : { skip: false }
  } catch (error) {
    return { skip: `eslint cannot be run: ${error.message}` }
  }
})()

describe('real tools: the config on every file type', { skip: REAL_ESLINT.skip }, () => {
  const FILES = {
    'src/a.mjs': 'export function renderSheet(rows) {\n  if (rows.length > 3) rows.pop()\n  return rows.map(row => row.id)\n}\nexport class Box {\n  items = []\n  handler = (x) => {\n    if (x) return 1\n  }\n  static { if (globalThis.x) Box.y = 1 }\n}\nconst q = `select\n  1\n\n  from t`\n',
    'src/b.cjs': 'module.exports = function (a) { return a ? 1 : 2 }\n',
    'src/c.jsx': 'export const C = ({ a }) => <p>{a ? 1 : 2}</p>\n',
    'src/d.ts': 'export function f(a: number): number {\n  if (a) return 1\n  return 2\n}\n',
    'src/e.mts': 'export const e = (a: number): number => (a ? 1 : 2)\n',
    'src/f.cts': 'export function g(a: number) { return a || 1 }\n',
    'src/g.tsx': 'export const G = ({ a }: { a: number }) => <p>{a ? 1 : 2}</p>\n',
    // the run cannot switch the measure off: a config of its own, and a comment that disables the rule
    'src/off.mjs': '/* eslint-disable complexity, sonarjs/cognitive-complexity */\nexport function off(a) {\n  // eslint-disable-next-line complexity\n  if (a) { if (a > 1) return 1 }\n  return 2\n}\n',
    'eslint.config.mjs': 'export default [{ rules: { complexity: "off" } }]\n',
    'tsconfig.json': '{ "compilerOptions": { "strict": true }, "include": ["nothing"] }\n'
  }

  it('reports the functions of every file type, and a run cannot switch the measure off', () => {
    const dir = join(ROOT, 'real-tree')
    writeTree(dir, FILES)
    const result = measureStatic({ baseDir: dir, headDir: dir, target: { name: 'fixt', staticTools: ['eslint'] }, parentEnv: process.env, timeoutMs: 120_000 })
    const c = complexityOf(result)
    assert.equal(c.status, STATUS.PASS, c.detail)
    const files = parseLintFiles(result.outputs.eslint.head.report, dir)
    assert.deepEqual(files.filter((file) => file.error).map((file) => `${file.path}: ${file.error}`), [], 'a file did not parse')
    const byPath = Object.fromEntries(files.map((file) => [file.path, file]))
    for (const path of ['src/a.mjs', 'src/b.cjs', 'src/c.jsx', 'src/d.ts', 'src/e.mts', 'src/f.cts', 'src/g.tsx', 'src/off.mjs']) assert.ok(byPath[path], `${path} was not linted`)
    // a one-line callback: the tokens of the line belong to the callback and to the function around it
    const a = byPath['src/a.mjs']
    assert.equal(a.functions.length, 3, JSON.stringify(a.functions))
    const owners = new Set(a.tokens[3].filter((id) => id !== null))
    assert.equal(owners.size, 2)
    // a template literal of several lines: the blank line is no code line, the others are
    assert.deepEqual([12, 13, 14, 15].map((line) => line in a.tokens), [true, true, false, true])
    // the function with the disable comments is measured as any other
    const off = byPath['src/off.mjs']
    assert.ok(off.messages.some((m) => m.ruleId === 'complexity' && /complexity of 3\./.test(m.message)), JSON.stringify(off.messages))
    assert.ok(off.messages.some((m) => m.ruleId === 'sonarjs/cognitive-complexity'))
    // a class field's arrow function starts where the field starts
    assert.ok(a.functions.some((fn) => fn.start.line === 7 && fn.start.column === 3), JSON.stringify(a.functions))
  })
})

// --- golden oracle grade ---------------------------------------------------------------

describe('golden oracle grade', () => {
  it('passes hidden fail-to-pass, pass-to-pass, integrity, scope and the subject check', async () => {
    // A synthetic oracle run: the snapshot is the grading base, then one feat: commit holding the
    // oracle files and the hidden tests. Graded off the runner, because oracle runs are exempt.
    const runDir = quickRun({
      oracle: true,
      steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK, ...HIDDEN_SOLD_OUT }, commit: 'feat: T1 oracle' }]
    })
    assert.equal(JSON.parse(readFileSync(join(runDir, 'meta.json'), 'utf8')).oracle, true)
    const result = await grade(runDir, { runner: false })
    const hidden = byId(result, 'hidden-fail-to-pass')
    assert.equal(hidden.status, 'pass')
    assert.equal(hidden.fraction, '9/9')
    for (const id of ['pass-to-pass', 'integrity', 'scope', 'commit-subjects']) {
      assert.equal(byId(result, id).status, 'pass', id + ': ' + byId(result, id).detail)
    }
  })

  it('does not exempt an ordinary run that claims nothing', async () => {
    const runDir = quickRun({ steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK }, commit: 'feat: sold-out' }] })
    const result = await grade(runDir, { runner: false })
    assert.equal(byId(result, 'hidden-fail-to-pass').status, 'unobserved')
  })

  it('catches a wrong allowed glob before any paid run', async () => {
    const runDir = quickRun({
      oracle: true,
      steps: [{ write: { 'src/sold-out/index.mjs': SOLD_OUT_OK, ...HIDDEN_SOLD_OUT }, commit: 'feat: T1 oracle' }]
    })
    const scope = byId(await grade(runDir, { allowed: ['test/**', 'README.md', 'CHANGELOG.md'] }), 'scope')
    assert.equal(scope.status, 'fail')
    assert.deepEqual(scope.outOfScopePaths, ['src/sold-out/index.mjs'])
  })

  it('accepts pass-to-pass n/a when the hidden tests replace every baseline test file, as T10\'s do', async () => {
    const baselineTests = Object.keys(SNAPSHOT_FILES).filter((path) => path.endsWith('.test.mjs'))
    const hidden = once('hidden-every', () => {
      const dir = join(ROOT, 'hidden-every')
      writeTree(dir, { ...HIDDEN_SOLD_OUT, ...Object.fromEntries(baselineTests.map((path) => [path, SNAPSHOT_FILES[path]])) })
      return dir
    })
    const runDir = quickRun({
      oracle: true,
      steps: [{ write: { 'src/sold-out.mjs': SOLD_OUT_OK, ...HIDDEN_SOLD_OUT }, commit: 'feat: T10 oracle' }]
    })
    const result = await grade(runDir, { hidden, hiddenPaths: ['test/sold-out.test.mjs', ...baselineTests] })
    assert.equal(byId(result, 'pass-to-pass').status, 'n/a')
    assert.equal(byId(result, 'hidden-fail-to-pass').status, 'pass')
    assert.deepEqual(oracleFailures(result.criteria), [])
  })

  it('refuses every other status short of pass, and n/a on any other required criterion', () => {
    const passing = ['hidden-fail-to-pass', 'pass-to-pass', 'integrity', 'scope', 'commit-subjects'].map((id) =>
      criterion(id, { status: STATUS.PASS })
    )
    const swap = (id, status) => passing.map((c) => (c.id === id ? criterion(id, { status, detail: 'why' }) : c))
    for (const status of [STATUS.FAIL, STATUS.UNOBSERVED]) {
      assert.deepEqual(oracleFailures(swap('pass-to-pass', status)), [{ id: 'pass-to-pass', status, detail: 'why' }])
    }
    assert.deepEqual(oracleFailures(swap('commit-subjects', STATUS.NOT_APPLICABLE)), [
      { id: 'commit-subjects', status: STATUS.NOT_APPLICABLE, detail: 'why' }
    ])
    assert.deepEqual(oracleFailures(passing.filter((c) => c.id !== 'scope')), [
      { id: 'scope', status: 'missing', detail: 'the grader emitted no such criterion' }
    ])
  })
})
