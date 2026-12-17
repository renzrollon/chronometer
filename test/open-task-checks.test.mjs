// The checks of an open task's tests themselves. Spec: task-catalog (Open tasks are tested through
// existing entry points; Entry files are loaded inside a test; Behaviours are declared; Replaced
// baseline files carry no behaviour id; No behaviour is met at the start; A second answer proves the
// tests are fair; Oracle check; The precheck compares the contract with the imports). Design 3, 4, 5.
//
// A throwaway target repository as test/task-commands.test.mjs builds one: project directory `app`,
// the node-test runner and a stub install. Its tasks are `fx-open` (an open task that names
// `fx-alt` as its second answer) and `fx-alt`, which solves the same thing in another way. Nothing
// here reads kettle or griddle, runs vitest or a package manager.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { main as targetsMain } from '../bin/targets.mjs'
import { alternateIdentity, behaviourProblems, main, oracleCacheFile, oracleCheck } from '../bin/tasks.mjs'
import { checkOracles } from '../bin/run.mjs'
import { checkContract, entryImportProblems, readImportStyles, readImports } from '../lib/hidden-imports.mjs'
import { loadTargets } from '../lib/targets.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-open-checks-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const sha256 = text => createHash('sha256').update(text).digest('hex')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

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

const INSTALL = "const fs = require('node:fs'); fs.mkdirSync('node_modules', { recursive: true }); fs.writeFileSync('node_modules/mode.txt', 'stub')"

const BASELINE_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basename } from 'node:path'
test('the baseline test runs in the project directory', () => assert.equal(basename(process.cwd()), 'app'))
`
const FAILING_BASELINE_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
test('a baseline test that already fails', () => assert.equal(1, 2))
`
const SOURCE_BASE = "export function handle() {\n  return { status: 404, body: 'not found' }\n}\n"

/** An answer to the task: the warning route and a refusal of a bad restock, with its own wording and status. */
const answer = ({ warning, refusal }) => `export function handle(path) {
  if (path === '/warn') return { status: 200, body: ${JSON.stringify(warning)} }
  if (path.startsWith('/restock')) return { status: ${refusal}, body: 'refused' }
  return { status: 404, body: 'not found' }
}
`
const ANSWER_A = answer({ warning: 'low stock', refusal: 400 })
const ANSWER_B = answer({ warning: 'LOW STOCK', refusal: 422 })

/** The hidden file, tolerant of both answers; the app is loaded inside each test with a literal path. */
const HIDDEN_TEST = `import { test } from 'node:test'
import assert from 'node:assert/strict'
// B1: the brief says the till warns
test('B1: the warning route answers 200', async () => {
  const { handle } = await import('../src/app.mjs')
  assert.equal(handle('/warn').status, 200)
})
// B2: the brief says what the warning is about; found by meaning, not by its wording
test('B2: the warning speaks of low stock', async () => {
  const { handle } = await import('../src/app.mjs')
  assert.match(handle('/warn').body, /low/i)
})
// B3: any refusal status will do
test('B3: a nonsense delivery is refused', async () => {
  const { handle } = await import('../src/app.mjs')
  const { status } = handle('/restock?grams=abc')
  assert.ok(status >= 400 && status < 500 && status !== 404, String(status))
})
`
const STRICT_HIDDEN_TEST = `${HIDDEN_TEST}test('B2: the warning is exactly "low stock"', async () => {
  const { handle } = await import('../src/app.mjs')
  assert.equal(handle('/warn').body, 'low stock')
})
`
const BEHAVIOURS = { B1: 'stated', B2: 'stated', B3: 'implied' }

const HIDDEN = 'app/test/open-warn.test.mjs'
const ALT_HIDDEN = 'app/test/alt-warn.test.mjs'
const ORACLE = 'app/src/app.mjs'
const ENTRY_FILE = 'app/src/routes/low.mjs'

/**
 * A harness root with the fixture target, an open task `fx-open` and its second answer `fx-alt`, and
 * a checkout whose two answer commits both start from the base commit.
 */
