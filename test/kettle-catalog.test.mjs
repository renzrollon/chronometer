// Pins the kettle target scripts (spec: kettle-target, task-catalog) and the
// shipped catalog: arms/, tasks/ and phases/ (spec: arm-recipes, task-catalog,
// run-driver, run-isolation).
//
// Written before the code (task 1.6). Modules are imported inside their tests,
// so a module or catalog directory that does not exist yet fails only the tests
// that need it. It fixes these surfaces, which tasks 2.2, 2.5, 2.9 and 2.15
// must provide:
//
//   targets/kettle/strip-list.mjs   STRIP_LIST: string[] (globs, as the spec writes them)
//   targets/kettle/snapshot.mjs
//     buildBaselineSnapshot({ kettleRepo, outDir, expectedCommit = '18a56de',
//                             tag = 'demo-baseline' }) -> { commit, outDir }
//       refuses, naming both commits, when the tag resolves elsewhere; creates
//       nothing on refusal; leaves no .git and no empty directory
//     buildWiringSnapshot({ kettleRepo, baselineDir, outDir, featureCommit,
//                           oraclePaths }) -> { outDir }
//       the baseline plus each oraclePaths file read from featureCommit
//   targets/kettle/materialize.mjs
//     kettleRepoPath(env, home) -> path        KETTLE_REPO, else <home>/IdeaProjects/kettle
//     materializeTask({ manifest, kettleRepo, cacheDir }) -> { dir }
//       writes <cacheDir>/<task>/<path> for every hidden and oracle path, hash
//       verified (manifest.sha256[path], SHA-256 of the blob); a mismatch or a
//       missing checkout throws and leaves no partial output
//   bin/tasks.mjs                   (importing it must not run the CLI)
//     oracleCheck({ manifest, snapshotHash, cacheFile, run })
//       -> { passed, cached, message }; run() -> { passed, output }
//   lib/workdir.mjs                 initBaseline (see driver.test.mjs)
//   lib/catalog.mjs                 validateArm(arm, { name }) -> string[],
//                                   validateTaskDir(dir) -> string[]
//   lib/phase.mjs                   validatePhase(phase) -> { errors }
//
// task.json: { task, snapshot: 'baseline'|'wiring', commit, hidden: [path],
//              oracle: [path], sha256: { <path>: <hex> } }
// arm.json:  { name, source: { url, sha } | null, pins?, load, expectedPlugins,
//              expectedSkills, bootstrapMarker, branch?, discover, evidence,
//              steps }. discover: { <token>: { glob, lastSegment? } }.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  statSync,
  realpathSync,
  cpSync,
  rmSync,
  chmodSync
} from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const load = rel => import(new URL(rel, import.meta.url))
const rejects = (fn, expected) => assert.rejects(async () => fn(), expected)

const tmp = prefix => realpathSync(mkdtempSync(join(tmpdir(), `chrono-kc-${prefix}-`)))
const cleanup = (...dirs) => dirs.forEach(d => rmSync(d, { recursive: true, force: true }))

// --- a fixture kettle checkout ----------------------------------------------

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.com',
  GIT_COMMITTER_NAME: 'fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'
}
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV }).trim()
const show = (repo, rev, path) =>
  execFileSync('git', ['-C', repo, 'show', `${rev}:${path}`], { env: GIT_ENV, maxBuffer: 1 << 24 })
const sha256 = buf => createHash('sha256').update(buf).digest('hex')

function put(root, rel, body) {
  const target = join(root, rel)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, body)
}

/** Every path the strip list names, plus the kept paths, in the kettle tree shape. */
const BASELINE_FILES = {
  'package.json': '{"name":"kettle","type":"module"}\n',
  'CLAUDE.md': '# kettle conventions\n',
  'README.md': '# kettle\n| route | handler |\n',
  'CHANGELOG.md': '# Changelog\n',
  '.gitignore': 'node_modules\n',
  'src/router.mjs': 'export const routes = []\n',
  'src/orders.mjs': 'export const orders = []\n',
  'src/server.mjs': 'export const server = null\n',
  'src/inventory.mjs': 'export const stock = {}\n',
  'test/orders.test.mjs': "import { test } from 'node:test'\ntest('orders', () => {})\n",
  'test/legacy-csv.test.mjs': "import { test } from 'node:test'\ntest('csv', () => {})\n",
  'openspec/specs/orders/spec.md': '## Purpose\norders\n',
  'openspec/config.yaml': 'schema: spec-driven\n',
  'openspec/initial-architecture.md': '# Architecture\n',
  // The strip list: the answer key and the operator's own tooling.
  'openspec/changes/open-the-second-counter/proposal.md': 'secret plan\n',
  'openspec/changes/open-the-second-counter/specs/sold-out/spec.md': 'secret spec\n',
  'docs/second-counter-brief.md': '## Codebase Findings\nsecret\n',
  '.claude/skills/demo/SKILL.md': 'skill\n',
  '.claude/commands/do.md': 'command\n',
  '.claude/settings.json': '{}\n',
  '.claude/autonomy.json': '{}\n',
  '.claude/metrics/run.json': '{}\n',
  '.claude/testing/profile.json': '{}\n',
  'RECORDING.md': 'recording\n'
}
const STRIPPED = Object.keys(BASELINE_FILES).filter(
  p =>
    p.startsWith('openspec/changes/') ||
    p === 'docs/second-counter-brief.md' ||
    p.startsWith('.claude/') ||
    p === 'RECORDING.md'
)
const KEPT = Object.keys(BASELINE_FILES).filter(p => !STRIPPED.includes(p))

const FEATURE_CHANGES = {
  'src/router.mjs': 'export const routes = [soldOutRoutes]\n',
  'src/orders.mjs': 'export const orders = [], till = true\n',
  'src/server.mjs': 'export const server = createServer()\n',
  'src/inventory.mjs': 'export const stock = { tracked: true }\n',
  'src/sold-out/check.mjs': 'export const check = () => true\n',
  'src/routes/sold-out.mjs': 'export const soldOutRoutes = []\n',
  'src/till.mjs': 'export const till = {}\n',
  'test/sold-out.test.mjs': "import { test } from 'node:test'\ntest('sold out', () => {})\n"
}

