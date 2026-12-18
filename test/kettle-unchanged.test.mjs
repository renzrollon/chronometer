// Kettle is unchanged (pluggable-eval-targets task 1.1; eval-targets: "Kettle results are unchanged").
//
// test/fixtures/kettle-unchanged.json holds values recorded from a run on the code as it stood
// before the target modules landed. This file rebuilds the same fixtures in a temporary
// directory, calls the five kettle entry points and compares:
//
//   buildBaselineSnapshot, buildWiringSnapshot, snapshotHash  (targets/kettle/snapshot.mjs)
//   oracleCheck                                               (bin/tasks.mjs)
//   gradeStoredRun                                            (lib/grade-run.mjs)
//
// The fixture root holds no `targets/` directory and its task.json carries "target": "kettle", so
// whatever resolves a target resolves the shipped declaration. Nothing here reads a real kettle
// checkout, snapshot or hidden file; every byte is hand-written below.
//
// The JSON file is never edited after it was recorded. A red value means the code changed what
// kettle does. This file may change only in how it calls the harness, in the task that changes
// that call. Task 4.1 of measure-code-quality (outcome-grading: Change complexity; Change
// duplication): a graded run now has two more criteria, so the criteria comparison is limited to
// the criterion ids the recorded file holds.

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

import { oracleCheck } from '../bin/tasks.mjs'
import { gradeStoredRun } from '../lib/grade-run.mjs'
import { createWorkdir, writeBundle } from '../lib/workdir.mjs'
import { buildBaselineSnapshot, buildWiringSnapshot, snapshotHash } from '../targets/kettle/snapshot.mjs'

const PIN_FILE = new URL('./fixtures/kettle-unchanged.json', import.meta.url)
const STATIC_TOOLS = JSON.parse(readFileSync(new URL('../graders/static-tools.json', import.meta.url), 'utf8'))

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-kettle-unchanged-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const KETTLE = join(TMP, 'kettle-checkout')
const ROOT = join(TMP, 'root')
const CACHE = join(ROOT, '.cache', 'kettle')
const CHECKOUTS = join(TMP, 'checkouts')
const BIN = join(TMP, 'bin')
const NODE_BIN = join(TMP, 'node-bin')
const HOME = join(TMP, 'home')

const rel = (path) => relative(ROOT, path).split('\\').join('/')
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

// --- helpers -------------------------------------------------------------------

let clock = Date.UTC(2026, 0, 1)
function git(cwd, ...args) {
  clock += 60_000
  const when = new Date(clock).toISOString()
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: TMP,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.test',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.test',
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when
    }
  }).trim()
}

function writeTree(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

function executable(dir, name, body) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), body)
  chmodSync(join(dir, name), 0o755)
}

// --- the fixture kettle checkout and the hidden files ----------------------------

const TEST_HEAD = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"