function fixture({
  hiddenTest = HIDDEN_TEST,
  oracleText = ANSWER_A,
  altText = ANSWER_B,
  behaviours = BEHAVIOURS,
  entry = [],
  baselineTest = BASELINE_TEST,
  alternate = 'fx-alt'
} = {}) {
  const repo = join(mkdtempSync(join(TMP, 'repo-')), 'checkout')
  const root = mkdtempSync(join(TMP, 'root-'))
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  write(join(repo, 'app', 'lock.json'), '{}\n')
  write(join(repo, 'app', 'package.json'), `${JSON.stringify({ name: 'fixture-app', private: true, scripts: { test: 'node --test' } }, null, 2)}\n`)
  write(join(repo, 'app', 'src', 'app.mjs'), SOURCE_BASE)
  write(join(repo, 'app', 'test', 'a.test.mjs'), baselineTest)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'base')
  const base = git(repo, 'rev-parse', 'HEAD')

  write(join(repo, ORACLE), oracleText)
  write(join(repo, ENTRY_FILE), 'export const GET = () => 1\n')
  write(join(repo, HIDDEN), hiddenTest)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'open answer')
  const openCommit = git(repo, 'rev-parse', 'HEAD')

  git(repo, 'checkout', '-q', '--detach', base)
  write(join(repo, ORACLE), altText)
  write(join(repo, ALT_HIDDEN), HIDDEN_TEST)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'second answer')
  const altCommit = git(repo, 'rev-parse', 'HEAD')

  const declaration = {
    name: 'fixture',
    repo: { env: 'FIXTURE_REPO', default: join(repo, 'unused') },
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
    briefLine: 'fixture',
    checkCommit: base
  }
  write(join(root, 'targets', 'fixture', 'target.json'), `${JSON.stringify(declaration, null, 2)}\n`)

  const manifests = {
    'fx-open': {
      task: 'fx-open',
      target: 'fixture',
      style: 'open',
      base,
      commit: openCommit,
      ...(alternate ? { alternate } : {}),
      behaviours,
      entry,
      hidden: [HIDDEN],
      oracle: [ORACLE],
      sha256: { [HIDDEN]: sha256(hiddenTest), [ORACLE]: sha256(oracleText) }
    },
    'fx-alt': {
      task: 'fx-alt',
      target: 'fixture',
      base,
      commit: altCommit,
      hidden: [ALT_HIDDEN],
      oracle: [ORACLE],
      sha256: { [ALT_HIDDEN]: sha256(HIDDEN_TEST), [ORACLE]: sha256(altText) }
    }
  }
  for (const [task, manifest] of Object.entries(manifests)) {
    if (!manifest.entry?.length) delete manifest.entry
    write(join(root, 'tasks', task, 'task.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    write(join(root, 'tasks', task, 'allowed.txt'), 'app/src/**\napp/test/**\n')
    write(join(root, 'tasks', task, 'brief.md'), 'Make it warn.\n\nfixture\n')
    write(join(root, 'tasks', task, 'contract.md'), '- `GET /warn` is the warning\n')
  }

  const env = { PATH: process.env.PATH, HOME: TMP, FIXTURE_REPO: repo }
  const out = []
  const err = []
  const run = (...argv) => main(argv, { env, root, log: line => out.push(line), error: line => err.push(line) })
  const install = (...argv) => targetsMain(argv, { env, root, log: line => out.push(line), error: line => err.push(line) })
  const text = () => [...out, ...err].join('\n')
  const clear = () => {
    out.length = 0
    err.length = 0
  }
  return { repo, root, env, base, openCommit, altCommit, run, install, out, err, text, clear, target: () => loadTargets(root).fixture }
}

/** Run a command once to build the snapshot, place the dependency entry, run it again. */
async function twice(f, command, task) {
  await f.run(command, task)
  assert.equal(await f.install('install', 'fixture', '--task', task), 0, f.text())
  f.clear()
  return f.run(command, task)
}

describe('the import reader of an open task', () => {
  test('readImportStyles tells static, literal dynamic and non-literal imports apart', () => {
    const text = [
      "import { a } from './x.js'",
      "import type { T } from './t'",
      "import './side'",
      "export { g } from './g'",
      "const y = await import('./y')",
      'const z = await import(`./z`)',
      'await import(`./dir/${name}`)',
      'await import(path)',
      "await import(new URL('./w.mjs', import.meta.url))",
      "// await import(other)",
      "import { test } from 'node:test'"
    ].join('\n')
    assert.deepEqual(readImportStyles(text), { static: ['./x.js', './g', './side'], dynamic: ['./y', './z'], nonLiteral: 3 })
  })

  test('a static import of an entry file is a problem that names the file, a literal dynamic one is not', () => {
    const held = path => path === 'app/src/app.mjs'
    const entry = [ENTRY_FILE]
    const staticText = "import { GET } from '../src/routes/low.mjs'\nimport { test } from 'node:test'\ntest('B1: x', () => GET())\n"
    const [problem, ...rest] = entryImportProblems({ task: 'fx-open', file: HIDDEN, text: staticText, entry, held })
    assert.deepEqual(rest, [])
    assert.match(problem, /^fx-open: /)
    assert.ok(problem.includes(ENTRY_FILE), problem)
    assert.match(problem, /loaded inside a test/)
    // the same file, found by a specifier with another extension
    assert.equal(entryImportProblems({ task: 'fx-open', file: HIDDEN, text: staticText.replace('.mjs', ''), entry, held }).length, 1)
    const dynamicText = "import { test } from 'node:test'\ntest('B1: x', async () => { const { GET } = await import('../src/routes/low.mjs'); GET() })\n"
    assert.deepEqual(entryImportProblems({ task: 'fx-open', file: HIDDEN, text: dynamicText, entry, held }), [])
  })

  test('a dynamic import whose path is not a literal is a problem of its own', () => {
    const text = "test('B1: x', async () => { await import(`../src/${name}.mjs`) })\n"
    const [problem, ...rest] = entryImportProblems({ task: 'fx-open', file: HIDDEN, text, entry: [], held: () => false })
    assert.deepEqual(rest, [])
    assert.match(problem, /fx-open: .*not a literal/)
  })

  test('for an open task the contract counts as empty, entry files are exempt by path and by name', () => {
    const held = path => path === 'app/src/app.mjs'
    const common = {
      task: 'fx-open',
      contract: 'app/src/invented.mjs and invent are named here, and the task ignores them',
      held,
      readHeld: () => 'export function handle() {}\n',
      inSource: path => path.startsWith('app/src/'),
      inTests: () => false,
      open: true,
      entry: [ENTRY_FILE]
    }
    const imports = [
      { file: HIDDEN, specifier: '../src/routes/low.mjs', names: ['GET'] },
      { file: HIDDEN, specifier: '../src/app.mjs', names: ['handle'] }
    ]
    assert.deepEqual(checkContract({ ...common, imports }), [])
    const invented = checkContract({ ...common, imports: [{ file: HIDDEN, specifier: '../src/invented.mjs', names: ['invent'] }] })
    assert.equal(invented.length, 1)
    assert.match(invented[0], /^fx-open: .*app\/src\/invented\.mjs/)
    const unexported = checkContract({ ...common, imports: [{ file: HIDDEN, specifier: '../src/app.mjs', names: ['handle', 'extra'] }] })
    assert.equal(unexported.length, 1)
    assert.match(unexported[0], /extra/)
    // the same imports against a detailed task's contract that names them
    assert.deepEqual(checkContract({ ...common, open: false, entry: [], imports: [{ file: HIDDEN, specifier: '../src/invented.mjs', names: ['invent'] }] }), [])
  })

  // task-catalog "Open tasks are tested through existing entry points": anything else fails, wherever it is.
  test('an open task\'s import the snapshot lacks fails outside the source paths too; a helper under the test paths does not', () => {
    const common = {
      task: 'fx-open',
      contract: '',
      held: () => false,
      readHeld: () => null,
      inSource: path => path.startsWith('app/src/'),
      inTests: path => path.startsWith('app/test/'),
      open: true,
      entry: []
    }
    const outside = checkContract({ ...common, imports: [{ file: HIDDEN, specifier: '../lib/made.mjs', names: ['made'] }] })
    assert.equal(outside.length, 1, outside.join('\n'))
    assert.match(outside[0], /^fx-open: .*imports app\/lib\/made\.mjs, which the snapshot does not hold/)
    assert.deepEqual(checkContract({ ...common, imports: [{ file: HIDDEN, specifier: './helpers/fake.mjs', names: ['fake'] }] }), [])
    // a detailed task still asks its contract only for modules under the source paths
    assert.deepEqual(checkContract({ ...common, open: false, imports: [{ file: HIDDEN, specifier: '../lib/made.mjs', names: ['made'] }] }), [])
  })

  test('a backtick literal with no substitution is read as an import and checked', () => {
    const text = "test('B1: x', async () => { await import(`../src/made.mjs`); require(`../src/also.mjs`); vi.mock(`../src/mocked.mjs`) })\n"
    assert.deepEqual(readImports(text).map(item => item.specifier), ['../src/made.mjs', '../src/also.mjs', '../src/mocked.mjs'])
    const imports = readImports(text).map(item => ({ ...item, file: HIDDEN }))
    const problems = checkContract({ task: 'fx-open', contract: '', imports, held: () => false, readHeld: () => null, inSource: () => true, inTests: () => false, open: true, entry: [] })
    assert.equal(problems.length, 3, problems.join('\n'))
    assert.ok(problems[0].includes('app/src/made.mjs'), problems[0])
  })

  test('a held module that cannot be read is a problem of its own, not a module that exports nothing', () => {
    const problems = checkContract({
      task: 'fx-1',
      contract: '`known`',
      imports: [{ file: HIDDEN, specifier: '../src/app.mjs', names: ['known'] }],
      held: () => true,
      readHeld: () => null,
      inSource: () => true,
      inTests: () => false
    })
    assert.equal(problems.length, 1, problems.join('\n'))
    assert.match(problems[0], /^fx-1: app\/src\/app\.mjs, which .* is held by the snapshot but could not be read/)
  })
})

describe('precheck of an open task: the tests themselves', () => {
  test('tests that carry every id, meet none at the start and import only what the snapshot holds pass, with no test text printed', async () => {
    const f = fixture()
    assert.equal(await twice(f, 'precheck', 'fx-open'), 0, f.text())
    assert.ok(f.out.includes('fx-open: precheck: 3 of 3 hidden tests fail without the oracle files'), f.text())
    assert.ok(f.out.some(line => /3 behaviours declared, each tested and none met/.test(line)), f.text())
    assert.doesNotMatch(f.text(), /the warning route answers|a nonsense delivery/)
  })

  test('the contract is not read: an open task whose contract names nothing passes, and one that names a module does not need it', async () => {
    const f = fixture()
    write(join(f.root, 'tasks', 'fx-open', 'contract.md'), '- nothing\n')
    assert.equal(await twice(f, 'precheck', 'fx-open'), 0, f.text())
  })

  test('a test that needs an invented module fails and names the task and the path', async () => {
    const invented = `${HIDDEN_TEST}test('B3: the crossing', async () => {\n  const { crossing } = await import('../src/stock/crossings.mjs')\n  assert.ok(crossing())\n})\n`
    const f = fixture({ hiddenTest: invented })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 1)
    assert.match(f.text(), /fx-open: .*app\/src\/stock\/crossings\.mjs/)
  })

  test('an entry file loaded by a literal dynamic import asks for neither its path nor a name', async () => {
    const hidden = `${HIDDEN_TEST}test('B3: the route file', async () => {\n  const { GET } = await import('../src/routes/low.mjs')\n  assert.equal(typeof GET, 'function')\n})\n`
    const f = fixture({ hiddenTest: hidden, entry: [ENTRY_FILE] })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 0, f.text())
    // without the entry listing the same file is an invented module
    const unlisted = fixture({ hiddenTest: hidden })
    assert.equal(await twice(unlisted, 'precheck', 'fx-open'), 1)
    assert.match(unlisted.text(), /app\/src\/routes\/low\.mjs/)
  })

  test('a static import of an entry file fails and says such a file is loaded inside a test', async () => {
    const hidden = `import { GET } from '../src/routes/low.mjs'\n${HIDDEN_TEST}test('B3: the route file', () => assert.equal(typeof GET, 'function'))\n`
    const f = fixture({ hiddenTest: hidden, entry: [ENTRY_FILE] })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 1)
    assert.match(f.text(), new RegExp(`fx-open: .*${ENTRY_FILE.replaceAll('.', '\\.')}.*loaded inside a test`))
  })

  test('a dynamic import with a path that is not a literal fails', async () => {
    const hidden = `${HIDDEN_TEST}test('B3: any module', async () => {\n  const name = 'app'\n  await import(\`../src/\${name}.mjs\`)\n})\n`
    const f = fixture({ hiddenTest: hidden })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 1)
    assert.match(f.text(), /fx-open: .*not a literal/)
  })

  test('a behaviour no test carries is named, as is a test whose id is not declared and a test without one', async () => {
    const f = fixture({ behaviours: { ...BEHAVIOURS, B4: 'implied' } })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 1)
    assert.match(f.text(), /fx-open: no hidden test carries B4/)

    const stray = `${HIDDEN_TEST}test('B9: a stray id', async () => {\n  assert.equal(1, 2)\n})\ntest('a test without an id', async () => {\n  assert.equal(1, 2)\n})\ntest('B1: and B2: together', async () => {\n  assert.equal(1, 2)\n})\n`
    const g = fixture({ hiddenTest: stray })
    assert.equal(await twice(g, 'precheck', 'fx-open'), 1)
    assert.match(g.text(), /fx-open: hidden tests carry B9, which task\.json does not declare/)
    assert.match(g.text(), /fx-open: 2 hidden tests carry no single behaviour id/)
    assert.doesNotMatch(g.text(), /a stray id|a test without an id/)
  })

  test('a behaviour already met on the snapshot is named, with no test text', async () => {
    const free = `${HIDDEN_TEST.slice(0, HIDDEN_TEST.indexOf('// B3:'))}test('B3: the till answers something', async () => {\n  const { handle } = await import('../src/app.mjs')\n  assert.equal(typeof handle('/x').status, 'number')\n})\n`
    const f = fixture({ hiddenTest: free })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 1)
    assert.match(f.text(), /fx-open: B3 already met on the snapshot/)
    assert.doesNotMatch(f.text(), /the till answers something/)
  })

  test('a behaviour with one failing test of two is not met, and one free test of two does not make it met', async () => {
    const two = `${HIDDEN_TEST}test('B3: and the answer is a number', async () => {\n  const { handle } = await import('../src/app.mjs')\n  assert.equal(typeof handle('/x').status, 'number')\n})\n`
    const f = fixture({ hiddenTest: two })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 0, f.text())
  })

  test('a task of planted bugs fails when the snapshot\'s own suite has a failing test, and passes when it is green', async () => {
    const bugs = { B1: 'reported', B2: 'reported', B3: 'unreported' }
    const red = fixture({ behaviours: bugs, baselineTest: FAILING_BASELINE_TEST })
    assert.equal(await twice(red, 'precheck', 'fx-open'), 1)
    assert.match(red.text(), /fx-open: precheck FAILED: 1 of 1 tests of the snapshot fail/)
    assert.doesNotMatch(red.text(), /a baseline test that already fails/)

    const green = fixture({ behaviours: bugs })
    assert.equal(await twice(green, 'precheck', 'fx-open'), 0, green.text())
    assert.ok(green.out.some(line => /all 1 tests of the snapshot pass/.test(line)), green.text())
  })

  test('a task of the other pair does not run the snapshot\'s own suite', async () => {
    const f = fixture({ baselineTest: FAILING_BASELINE_TEST })
    assert.equal(await twice(f, 'precheck', 'fx-open'), 0, f.text())
    assert.ok(!f.out.some(line => /of the snapshot/.test(line)), f.text())
  })

  test('a detailed task is checked as it was, by its contract', async () => {
    const f = fixture()
    assert.equal(await twice(f, 'precheck', 'fx-alt'), 0, f.text())
    assert.ok(f.out.some(line => /contract\.md names every module/.test(line)), f.text())
  })
})