let fixtureRoot = null
let fixture = null
function fixtureKettle() {
  if (fixture) return fixture
  fixtureRoot = tmp('kettle')
  const repo = join(fixtureRoot, 'kettle')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  for (const [path, body] of Object.entries(BASELINE_FILES)) put(repo, path, body)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'baseline')
  git(repo, 'tag', 'demo-baseline')
  const baseline = git(repo, 'rev-parse', 'demo-baseline^{commit}')
  for (const [path, body] of Object.entries(FEATURE_CHANGES)) put(repo, path, body)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'feature')
  const feature = git(repo, 'rev-parse', 'HEAD')
  fixture = { repo, baseline, feature }
  return fixture
}
after(() => {
  if (fixtureRoot) cleanup(fixtureRoot)
})

function listFiles(root, rel = '') {
  const out = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...listFiles(root, path))
    else out.push(path)
  }
  return out.sort()
}

function listDirs(root, rel = '') {
  const out = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = rel ? `${rel}/${entry.name}` : entry.name
    out.push(path, ...listDirs(root, path))
  }
  return out
}

// --- kettle half: the baseline snapshot -------------------------------------

test('the strip list names the nine paths the spec lists', async () => {
  const { STRIP_LIST } = await load('../targets/kettle/strip-list.mjs')
  assert.deepEqual([...STRIP_LIST].sort(), [
    '.claude/autonomy.json',
    '.claude/commands/**',
    '.claude/metrics/**',
    '.claude/settings.json',
    '.claude/skills/**',
    '.claude/testing/**',
    'RECORDING.md',
    'docs/second-counter-brief.md',
    'openspec/changes/open-the-second-counter/**'
  ])
})