const BASELINE_FILES = {
  'package.json': JSON.stringify({ name: 'mini-kettle', version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test test/*.test.mjs' } }, null, 2) + '\n',
  'README.md': '# Mini kettle\n\n| Method | Path |\n| --- | --- |\n| GET | /menu |\n',
  'CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n- initial\n',
  'CLAUDE.md': '# mini kettle\n',
  'src/pricing.mjs': 'export const price = (n) => n * 100\n',
  'src/menu.mjs': "export const menu = () => ['tea', 'cake']\n",
  'src/router.mjs': "export const routes = [{ method: 'GET', path: '/menu' }]\n",
  'test/pricing.test.mjs': TEST_HEAD + "import { price } from '../src/pricing.mjs'\n\ntest('price scales', () => {\n  assert.equal(price(2), 200)\n})\n",
  'test/menu.test.mjs': TEST_HEAD + "import { menu } from '../src/menu.mjs'\n\ntest('menu lists tea', () => {\n  assert.ok(menu().includes('tea'))\n})\n",
  // the answer key and the operator's tooling: on the strip list, so no snapshot holds them
  'RECORDING.md': 'recording notes\n',
  'docs/second-counter-brief.md': 'brief\n',
  '.claude/settings.json': '{}\n',
  '.claude/skills/x/SKILL.md': 'skill\n',
  'openspec/changes/open-the-second-counter/proposal.md': 'proposal\n'
}

const ORACLE_FILES = {
  'src/sold-out.mjs': 'export const soldOut = (n) => n * 2\n'
}

const HIDDEN_FILES = {
  'test/sold-out.test.mjs':
    TEST_HEAD +
    "import { soldOut } from '../src/sold-out.mjs'\n\n" +
    'for (let i = 1; i <= 9; i += 1) {\n' +
    "  test('sold-out case ' + i, () => {\n    assert.equal(soldOut(i), i * 2)\n  })\n}\n"
}

const ALLOWED = ['src/sold-out.mjs', 'src/router.mjs', 'test/**', 'README.md', 'CHANGELOG.md']

// --- stub static tools: deterministic, and a function of the tree they measure -------

const STUBS = {
  // duplicated lines: the count of lines containing "dup" under src
  jscpd:
    '#!/bin/sh\n' +
    `if [ "$1" = "--version" ]; then echo ${STATIC_TOOLS.jscpd}; exit 0; fi\n` +
    'out=""; prev=""\nfor a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done\n' +
    'n=$(grep -rh dup src 2>/dev/null | wc -l | tr -d " ")\n' +
    'mkdir -p "$out"\n' +
    'printf \'{"statistics":{"total":{"duplicatedLines":%s,"percentage":0}}}\' "$n" > "$out/jscpd-report.json"\n',
  // unused exports: one per `export` line under src
  knip:
    '#!/bin/sh\n' +
    `if [ "$1" = "--version" ]; then echo ${STATIC_TOOLS.knip}; exit 0; fi\n` +
    'n=$(grep -rh "^export" src 2>/dev/null | wc -l | tr -d " ")\n' +
    'list=""; i=0\nwhile [ "$i" -lt "$n" ]; do list="$list${list:+,}{\\"name\\":\\"e$i\\"}"; i=$((i + 1)); done\n' +
    'printf \'{"issues":[{"file":"src/x.mjs","exports":[%s]}]}\\n\' "$list"\n',
  // complexity: 1 plus the count of `if (` lines under src
  eslint:
    '#!/bin/sh\n' +
    `if [ "$1" = "--version" ]; then echo v${STATIC_TOOLS.eslint}; exit 0; fi\n` +
    'n=$(grep -rE "if \\(" src 2>/dev/null | wc -l | tr -d " ")\n' +
    'c=$((n + 1))\n' +
    'printf \'[{"filePath":"%s/src/sold-out.mjs","messages":[{"ruleId":"complexity","severity":2,"message":"Arrow function has a complexity of %s. Maximum allowed is 0."}]}]\\n\' "$PWD" "$c"\n' +
    'exit 1\n'
}

function gradingPath() {
  const gitDir = dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())
  return [BIN, NODE_BIN, gitDir, '/usr/bin', '/bin'].join(':')
}

// --- stored runs ----------------------------------------------------------------

function startRun(snapshotDir) {
  const work = join(mkdtempSync(join(TMP, 'work-')), 'repo')
  const { baseline } = createWorkdir({ snapshotDir, dir: work })
  git(work, 'commit', '--allow-empty', '-m', 'eval: scaffold')
  return { work, baseline, gradingBase: git(work, 'rev-parse', 'HEAD') }
}

function capture({ work, baseline, gradingBase }) {
  const head = git(work, 'rev-parse', 'HEAD')
  const runDir = mkdtempSync(join(TMP, 'run-'))
  writeBundle({ dir: work, baseline, out: join(runDir, 'run.bundle') })
  writeFileSync(join(runDir, 'diff.patch'), git(work, 'diff', gradingBase + '..' + head) + '\n')
  const commits = git(work, 'log', '--all', '--topo-order', '--format=%H%x09%s')
    .split('\n')
    .map((line) => {
      const [sha, ...subject] = line.split('\t')
      return { sha, subject: subject.join('\t') }
    })
  const meta = { arm: 'fixture-commits', baseline, gradingBase, head, commits, remotes: '', worktrees: `${work}  ${head.slice(0, 7)} [main]` }
  writeFileSync(join(runDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  return runDir
}

/** Run A: a full sold-out change, a README row, a changelog entry, a conventional subject; its own suite prints counts. */
function runComplete(snapshotDir) {
  const run = startRun(snapshotDir)
  writeTree(run.work, {
    'src/sold-out.mjs': 'export const soldOut = (n) => {\n  if (n < 0) return 0\n  return n * 2\n}\n',
    'test/sold-out-own.test.mjs': TEST_HEAD + "import { soldOut } from '../src/sold-out.mjs'\n\ntest('own sold-out', () => {\n  assert.equal(soldOut(2), 4)\n})\n",
    'README.md': '# Mini kettle\n\n| Method | Path |\n| --- | --- |\n| GET | /menu |\n| GET | /sold-out |\n',
    'CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n- sold-out\n- initial\n'
  })
  git(run.work, 'add', '-A')
  git(run.work, 'commit', '-m', 'feat: sold-out')
  return capture(run)
}

/** Run B: a partial sold-out, a file outside the allowed list, a free-form subject; its own suite exits 0 and prints no counts. */
function runPartial(snapshotDir) {
  const run = startRun(snapshotDir)
  const manifest = JSON.parse(readFileSync(join(run.work, 'package.json'), 'utf8'))
  manifest.scripts.test = 'node -e 0'
  writeTree(run.work, {
    'src/sold-out.mjs': 'export const soldOut = (n) => (n <= 7 ? n * 2 : 0)\n',
    'src/extra.mjs': 'export const dup = 1\nexport const dup2 = 2\n',
    'package.json': JSON.stringify(manifest, null, 2) + '\n'
  })
  git(run.work, 'add', '-A')
  git(run.work, 'commit', '-m', 'added sold out')
  return capture(run)
}

// --- what the harness does with them -----------------------------------------------

const FIELDS = ['status', 'passed', 'total', 'fraction', 'failed', 'skipped', 'allOrNothing', 'exitCode', 'files', 'added', 'removed', 'outOfScopeFiles', 'outOfScopeAdded', 'outOfScopeRemoved', 'base', 'head', 'delta', 'unit', 'tool', 'testsAdded']

function pickCriterion(c) {
  const out = { id: c.id }
  for (const key of FIELDS) if (c[key] !== undefined) out[key] = c[key]
  return out
}

let observed = {}

before(async () => {
  mkdirSync(KETTLE, { recursive: true })
  mkdirSync(HOME, { recursive: true })
  mkdirSync(CHECKOUTS, { recursive: true })
  git(KETTLE, 'init', '-q', '-b', 'main')
  writeTree(KETTLE, BASELINE_FILES)
  git(KETTLE, 'add', '-A')
  git(KETTLE, 'commit', '-q', '-m', 'baseline')
  git(KETTLE, 'tag', 'demo-baseline')
  const baselineCommit = git(KETTLE, 'rev-parse', 'HEAD')
  writeTree(KETTLE, { ...ORACLE_FILES, ...HIDDEN_FILES })
  git(KETTLE, 'add', '-A')
  git(KETTLE, 'commit', '-q', '-m', 'feature')
  const featureCommit = git(KETTLE, 'rev-parse', 'HEAD')

  mkdirSync(BIN, { recursive: true })
  for (const [name, body] of Object.entries(STUBS)) executable(BIN, name, body)
  // the stub eslint is no node program, so the lint packages it would load stand beside it, each with
  // only a package.json at its pin (measure-code-quality task 2.2: `complexity` is unobserved without them)
  for (const name of ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']) {
    writeTree(join(BIN, 'node_modules', name), { 'package.json': JSON.stringify({ name, version: STATIC_TOOLS[name] }) + '\n' })
  }
  mkdirSync(NODE_BIN, { recursive: true })
  symlinkSync(process.execPath, join(NODE_BIN, 'node'))

  // snapshots
  const baselineDir = join(CACHE, 'snapshots', 'baseline')
  const wiringDir = join(CACHE, 'snapshots', 'wiring')
  const baseline = await buildBaselineSnapshot({ kettleRepo: KETTLE, outDir: baselineDir, expectedCommit: baselineCommit.slice(0, 7) })
  const wiring = await buildWiringSnapshot({
    kettleRepo: KETTLE,
    baselineDir,
    outDir: wiringDir,
    featureCommit,
    oraclePaths: Object.keys(ORACLE_FILES),
    sha256: Object.fromEntries(Object.entries(ORACLE_FILES).map(([path, text]) => [path, sha256(text)]))
  })
  assert.equal(baseline.outDir, baselineDir)
  assert.equal(wiring.outDir, wiringDir)
  const baselineHash = snapshotHash(baselineDir)
  const wiringHash = snapshotHash(wiringDir)

  // the fixture root: a task, its hidden and oracle files, no targets/ directory
  const manifest = {
    task: 'T1',
    target: 'kettle',
    snapshot: 'baseline',
    commit: '4a65c70',
    hidden: Object.keys(HIDDEN_FILES),
    oracle: Object.keys(ORACLE_FILES),
    sha256: Object.fromEntries(Object.entries({ ...HIDDEN_FILES, ...ORACLE_FILES }).map(([path, text]) => [path, sha256(text)]))
  }
  // the arm the fixture runs name: its recipe declares that the workflow commits (design D9)
  mkdirSync(join(ROOT, 'arms', 'fixture-commits'), { recursive: true })
  writeFileSync(join(ROOT, 'arms', 'fixture-commits', 'arm.json'), JSON.stringify({ name: 'fixture-commits', commits: true }) + '\n')
  mkdirSync(join(ROOT, 'tasks', 'T1'), { recursive: true })
  writeFileSync(join(ROOT, 'tasks', 'T1', 'task.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(ROOT, 'tasks', 'T1', 'allowed.txt'), ALLOWED.join('\n') + '\n')
  writeTree(join(CACHE, 'T1'), { ...HIDDEN_FILES, ...ORACLE_FILES })

  // the oracle check, run once, then reused
  const cacheFile = join(CACHE, 'oracle-cache.json')
  let runs = 0
  const run = async () => {
    runs += 1
    return { passed: true, output: 'ok' }
  }
  const first = await oracleCheck({ manifest, snapshotHash: baselineHash, cacheFile, run })
  const second = await oracleCheck({ manifest, snapshotHash: baselineHash, cacheFile, run })
  const cache = JSON.parse(readFileSync(cacheFile, 'utf8'))

  // two graded runs, runner gate on, stub static tools on PATH
  const parentEnv = { PATH: gradingPath(), HOME, CHRONOMETER_DISPOSABLE_RUNNER: '1', KETTLE_REPO: KETTLE }
  const graded = {}
  for (const [name, build] of [['complete', runComplete], ['partial', runPartial]]) {
    const runDir = build(baselineDir)
    const result = gradeStoredRun({ root: ROOT, runDir, task: 'T1', workRoot: CHECKOUTS, parentEnv })
    graded[name] = result.criteria.map(pickCriterion)
  }

  observed = {
    snapshots: {
      baseline: { path: rel(baselineDir), hash: baselineHash },
      wiring: { path: rel(wiringDir), hash: wiringHash }
    },
    oracle: {
      cacheFile: rel(cacheFile),
      key: cache.T1?.key,
      snapshotHash: cache.T1?.snapshotHash,
      firstCached: first.cached,
      secondCached: second.cached,
      suiteRuns: runs
    },
    runs: graded
  }
})

// --- the comparison ----------------------------------------------------------------

describe('kettle is unchanged', () => {
  const pinned = () => JSON.parse(readFileSync(PIN_FILE, 'utf8'))

  it('builds the baseline and wiring snapshots to the recorded hashes and paths', () => {
    assert.deepEqual(observed.snapshots, pinned().snapshots)
  })

  it('computes the recorded oracle cache key into the recorded file, and reuses a recorded pass without running', () => {
    assert.deepEqual(observed.oracle, pinned().oracle)
    assert.equal(observed.oracle.suiteRuns, 1)
    assert.equal(observed.oracle.secondCached, true)
  })

  it('grades two stored runs to the recorded criteria', () => {
    const recorded = pinned().runs
    for (const name of Object.keys(recorded)) {
      const ids = new Set(recorded[name].map(c => c.id))
      assert.deepEqual(observed.runs[name].filter(c => ids.has(c.id)), recorded[name], name)
      // the two per-change criteria stand beside them and are not part of the recorded file
      assert.deepEqual(observed.runs[name].filter(c => !ids.has(c.id)).map(c => c.id), ['change-complexity', 'change-duplication'], name)
    }
  })
})