describe('behaviourProblems: a replaced baseline file', () => {
  const snapshotDir = mkdtempSync(join(TMP, 'snapshot-'))
  write(join(snapshotDir, 'hub', 'test', 'migrations.test.ts'), 'x\n')
  const manifest = { task: 'fx-open', hidden: ['hub/test/migrations.test.ts', 'hub/test/open.test.ts'], behaviours: { B1: 'stated', B2: 'implied' } }

  test('a runner that cannot tell files apart refuses it and names the file', () => {
    const { problems } = behaviourProblems({
      task: 'fx-open',
      manifest,
      target: { runner: 'node-test', projectDir: 'hub' },
      snapshotDir,
      tests: [{ name: 'B1: x', passed: false }, { name: 'B2: y', passed: false }]
    })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^fx-open: .*hub\/test\/migrations\.test\.ts.*only vitest/)
  })

  test('vitest names tests by file, so the replaced file\'s tests carry no id and count for nothing', () => {
    const tests = [
      { name: 'test/migrations.test.ts > counts the migrations', title: 'counts the migrations', passed: true },
      { name: 'test/open.test.ts > B1: x', title: 'B1: x', passed: false },
      { name: 'test/open.test.ts > B2: y', title: 'B2: y', passed: false }
    ]
    const { problems, tally } = behaviourProblems({ task: 'fx-open', manifest, target: { runner: 'vitest', projectDir: 'hub' }, snapshotDir, tests })
    assert.deepEqual(problems, [])
    assert.equal(tally.untagged, 0)
    assert.equal(tally.met, 0)
  })

  test('a behaviour met by its tests while a replaced file fails is still read from its own tests', () => {
    const tests = [
      { name: 'test/migrations.test.ts > counts the migrations', title: 'counts the migrations', passed: false },
      { name: 'test/open.test.ts > B1: x', title: 'B1: x', passed: true },
      { name: 'test/open.test.ts > B2: y', title: 'B2: y', passed: false }
    ]
    const { problems } = behaviourProblems({ task: 'fx-open', manifest, target: { runner: 'vitest', projectDir: 'hub' }, snapshotDir, tests })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /B1 already met/)
  })
})