test('every strip-list path is absent from the baseline snapshot, and empty directories with it', async () => {
  const { buildBaselineSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { repo, baseline } = fixtureKettle()
  const out = join(tmp('snap'), 'baseline')
  try {
    const built = await buildBaselineSnapshot({ kettleRepo: repo, outDir: out, expectedCommit: baseline })
    assert.equal(built.commit, baseline)
    for (const path of STRIPPED) assert.ok(!existsSync(join(out, path)), `${path} must be stripped`)
    const dirs = listDirs(out)
    assert.ok(!dirs.includes('.claude'), 'an emptied .claude/ is removed')
    assert.ok(!dirs.includes('openspec/changes'), 'an emptied openspec/changes is removed')
    assert.ok(!dirs.includes('docs'), 'an emptied docs/ is removed')
    for (const dir of dirs) assert.ok(readdirSync(join(out, dir)).length > 0, `${dir} must not be empty`)
  } finally {
    cleanup(dirname(out))
  }
})

test('kept files are byte-identical to the tag blobs', async () => {
  const { buildBaselineSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { repo, baseline } = fixtureKettle()
  const out = join(tmp('snap'), 'baseline')
  try {
    await buildBaselineSnapshot({ kettleRepo: repo, outDir: out, expectedCommit: baseline })
    const files = listFiles(out)
    assert.deepEqual(files, [...KEPT].sort(), 'exactly the kept files remain')
    const blobs = new Map(
      git(repo, 'ls-tree', '-r', 'demo-baseline')
        .split('\n')
        .map(line => {
          const [meta, path] = line.split('\t')
          return [path, meta.split(' ')[2]]
        })
    )
    for (const path of files) {
      const blob = execFileSync('git', ['-C', repo, 'hash-object', '--no-filters', '--stdin'], {
        input: readFileSync(join(out, path)),
        env: GIT_ENV
      })
        .toString()
        .trim()
      assert.equal(blob, blobs.get(path), `${path} must equal the tag blob`)
    }
  } finally {
    cleanup(dirname(out))
  }
})

test('a snapshot carries no .git and no kettle history', async () => {
  const { buildBaselineSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { repo, baseline } = fixtureKettle()
  const out = join(tmp('snap'), 'baseline')
  try {
    await buildBaselineSnapshot({ kettleRepo: repo, outDir: out, expectedCommit: baseline })
    assert.ok(!existsSync(join(out, '.git')))
    assert.ok(!listFiles(out).some(p => p.startsWith('.git/')))
  } finally {
    cleanup(dirname(out))
  }
})

test('tag drift is refused, naming both commits, and nothing is built', async () => {
  const { buildBaselineSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { repo, baseline } = fixtureKettle()
  const holder = tmp('snap')
  const out = join(holder, 'baseline')
  try {
    // The default pin is 18a56de; the fixture tag resolves elsewhere.
    await rejects(
      () => buildBaselineSnapshot({ kettleRepo: repo, outDir: out }),
      err => err.message.includes('18a56de') && err.message.includes(baseline.slice(0, 7))
    )
    assert.ok(!existsSync(out), 'a refused build leaves no output')
  } finally {
    cleanup(holder)
  }
})

test('a run cannot reach the feature commit from its work directory', async () => {
  const { buildBaselineSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { initBaseline } = await load('../lib/workdir.mjs')
  const { repo, baseline, feature } = fixtureKettle()
  const holder = tmp('snap')
  const out = join(holder, 'baseline')
  const work = tmp('work')
  try {
    await buildBaselineSnapshot({ kettleRepo: repo, outDir: out, expectedCommit: baseline })
    await initBaseline({ snapshotDir: out, workDir: work })
    const probe = spawnSync('git', ['-C', work, 'cat-file', '-e', feature], { env: GIT_ENV })
    assert.notEqual(probe.status, 0, 'git cat-file -e must fail for the feature commit')
    const own = spawnSync('git', ['-C', work, 'cat-file', '-e', 'HEAD'], { env: GIT_ENV })
    assert.equal(own.status, 0)
  } finally {
    cleanup(holder, work)
  }
})

// --- kettle half: the wiring snapshot ---------------------------------------

test('the wiring snapshot holds the slice files while router, orders and server keep baseline content', async () => {
  const { buildBaselineSnapshot, buildWiringSnapshot } = await load('../targets/kettle/snapshot.mjs')
  const { repo, baseline, feature } = fixtureKettle()
  const holder = tmp('snap')
  const baselineDir = join(holder, 'baseline')
  const wiringDir = join(holder, 'wiring')
  const oraclePaths = ['src/sold-out/check.mjs', 'src/routes/sold-out.mjs', 'src/inventory.mjs']
  try {
    await buildBaselineSnapshot({ kettleRepo: repo, outDir: baselineDir, expectedCommit: baseline })
    await buildWiringSnapshot({ kettleRepo: repo, baselineDir, outDir: wiringDir, featureCommit: feature, oraclePaths })

    for (const path of oraclePaths) {
      assert.deepEqual(readFileSync(join(wiringDir, path)), show(repo, feature, path), `${path} at feature content`)
    }
    for (const path of ['src/router.mjs', 'src/orders.mjs', 'src/server.mjs']) {
      assert.deepEqual(readFileSync(join(wiringDir, path)), show(repo, baseline, path), `${path} keeps baseline content`)
    }
    assert.ok(!existsSync(join(wiringDir, 'src/till.mjs')), 'the till is not wired in yet')
    assert.ok(!existsSync(join(wiringDir, 'test/sold-out.test.mjs')), 'hidden tests are not part of the snapshot')
    assert.deepEqual(
      readFileSync(join(wiringDir, 'package.json')),
      readFileSync(join(baselineDir, 'package.json'))
    )
  } finally {
    cleanup(holder)
  }
})

// --- kettle half: materialize -----------------------------------------------

function manifestFor({ feature }, overrides = {}) {
  const repoPaths = {
    hidden: ['test/sold-out.test.mjs'],
    oracle: ['src/sold-out/check.mjs', 'src/routes/sold-out.mjs']
  }
  const { repo } = fixtureKettle()
  const sha = {}
  for (const path of [...repoPaths.hidden, ...repoPaths.oracle]) sha[path] = sha256(show(repo, feature, path))
  return { task: 'T1', snapshot: 'baseline', commit: feature, ...repoPaths, sha256: sha, ...overrides }
}

test('materialize writes every hidden and oracle file at its path after verifying its hash', async () => {
  const { materializeTask } = await load('../targets/kettle/materialize.mjs')
  const fx = fixtureKettle()
  const cache = tmp('cache')
  try {
    const manifest = manifestFor(fx)
    const { dir } = await materializeTask({ manifest, kettleRepo: fx.repo, cacheDir: cache })
    assert.equal(dir, join(cache, 'T1'))
    for (const path of [...manifest.hidden, ...manifest.oracle]) {
      assert.deepEqual(readFileSync(join(dir, path)), show(fx.repo, fx.feature, path))
    }
    // Materializing again replaces the finished directory.
    await materializeTask({ manifest, kettleRepo: fx.repo, cacheDir: cache })
    assert.deepEqual(readdirSync(cache), ['T1'])
  } finally {
    cleanup(cache)
  }
})

test('a hash mismatch refuses to materialize, names the path and both hashes, and leaves no partial output', async () => {
  const { materializeTask } = await load('../targets/kettle/materialize.mjs')
  const fx = fixtureKettle()
  const cache = tmp('cache')
  try {
    const manifest = manifestFor(fx)
    const wrong = '0'.repeat(64)
    const target = 'src/routes/sold-out.mjs'
    const actual = manifest.sha256[target]
    manifest.sha256[target] = wrong
    await rejects(
      () => materializeTask({ manifest, kettleRepo: fx.repo, cacheDir: cache }),
      err => err.message.includes(target) && err.message.includes(wrong) && err.message.includes(actual)
    )
    assert.deepEqual(readdirSync(cache), [], 'neither the task directory nor a temporary one remains')
  } finally {
    cleanup(cache)
  }
})

test('a missing kettle checkout is reported by path, never guessed', async () => {
  const { materializeTask } = await load('../targets/kettle/materialize.mjs')
  const fx = fixtureKettle()
  const cache = tmp('cache')
  try {
    const nowhere = join(cache, 'no-such-kettle')
    await rejects(
      () => materializeTask({ manifest: manifestFor(fx), kettleRepo: nowhere, cacheDir: join(cache, 'out') }),
      err => err.message.includes(nowhere)
    )
    // A real repository that lacks the manifest's commit is also named.
    await rejects(
      () =>
        materializeTask({
          manifest: manifestFor(fx, { commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }),
          kettleRepo: fx.repo,
          cacheDir: join(cache, 'out')
        }),
      err => err.message.includes(fx.repo)
    )
    assert.ok(!existsSync(join(cache, 'out', 'T1')))
  } finally {
    cleanup(cache)
  }
})

test('KETTLE_REPO names the checkout, with the documented default', async () => {
  const { kettleRepoPath } = await load('../targets/kettle/materialize.mjs')
  assert.equal(kettleRepoPath({ KETTLE_REPO: '/somewhere/kettle' }, '/home/me'), '/somewhere/kettle')
  assert.equal(kettleRepoPath({}, '/home/me'), '/home/me/IdeaProjects/kettle')
})

// --- kettle half: oracle cache ----------------------------------------------

test('the oracle check is cached by content: unchanged hashes reuse the pass and say so', async () => {
  const { oracleCheck } = await load('../bin/tasks.mjs')
  const dir = tmp('oracle')
  try {
    const cacheFile = join(dir, 'oracle-cache.json')
    const manifest = {
      task: 'T1',
      snapshot: 'baseline',
      commit: '4a65c70',
      hidden: ['test/sold-out.test.mjs'],
      oracle: ['src/sold-out/check.mjs'],
      sha256: { 'test/sold-out.test.mjs': 'a'.repeat(64), 'src/sold-out/check.mjs': 'b'.repeat(64) }
    }
    let runs = 0
    const run = async () => {
      runs += 1
      return { passed: true, output: 'ok' }
    }

    const first = await oracleCheck({ manifest, snapshotHash: 'snap-1', cacheFile, run })
    assert.equal(first.passed, true)
    assert.equal(first.cached, false)
    assert.equal(runs, 1)

    const second = await oracleCheck({ manifest, snapshotHash: 'snap-1', cacheFile, run })
    assert.equal(second.passed, true)
    assert.equal(second.cached, true)
    assert.match(second.message, /cached|reus/i)
    assert.equal(runs, 1, 'the suite is not rerun')

    // Any manifest hash change reruns it.
    const edited = { ...manifest, sha256: { ...manifest.sha256, 'src/sold-out/check.mjs': 'c'.repeat(64) } }
    const third = await oracleCheck({ manifest: edited, snapshotHash: 'snap-1', cacheFile, run })
    assert.equal(third.cached, false)
    assert.equal(runs, 2)

    // So does a changed snapshot.
    const fourth = await oracleCheck({ manifest, snapshotHash: 'snap-2', cacheFile, run })
    assert.equal(fourth.cached, false)
    assert.equal(runs, 3)
  } finally {
    cleanup(dir)
  }
})

test('a failed oracle check is never cached as a pass', async () => {
  const { oracleCheck } = await load('../bin/tasks.mjs')
  const dir = tmp('oracle')
  try {
    const cacheFile = join(dir, 'oracle-cache.json')
    const manifest = { task: 'T2', snapshot: 'baseline', commit: '4a65c70', hidden: [], oracle: [], sha256: {} }
    let runs = 0
    const failing = async () => {
      runs += 1
      return { passed: false, output: 'not ok 1 - something' }
    }
    const first = await oracleCheck({ manifest, snapshotHash: 's', cacheFile, run: failing })
    assert.equal(first.passed, false)
    const second = await oracleCheck({ manifest, snapshotHash: 's', cacheFile, run: failing })
    assert.equal(second.passed, false)
    assert.equal(second.cached, false)
    assert.equal(runs, 2)
  } finally {
    cleanup(dir)
  }
})

// --- catalog half -----------------------------------------------------------

const ARMS = ['interlock', 'mattpocock', 'pstack', 'superpowers', 'spec-kit', 'vibe', 'plan-mode']
const EXTERNAL = {
  interlock: ['https://github.com/renzrollon/interlock', 'f7b29006eebaca82cd9e694186deef3be1562854'],
  mattpocock: ['https://github.com/mattpocock/skills', '49dd158d1076134a641b33efb035946536778336'],
  pstack: ['https://github.com/cursor/plugins', 'd457567332aa6989e753ea289f30ea2bfbc80bc0'],
  superpowers: ['https://github.com/obra/superpowers', '2ce8aa15d05bd57213e6f746f953aafb7ded7a8b'],
  'spec-kit': ['https://github.com/github/spec-kit', '74be0a63e93c7087c5b06556b7561810d8f78a45']
}
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const readArm = name => readJson(join(ROOT, 'arms', name, 'arm.json'))
const armDirs = () =>
  readdirSync(join(ROOT, 'arms'), { withFileTypes: true })
    .filter(e => e.isDirectory() && e.name !== '_shared')
    .map(e => e.name)
    .sort()

test('the catalog holds exactly the seven arms', () => {
  assert.deepEqual(armDirs(), [...ARMS].sort())
  for (const name of ARMS) {
    for (const file of ['arm.json', 'setup.sh', 'CLAUDE.append.md']) {
      assert.ok(existsSync(join(ROOT, 'arms', name, file)), `arms/${name}/${file}`)
    }
  }
  assert.ok(existsSync(join(ROOT, 'arms', '_shared', 'autonomy.md')))
})

test('every arm.json validates', async () => {
  const { validateArm } = await load('../lib/catalog.mjs')
  for (const name of ARMS) {
    const arm = readArm(name)
    assert.equal(arm.name, name)
    assert.deepEqual(validateArm(arm, { name }), [], name)
  }
})

test('the five external arms pin the full commit SHAs and URLs from the arm-recipes spec', () => {
  for (const [name, [url, sha]] of Object.entries(EXTERNAL)) {
    const { source } = readArm(name)
    assert.equal(source.url, url, `${name} url`)
    assert.equal(source.sha, sha, `${name} sha`)
    assert.match(source.sha, /^[0-9a-f]{40}$/, `${name} pins a full 40-character SHA`)
  }
})

test('vibe and plan-mode declare no source', () => {
  for (const name of ['vibe', 'plan-mode']) {
    const { source } = readArm(name)
    assert.ok(source === null || source === undefined, `${name} must be sourceless`)
  }
})

test('every repeatUntil carries a predicate, a max and a continuePrompt', () => {
  let seen = 0
  for (const name of ARMS) {
    for (const [i, step] of readArm(name).steps.entries()) {
      if (!step.repeatUntil) continue
      seen += 1
      const where = `${name} step ${i + 1}`
      const { glob, resultPattern, max, continuePrompt } = step.repeatUntil
      assert.equal([glob, resultPattern].filter(v => typeof v === 'string' && v.length > 0).length, 1, `${where}: exactly one predicate`)
      assert.ok(Number.isInteger(max) && max > 0, `${where}: max`)
      assert.ok(typeof continuePrompt === 'string' && continuePrompt.length > 0, `${where}: continuePrompt`)
    }
  }
  assert.ok(seen >= 4, 'superpowers, spec-kit and mattpocock all repeat')
})

test('every template token is declared', () => {
  const BUILT_IN = new Set(['brief', 'task', 'cfg'])
  const tokensOf = text => [...String(text ?? '').matchAll(/(?<!\$)\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(m => m[1])
  for (const name of ARMS) {
    const arm = readArm(name)
    const declared = new Set([...BUILT_IN, ...Object.keys(arm.discover ?? {})])
    const used = [
      ...arm.steps.flatMap(s => [s.prompt, s.command, s.repeatUntil?.continuePrompt]),
      arm.branch,
      ...Object.values(arm.discover ?? {}).map(d => d.glob),
      ...(arm.evidence ?? [])
    ].flatMap(tokensOf)
    for (const token of used) assert.ok(declared.has(token), `${name}: {${token}} is used but not declared`)
  }
})

test('plan-mode plans in plan mode, then implements the discovered plan file in the phase mode', () => {
  const arm = readArm('plan-mode')
  assert.equal(arm.steps[0].permissionMode, 'plan')
  assert.ok(arm.steps.slice(1).every(s => s.permissionMode === undefined), 'only the first step overrides')
  assert.match(arm.steps[1].prompt, /\{planFile\}/)
  assert.equal(arm.discover.planFile.glob, '{cfg}/plans/*.md')
  assert.ok(arm.steps[1].resume === 'last' || arm.steps[1].resume === 'continue', 'resumes the planning session')
})

test('only plan-mode steps override the permission mode', () => {
  for (const name of ARMS.filter(n => n !== 'plan-mode')) {
    for (const step of readArm(name).steps) assert.equal(step.permissionMode, undefined, name)
  }
})

test('every arm except vibe declares workflow evidence', () => {
  for (const name of ARMS) {
    const evidence = readArm(name).evidence ?? []
    if (name === 'vibe') assert.deepEqual(evidence, [], 'vibe has no workflow to prove')
    else {
      assert.ok(Array.isArray(evidence) && evidence.length > 0, `${name} declares evidence`)
      assert.ok(evidence.every(g => typeof g === 'string' && g.length > 0), `${name} evidence globs`)
    }
  }
})

test('superpowers has three steps: the brief, the plan loop and the {planFile} execution step', () => {
  const arm = readArm('superpowers')
  assert.equal(arm.branch, 'eval/{task}')
  assert.equal(arm.discover.planFile.glob, 'docs/superpowers/plans/*.md')
  assert.equal(arm.steps.length, 3)
  const [brief, plan, execute] = arm.steps
  assert.match(brief.prompt, /\{brief\}/)

  assert.equal(plan.resume, 'continue')
  assert.equal(plan.repeatUntil.glob, 'docs/superpowers/plans/*.md')
  assert.equal(plan.repeatUntil.max, 3)
  assert.equal(plan.repeatUntil.continuePrompt, 'Use your recommendation and continue.')

  assert.equal(execute.resume, 'continue')
  assert.match(execute.prompt, /\{planFile\}/)
  assert.equal(typeof execute.repeatUntil.resultPattern, 'string')
  assert.equal(execute.repeatUntil.max, 3)
  assert.equal(execute.repeatUntil.continuePrompt, 'Use your recommendation and continue.')
  assert.deepEqual(arm.evidence, ['docs/superpowers/plans/*.md'])
})

test('spec-kit pins uv 0.12.24 and runs five steps ending in a three-round converge', () => {
  const arm = readArm('spec-kit')
  assert.equal(arm.pins.uv, '0.12.24')
  assert.equal(arm.steps.length, 5)
  assert.equal(arm.steps.at(-1).repeatUntil.max, 3)
})

test('the autonomy skeleton is byte-identical across arms once the arm-specific section is removed', () => {
  const MARKER = '<!-- arm-specific -->'
  const skeleton = readFileSync(join(ROOT, 'arms', '_shared', 'autonomy.md'), 'utf8')
  const heads = new Map()
  for (const name of ARMS) {
    const text = readFileSync(join(ROOT, 'arms', name, 'CLAUDE.append.md'), 'utf8')
    assert.equal(text.split(MARKER).length, 2, `${name}: exactly one ${MARKER}`)
    heads.set(name, text.split(MARKER)[0])
  }
  const reference = heads.get('vibe')
  for (const [name, head] of heads) assert.equal(head, reference, `${name} skeleton differs`)
  assert.equal(reference.trimEnd(), skeleton.trimEnd(), 'the shared file is the one skeleton')
})

test('a null source.url makes that arm setup.sh exit non-zero and name the field', () => {
  for (const name of Object.keys(EXTERNAL)) {
    const holder = tmp('arm')
    const work = tmp('work')
    try {
      const copy = join(holder, name)
      cpSync(join(ROOT, 'arms', name), copy, { recursive: true })
      const arm = readJson(join(copy, 'arm.json'))
      arm.source.url = null
      writeFileSync(join(copy, 'arm.json'), JSON.stringify(arm, null, 2))
      const run = spawnSync('sh', [join(copy, 'setup.sh')], {
        cwd: work,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: work, CHRONOMETER_TASK: 'T1' }
      })
      assert.notEqual(run.status, 0, `${name} setup.sh must refuse a null source.url`)
      assert.match(`${run.stdout}${run.stderr}`, /source\.url/, `${name} names the missing field`)
    } finally {
      cleanup(holder, work)
    }
  }
})

test('the shipped interlock recipe loads the clone cli/, declares no marker, and pins the current releases', () => {
  const arm = readArm('interlock')
  assert.equal(arm.load.pathPrepend, 'cli', 'v1.24.0 ships its CLIs under cli/')
  assert.equal(arm.bootstrapMarker, null, 'the preflight line is hook output; expectedPlugins proves the load')
  assert.equal(arm.pins.interlock, '1.24.0')
  assert.equal(arm.pins.openspec, '2.3.0')
})

// The interlock setup.sh checks (arm-recipes: Arm-specific recipe facts). Each case builds a throwaway
// git source, points a copy of the arm at it, and runs setup with a test-written `node` first on PATH,
// so no case depends on the Node that runs the tests.

const INTERLOCK_NODE_FLOOR = 'v22.20.0'

/** A throwaway git repository holding `files` ({ path: body | { body, mode } }); returns { dir, commit }. */
function makeSource(files) {
  const dir = tmp('src')
  for (const [rel, spec] of Object.entries(files)) {
    const { body, mode } = typeof spec === 'string' ? { body: spec, mode: 0o644 } : spec
    put(dir, rel, body)
    chmodSync(join(dir, rel), mode)
  }
  git(dir, 'init', '--quiet')
  git(dir, 'add', '-A')
  git(dir, 'commit', '--quiet', '-m', 'fixture')
  return { dir, commit: git(dir, 'rev-parse', 'HEAD') }
}

const INTERLOCK_FILES = { 'cli/interlock-run': { body: '#!/bin/sh\nexit 0\n', mode: 0o755 } }

/**
 * Run the interlock arm's setup.sh against `source`, with a stub `node` that answers `--version` with
 * `nodeVersion` (an empty string prints nothing) and runs the real node for anything else. `stubs` adds
 * files to the stub directory, which comes first on PATH. `editArm` changes the arm copy before the run.
 */
function runInterlockSetup({ source, nodeVersion = INTERLOCK_NODE_FLOOR, stubs = {}, editArm = () => {} }) {
  const holder = tmp('arm')
  const work = tmp('work')
  const stubDir = tmp('stub')
  const cloneParent = tmp('clone')
  try {
    const copy = join(holder, 'interlock')
    cpSync(join(ROOT, 'arms', 'interlock'), copy, { recursive: true })
    const arm = readJson(join(copy, 'arm.json'))
    arm.source = { url: source.dir, sha: source.commit }
    editArm(arm)
    writeFileSync(join(copy, 'arm.json'), JSON.stringify(arm, null, 2))
    const versionLine = nodeVersion === '' ? ':' : `printf '%s\\n' '${nodeVersion}'`
    put(
      stubDir,
      'node',
      `#!/bin/sh\nif [ "\${1:-}" = "--version" ]; then ${versionLine}; exit 0; fi\nexec '${process.execPath}' "$@"\n`
    )
    chmodSync(join(stubDir, 'node'), 0o755)
    for (const [name, body] of Object.entries(stubs)) {
      put(stubDir, name, body)
      chmodSync(join(stubDir, name), 0o755)
    }
    const run = spawnSync('sh', [join(copy, 'setup.sh')], {
      cwd: work,
      encoding: 'utf8',
      env: {
        PATH: [stubDir, join(ROOT, 'test', 'fixtures', 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
        HOME: work,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        CHRONOMETER_ARM_DIR: join(cloneParent, 'clone'),
        CHRONOMETER_TASK: 'T1'
      }
    })
    return { status: run.status, output: `${run.stdout}${run.stderr}` }
  } finally {
    cleanup(holder, work, stubDir, cloneParent, source.dir)
  }
}

test('interlock setup passes with the executable cli/interlock-run and a Node exactly at the floor', () => {
  const run = runInterlockSetup({ source: makeSource(INTERLOCK_FILES) })
  assert.equal(run.status, 0, run.output)
})

test('interlock setup refuses a clone with no cli/interlock-run, naming the path', () => {
  const run = runInterlockSetup({ source: makeSource({ 'README.md': '# interlock\n' }) })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /cli\/interlock-run/)
})

test('interlock setup refuses a cli/interlock-run that is a directory, naming the path', () => {
  const run = runInterlockSetup({ source: makeSource({ 'cli/interlock-run/inner.sh': { body: '#!/bin/sh\n', mode: 0o755 } }) })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /cli\/interlock-run/)
})

test('interlock setup refuses an arm with no load.pathPrepend, naming the field', () => {
  const run = runInterlockSetup({
    source: makeSource(INTERLOCK_FILES),
    editArm: arm => {
      delete arm.load.pathPrepend
    }
  })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /load\.pathPrepend/)
})

test('interlock setup refuses another OpenSpec version, naming both', () => {
  const run = runInterlockSetup({
    source: makeSource(INTERLOCK_FILES),
    stubs: { openspec: '#!/bin/sh\necho 2.0.0\n' }
  })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /2\.0\.0/)
  assert.match(run.output, /2\.3\.0/)
})

test('interlock setup refuses Node 22.13.0 and names it with the 22.20.0 floor', () => {
  const run = runInterlockSetup({ source: makeSource(INTERLOCK_FILES), nodeVersion: 'v22.13.0' })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /22\.13\.0/)
  assert.match(run.output, /22\.20\.0/)
})

test('interlock setup compares Node numerically: 22.9.0 is below 22.20.0', () => {
  const run = runInterlockSetup({ source: makeSource(INTERLOCK_FILES), nodeVersion: 'v22.9.0' })
  assert.notEqual(run.status, 0, 'a string comparison would let 22.9.0 through')
  assert.match(run.output, /22\.9\.0/)
  assert.match(run.output, /22\.20\.0/)
})

test('interlock setup accepts a newer major whose minor is below the floor minor', () => {
  const run = runInterlockSetup({ source: makeSource(INTERLOCK_FILES), nodeVersion: 'v24.1.0' })
  assert.equal(run.status, 0, run.output)
})

test('interlock setup refuses a Node that prints no version, naming that', () => {
  const run = runInterlockSetup({ source: makeSource(INTERLOCK_FILES), nodeVersion: '' })
  assert.notEqual(run.status, 0)
  assert.match(run.output, /\(no version printed\)/)
})

// --- catalog half: tasks ----------------------------------------------------

const TASK_IDS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10']
const SHARED_TEST_LINE = 'tests required, node:test, no sleeping, no ports'

const SLICES = {
  T1: { globs: ['src/sold-out/**', 'src/routes/sold-out.mjs'], hidden: ['sold-out'] },
  T2: { globs: ['src/counters.mjs', 'src/tickets/**', 'src/routes/tickets.mjs'], hidden: ['tickets'] },
  T3: { globs: ['src/idempotency/**'], hidden: ['idempotency'] },
  T4: { globs: ['src/board/**', 'src/routes/board.mjs'], hidden: ['board'] },
  T5: { globs: ['src/inventory.mjs', 'src/stock/**', 'src/routes/inventory.mjs'], hidden: ['inventory'] },
  T6: { globs: ['src/reports/**', 'src/routes/reports.mjs'], hidden: ['reports'] },
  T7: { globs: ['src/webhooks/**', 'src/routes/webhooks.mjs'], hidden: ['webhooks'] },
  T8: {
    globs: ['src/loyalty/**', 'src/happy-hour/**', 'src/pricing.mjs', 'src/receipt.mjs', 'src/routes/cards.mjs'],
    hidden: ['loyalty', 'happy-hour', 'pricing', 'receipt']
  },
  T9: { globs: ['src/orders.mjs', 'src/router.mjs', 'src/server.mjs', 'src/till.mjs'], hidden: ['orders', 'router', 'till'] }
}
const ROUTE_TASKS = ['T1', 'T2', 'T4', 'T5', 'T6', 'T7', 'T8']
const FEATURE_TESTS = SLICES.T1.hidden
  .concat(SLICES.T2.hidden, SLICES.T3.hidden, SLICES.T4.hidden, SLICES.T5.hidden, SLICES.T6.hidden)
  .concat(SLICES.T7.hidden, SLICES.T8.hidden, SLICES.T9.hidden)

/** The only glob forms the catalog uses: exact, `*` within a segment, `**` across segments. */
function globMatch(glob, path) {
  const source = glob
    .split('**')
    .map(part => part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*'))
    .join('.*')
  return new RegExp(`^${source}$`).test(path)
}

const taskDir = id => join(ROOT, 'tasks', id)
const readManifest = id => readJson(join(taskDir(id), 'task.json'))
const allowedGlobs = id =>
  readFileSync(join(taskDir(id), 'allowed.txt'), 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))

test('every task dir holds its four files, the shared test line, and a hash per hidden and oracle path', async () => {
  const { validateTaskDir } = await load('../lib/catalog.mjs')
  assert.deepEqual(
    readdirSync(join(ROOT, 'tasks'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort(),
    [...TASK_IDS].sort()
  )
  for (const id of TASK_IDS) {
    for (const file of ['brief.md', 'contract.md', 'allowed.txt', 'task.json']) {
      assert.ok(existsSync(join(taskDir(id), file)), `${id}/${file}`)
    }
    const brief = readFileSync(join(taskDir(id), 'brief.md'), 'utf8')
    assert.match(brief.trimEnd(), new RegExp(`${SHARED_TEST_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.?$`), `${id} brief ends with the shared test line`)

    const manifest = readManifest(id)
    assert.equal(manifest.task, id)
    assert.match(manifest.commit, /^4a65c70/, `${id} source commit`)
    assert.equal(manifest.snapshot, id === 'T9' ? 'wiring' : 'baseline')
    assert.ok(manifest.hidden.length > 0 && manifest.oracle.length > 0, `${id} lists hidden and oracle paths`)
    const listed = [...manifest.hidden, ...manifest.oracle]
    assert.deepEqual(Object.keys(manifest.sha256).sort(), [...listed].sort(), `${id}: one hash per path, no extras`)
    for (const path of listed) assert.match(manifest.sha256[path], /^[0-9a-f]{64}$/, `${id} ${path}`)

    assert.deepEqual(await validateTaskDir(taskDir(id)), [], id)
  }
})

test('hidden test sets follow the slice table', () => {
  for (const [id, slice] of Object.entries(SLICES)) {
    assert.deepEqual(
      [...readManifest(id).hidden].sort(),
      slice.hidden.map(name => `test/${name}.test.mjs`).sort(),
      id
    )
  }
  assert.deepEqual(
    [...readManifest('T10').hidden].sort(),
    [...FEATURE_TESTS, 'legacy-csv'].map(name => `test/${name}.test.mjs`).sort(),
    'T10 holds all fourteen feature test files plus legacy-csv'
  )
})

test('oracle paths follow the slice table', () => {
  for (const [id, slice] of Object.entries(SLICES)) {
    const oracle = readManifest(id).oracle
    for (const path of oracle) assert.ok(slice.globs.some(g => globMatch(g, path)), `${id}: ${path} is outside its slice`)
    for (const glob of slice.globs) assert.ok(oracle.some(p => globMatch(glob, p)), `${id}: nothing under ${glob}`)
  }
})

test('T1-T9 oracle paths partition the T10 oracle with no overlap', () => {
  const seen = new Map()
  for (const id of TASK_IDS.slice(0, 9)) {
    for (const path of readManifest(id).oracle) {
      assert.ok(!seen.has(path), `${path} is in both ${seen.get(path)} and ${id}`)
      seen.set(path, id)
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...readManifest('T10').oracle].sort())
})

test('briefs and contracts leak neither the kettle brief sections nor a commit id', () => {
  const SRC = /\bsrc\/[A-Za-z0-9_./-]+\.mjs\b/g
  const COMMIT = /\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/
  for (const id of TASK_IDS) {
    const brief = readFileSync(join(taskDir(id), 'brief.md'), 'utf8')
    const contract = readFileSync(join(taskDir(id), 'contract.md'), 'utf8')
    for (const [label, text] of [['brief', brief], ['contract', contract]]) {
      assert.ok(!/codebase findings/i.test(text), `${id} ${label} quotes the Codebase Findings heading`)
      assert.ok(!/critical files/i.test(text), `${id} ${label} quotes the Critical Files heading`)
      assert.ok(!COMMIT.test(text), `${id} ${label} names a commit id`)
    }
    const contractPaths = new Set(contract.match(SRC) ?? [])
    for (const path of brief.match(SRC) ?? []) {
      assert.ok(contractPaths.has(path), `${id} brief names ${path}, which the contract does not list`)
    }
    assert.ok(
      readManifest(id).oracle.some(path => contract.includes(path)),
      `${id} contract names at least one module the hidden tests import`
    )
  }
})

test('allowed.txt holds the oracle globs, test/**, README and CHANGELOG, and src/router.mjs on route tasks', () => {
  for (const id of TASK_IDS) {
    const globs = allowedGlobs(id)
    for (const required of ['test/**', 'README.md', 'CHANGELOG.md']) {
      assert.ok(globs.includes(required), `${id}: ${required}`)
    }
    if (SLICES[id]) {
      for (const glob of SLICES[id].globs) assert.ok(globs.includes(glob), `${id}: ${glob}`)
    }
    if (ROUTE_TASKS.includes(id)) assert.ok(globs.includes('src/router.mjs'), `${id}: src/router.mjs`)

    // The oracle run must be in scope, or the oracle grade fails before any paid run.
    for (const path of [...readManifest(id).oracle, ...readManifest(id).hidden]) {
      assert.ok(globs.some(g => globMatch(g, path)), `${id}: ${path} is not covered by allowed.txt`)
    }
  }
})

// --- catalog half: phases ---------------------------------------------------

const PHASES = {
  'phase-0': { tasks: ['T1'], repetitions: 1 },
  'phase-1': { tasks: ['T1', 'T3', 'T5', 'T8'], repetitions: 3 },
  'phase-2': { tasks: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'], repetitions: 3 }
}
const CAPS = ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']

test('shipped phase configs ship null caps, including the wall-clock limit, and bypassPermissions', async () => {
  const { validatePhase } = await load('../lib/phase.mjs')
  for (const id of Object.keys(PHASES)) {
    const phase = readJson(join(ROOT, 'phases', `${id}.json`))
    assert.equal(phase.id, id)
    for (const cap of CAPS) assert.equal(phase[cap], null, `${id}.${cap} ships null`)
    assert.equal(phase.permissionMode, 'bypassPermissions')
    const { errors } = validatePhase(phase)
    for (const cap of CAPS) assert.ok(errors.some(e => e.includes(cap)), `${id}: the driver refuses until ${cap} is set`)
  }
})

test('the plan-mode runbook phases (docs/workflow-test-plan.md §1) validate with their caps set', async () => {
  const { validatePhase } = await load('../lib/phase.mjs')
  const shapes = {
    'plan-mode-smoke': { arms: ['plan-mode'], tasks: ['T1'], repetitions: 1 },
    // T4 is the pickup board, the catalog's one HTML page, so the comparison covers a UI task.
    'plan-mode-vs-vibe': { arms: ['vibe', 'plan-mode'], tasks: ['T1', 'T3', 'T4', 'T5', 'T8'], repetitions: 3 }
  }
  for (const [id, shape] of Object.entries(shapes)) {
    const phase = readJson(join(ROOT, 'phases', `${id}.json`))
    assert.equal(phase.id, id)
    assert.deepEqual(validatePhase(phase).errors, [], `${id} validates`)
    assert.equal(phase.model, 'claude-opus-5-5')
    assert.equal(phase.cli, '2.1.337')
    assert.equal(phase.permissionMode, 'bypassPermissions')
    assert.deepEqual(phase.arms, shape.arms)
    assert.deepEqual(phase.tasks, shape.tasks)
    assert.equal(phase.repetitions, shape.repetitions)
  }
})

test('shipped phase configs pin the model, the CLI, the auth variable and the matrix', () => {
  for (const [id, shape] of Object.entries(PHASES)) {
    const phase = readJson(join(ROOT, 'phases', `${id}.json`))
    assert.equal(phase.model, 'claude-opus-5-5')
    assert.equal(phase.cli, '2.1.337')
    assert.equal(phase.authVar, 'CLAUDE_CODE_OAUTH_TOKEN')
    assert.equal(phase.gateRepeatLimit, 3)
    assert.deepEqual([...phase.arms].sort(), [...ARMS].sort())
    assert.deepEqual(phase.tasks, shape.tasks)
    assert.equal(phase.repetitions, shape.repetitions)
  }
})

// --- catalog half: checks that need the real kettle checkout -----------------

const KETTLE = process.env.KETTLE_REPO || join(homedir(), 'IdeaProjects', 'kettle')
function kettleSkip() {
  if (!existsSync(KETTLE)) return `KETTLE_REPO absent: ${KETTLE} does not exist`
  const probe = spawnSync('git', ['-C', KETTLE, 'cat-file', '-e', '4a65c70^{commit}'])
  return probe.status === 0 ? false : `KETTLE_REPO ${KETTLE} is not a git repository containing 4a65c70`
}

test('the T10 oracle list equals the src paths changed in 4a65c70', { skip: kettleSkip() }, () => {
  const changed = execFileSync('git', ['-C', KETTLE, 'show', '--name-only', '--format=', '4a65c70', '--', 'src'], {
    encoding: 'utf8'
  })
    .split('\n')
    .filter(Boolean)
    .sort()
  assert.deepEqual([...readManifest('T10').oracle].sort(), changed)
})

test('no tracked file is byte-identical to a kettle src/ or test/ file', { skip: kettleSkip() }, () => {
  const kettleBlobs = new Map(
    execFileSync('git', ['-C', KETTLE, 'ls-tree', '-r', '4a65c70', '--', 'src', 'test'], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const [meta, path] = line.split('\t')
        return [meta.split(' ')[2], path]
      })
  )
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8'
  })
    .split('\n')
    .filter(Boolean)
    .filter(path => {
      try {
        const info = statSync(join(ROOT, path))
        return info.isFile() && info.size > 0
      } catch {
        return false
      }
    })
  if (files.length === 0) return
  const hashes = execFileSync('git', ['-C', ROOT, 'hash-object', '--no-filters', '--stdin-paths'], {
    encoding: 'utf8',
    input: files.join('\n') + '\n',
    maxBuffer: 1 << 26
  })
    .split('\n')
    .filter(Boolean)
  assert.equal(hashes.length, files.length)
  hashes.forEach((hash, i) => {
    assert.ok(!kettleBlobs.has(hash), `${files[i]} is byte-identical to kettle ${kettleBlobs.get(hash)}`)
  })
})