describe('behaviourProblems: tags and tests that did not run', () => {
  const snapshotDir = mkdtempSync(join(TMP, 'snapshot-'))
  const manifest = { task: 'fx-open', hidden: ['hub/test/open.test.ts'], behaviours: { B1: 'stated', B2: 'implied' } }
  const vitest = { runner: 'vitest', projectDir: 'hub' }

  // task-catalog "A tag in a describe title is refused": vitest's full title joins describe titles
  // with a space, so the tag of a describe once read as the test's own.
  test('a tag in a describe title makes the tests under it untagged, and the precheck refuses them', () => {
    const tests = [
      { name: 'test/open.test.ts > B1: group counts', title: 'counts', ancestors: ['B1: group'], passed: false },
      { name: 'test/open.test.ts > B2: y', title: 'B2: y', ancestors: [], passed: false }
    ]
    const { problems, tally } = behaviourProblems({ task: 'fx-open', manifest, target: vitest, snapshotDir, tests })
    assert.equal(tally.untagged, 1)
    assert.deepEqual(tally.untested, ['B1'])
    assert.ok(problems.some(line => /1 hidden test carry no single behaviour id .* describe title/.test(line)), problems.join('\n'))
  })

  test('a skipped test is refused, and does not count its behaviour as already met', () => {
    const tests = [
      { name: 'test/open.test.ts > B1: x', title: 'B1: x', ancestors: [], passed: false, ran: true },
      { name: 'test/open.test.ts > B2: y', title: 'B2: y', ancestors: [], passed: false, ran: true },
      { name: 'test/open.test.ts > B2: later', title: 'B2: later', ancestors: [], passed: false, ran: false }
    ]
    const { problems, tally } = behaviourProblems({ task: 'fx-open', manifest, target: vitest, snapshotDir, tests })
    assert.equal(tally.notRun, 1)
    assert.deepEqual(problems, ['fx-open: 1 hidden test did not run (skipped or todo); a test that does not run can never meet its behaviour'])
  })
})

describe('the second answer', () => {
  /** Run `oracle fx-open` once to build, place the dependency entry, run again. */
  const oracle = f => twice(f, 'oracle', 'fx-open')

  test('hidden tests that pass on both answers pass the oracle check', async () => {
    const f = fixture()
    assert.equal(await oracle(f), 0, f.text())
    assert.deepEqual(f.out, ['fx-open: oracle check passed'])
    assert.ok(existsSync(join(f.root, '.cache', 'fixture', 'fx-alt', ORACLE)), 'the second answer was materialized from the checkout')
  })

  test('a test that favours one design fails, names the test and says it failed on the second answer', async () => {
    const f = fixture({ hiddenTest: STRICT_HIDDEN_TEST })
    assert.equal(await oracle(f), 1)
    assert.match(f.text(), /on the second answer, from fx-alt/)
    assert.match(f.text(), /failing tests on the second answer, from fx-alt: B2: the warning is exactly "low stock"/)
    assert.ok(!f.out.some(line => /oracle check passed/.test(line)), f.text())
    const cache = oracleCacheFile(f.root, f.target())
    assert.ok(!existsSync(cache) || !('fx-open' in JSON.parse(readFileSync(cache, 'utf8'))), 'a failed check records nothing')
  })

  test('the baseline tests are not run on the second answer, which may solve more than was asked', async () => {
    const baseline = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { handle } from '../src/app.mjs'\ntest('an unknown route says not found', () => assert.equal(handle('/x').body, 'not found'))\n"
    const f = fixture({ baselineTest: baseline, altText: ANSWER_B.replace("'not found'", "'nothing here'") })
    assert.equal(await oracle(f), 0, f.text())
  })

  test('a task without an alternate runs the oracle check as a detailed task does', async () => {
    const f = fixture({ alternate: null })
    assert.equal(await oracle(f), 0, f.text())
    assert.ok(!existsSync(join(f.root, '.cache', 'fixture', 'fx-alt')), 'nothing about a second answer was materialized')
  })

  test('a recorded pass is reused while the alternate\'s oracle files and hashes stay, and not once they change', async () => {
    const f = fixture()
    assert.equal(await oracle(f), 0, f.text())
    f.clear()
    assert.equal(await f.run('oracle', 'fx-open'), 0)
    assert.match(f.out[0], /reusing the cached pass/)

    const altJson = join(f.root, 'tasks', 'fx-alt', 'task.json')
    const manifest = JSON.parse(readFileSync(altJson, 'utf8'))
    manifest.sha256[ORACLE] = sha256('another answer')
    write(altJson, `${JSON.stringify(manifest, null, 2)}\n`)
    f.clear()
    assert.equal(await f.run('oracle', 'fx-open'), 1)
    assert.doesNotMatch(f.text(), /reusing the cached pass/)
    assert.match(f.text(), /fx-alt/)
  })
})

describe('the cache key', () => {
  const identity = { task: 'fx-1', snapshot: 'base', commit: 'c'.repeat(40), hidden: ['h'], oracle: ['o'], sha256: { h: '1', o: '2' } }

  /** The key written for a manifest, read back from the cache file. */
  async function recordedKey(manifest, alternate) {
    const dir = mkdtempSync(join(TMP, 'cache-'))
    const cacheFile = join(dir, 'oracle-cache.json')
    const result = await oracleCheck({ manifest, snapshotHash: 'snap', cacheFile, run: async () => ({ passed: true, output: '' }), ...(alternate ? { alternate } : {}) })
    assert.equal(result.passed, true)
    return JSON.parse(readFileSync(cacheFile, 'utf8'))[manifest.task].key
  }

  test('the key of a task without an alternate is the string it was before open tasks', async () => {
    const before = sha256(`${JSON.stringify({ task: 'fx-1', snapshot: 'base', commit: 'c'.repeat(40), hidden: ['h'], oracle: ['o'], sha256: { h: '1', o: '2' } })}\nsnap`)
    assert.equal(await recordedKey(identity), before)
    // the other fields of an open task's manifest are not part of it either
    assert.equal(await recordedKey({ ...identity, style: 'open', behaviours: { B1: 'stated' }, entry: ['x'] }), before)
  })

  test('an alternate adds its id, oracle paths and hashes, and nothing else', async () => {
    const plain = await recordedKey(identity)
    const alt = alternateIdentity({ task: 'fx-alt', oracle: ['b', 'a'], sha256: { a: '1', b: '2', hidden: '3' } })
    assert.deepEqual(alt, { task: 'fx-alt', oracle: ['a', 'b'], sha256: { a: '1', b: '2' } })
    const withAlt = await recordedKey(identity, alt)
    assert.notEqual(withAlt, plain)
    assert.notEqual(await recordedKey(identity, { ...alt, sha256: { a: '1', b: '9' } }), withAlt)
    assert.equal(await recordedKey(identity, alt), withAlt)
    // a map-form alternate gives the same identity as the list form
    assert.deepEqual(alternateIdentity({ task: 'fx-alt', oracle: { a: '1', b: '2' } }), alt)
  })
})

describe('the driver checks both answers from the cache', () => {
  /** Materialize both tasks, build the snapshot and place the dependency entry, as an earlier `oracle` run would. */
  async function prepared() {
    const f = fixture()
    assert.equal(await f.run('materialize', 'all'), 0, f.text())
    await f.run('oracle', 'fx-open')
    assert.equal(await f.install('install', 'fixture', '--task', 'fx-open'), 0, f.text())
    assert.equal(await f.run('oracle', 'fx-open'), 0, f.text())
    // the recorded pass is not what is under test: drop it, so the driver runs both answers itself
    rmSync(oracleCacheFile(f.root, f.target()), { force: true })
    return f
  }
  const phase = f => ({ tasks: ['fx-open'], workRoot: mkdtempSync(join(TMP, 'work-')), root: f.root })

  test('with no checkout and both answers in the cache, the oracle check runs on both and the driver goes on', async () => {
    const f = await prepared()
    const lines = []
    const env = { PATH: process.env.PATH, HOME: TMP, FIXTURE_REPO: join(TMP, 'no-such-checkout') }
    const tasks = await checkOracles({ root: f.root, phase: phase(f), env, log: line => lines.push(line) })
    assert.deepEqual(Object.keys(tasks), ['fx-open'])
    assert.ok(lines.includes('fx-open: oracle check passed'), lines.join('\n'))
    assert.ok(lines.includes('fx-open: oracle grade passes'), lines.join('\n'))
  })

  test('a failure on the second answer refuses the phase and names the failing test', async () => {
    const f = fixture({ hiddenTest: STRICT_HIDDEN_TEST })
    await f.run('materialize', 'all')
    await f.run('oracle', 'fx-open')
    await f.install('install', 'fixture', '--task', 'fx-open')
    const env = { PATH: process.env.PATH, HOME: TMP, FIXTURE_REPO: join(TMP, 'no-such-checkout') }
    await assert.rejects(
      checkOracles({ root: f.root, phase: phase(f), env, log: () => {} }),
      error => /unsatisfiable tasks/.test(error.message) && /fx-open: the oracle check failed/.test(error.message) && /failing tests on the second answer, from fx-alt: B2: the warning is exactly "low stock"/.test(error.message)
    )
  })

  test('when the alternate is not in the cache the phase is refused, naming the materialize command', async () => {
    const f = await prepared()
    renameSync(join(f.root, '.cache', 'fixture', 'fx-alt'), join(TMP, `moved-${Date.now()}`))
    const env = { PATH: process.env.PATH, HOME: TMP, FIXTURE_REPO: join(TMP, 'no-such-checkout') }
    await assert.rejects(
      checkOracles({ root: f.root, phase: phase(f), env, log: () => {} }),
      error => /unsatisfiable tasks/.test(error.message) && /node bin\/tasks\.mjs materialize fx-alt/.test(error.message)
    )
  })
})
