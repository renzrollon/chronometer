// bin/setup.mjs end to end: `main` over a fixture harness root with the stub tools of
// test/fixtures/bin, a stub npm and sudo, a login shell played by the injected spawn and a temporary
// home. No network, no real install, no target checkout but the fixture's own git repository.
// Spec: guided-setup. Design: section 3.

import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { machine, tmpdir, type } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { main } from '../bin/setup.mjs'
import { alternateIdentity, oracleCacheFile, oracleCached } from '../bin/tasks.mjs'
import { BLOCK_OPEN, nodeArchive, platformOf, profileBlock } from '../lib/setup-plan.mjs'
import { prepareTasks } from '../lib/setup-targets.mjs'
import { TARGETS_REPO } from '../lib/targets-repo.mjs'
import { archiveOf, fixtureFetch, git, isHarnessCall, isLoginCall, lineOf, loginShell, makeCheckout, makePartialCheckout, recordingSpawn, runHarnessCall, sha256, treeOf, write, writeFixtureTarget } from './fixtures/setup-world.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const STUB_BIN = join(REPO, 'test', 'fixtures', 'bin')
const CLI = '2.1.307' // what the stub claude reports
const SECRET = 'sk-ant-oat01-SETUP-CLI-SECRET'
const STATIC = JSON.parse(readFileSync(join(REPO, 'graders', 'static-tools.json'), 'utf8'))
const TOOLS = ['claude', 'jscpd', 'knip', 'eslint']
const RUN_ROWS = ['env.auth', 'phase.probes', 'phase.builtin-skills']
const DECLARED = { CHRONOMETER_DISPOSABLE_RUNNER: '1' }
const BOOT_VERSION = /^NODE_VERSION="(.+)"$/m.exec(readFileSync(join(REPO, 'setup.sh'), 'utf8'))[1]
const GIT = process.env.PATH.split(delimiter).map(dir => join(dir, 'git')).find(path => existsSync(path))

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-setup-cli-')))
after(() => {
  for (const name of readdirSync(TMP)) if (name.startsWith('w-')) chmodSync(join(TMP, name, 'homes'), 0o700)
  rmSync(TMP, { recursive: true, force: true })
})

const FULL = makeCheckout(join(TMP, 'full'))
/** The cache of a root whose one task is prepared, built once and copied into the worlds that start ready. */
let cached = null
function preparedCache() {
  if (cached) return cached
  const root = join(TMP, 'prepared')
  const target = writeFixtureTarget(root, { checkout: FULL, defaultPath: FULL.repo })
  const env = { HOME: TMP, USER: 'me', PATH: `${dirname(process.execPath)}:${process.env.PATH}`, CHRONOMETER_ROOT: root }
  const { spawn } = recordingSpawn((call, real) => (isHarnessCall(call) ? runHarnessCall(call, real, { temp: join(TMP, 'prepared-temp'), defaultPath: FULL.repo }) : undefined))
  prepareTasks({ target, manifests: [JSON.parse(readFileSync(join(root, 'tasks', 'fx-1', 'task.json'), 'utf8'))], root, home: TMP, checkEnv: env, env, spawn, oracle: { oracleCached, oracleCacheFile, alternateIdentity } })
  cached = join(root, '.cache')
  return cached
}

// --- a world ------------------------------------------------------------------------------------

const nodeStub = version => `#!/bin/sh\nif [ "$1" = "--version" ]; then echo v${version}; exit 0; fi\nexec '${process.execPath}' "$@"\n`
/** A stub that logs its arguments and environment, then answers as test/fixtures/bin does. */
const toolStub = (logs, tool) => `#!/bin/sh\necho "$@" >> '${logs}/${tool}.args'\n/usr/bin/env >> '${logs}/${tool}.env'\nexec '${process.execPath}' '${join(STUB_BIN, tool)}' "$@"\n`
/** npm: logs, fails while `<logs>/npm-fails` exists, else puts the stub tools it was asked for under the prefix. */
const npmStub = (logs, stubs) => `#!/bin/sh
echo "$@" >> '${logs}/npm.args'
/usr/bin/env >> '${logs}/npm.env'
if [ -f '${logs}/npm-fails' ]; then echo 'added 0 packages'; echo 'npm error code E503' >&2; exit 1; fi
prefix=''
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="$2"; shift; mkdir -p "$prefix/bin" ;;
    @anthropic-ai/claude-code@*) cp '${stubs}/claude' "$prefix/bin/claude" ;;
    jscpd@*|knip@*|eslint@*) cp '${stubs}/'"\${1%@*}" "$prefix/bin/" ;;
    typescript@*) rm -rf "$prefix/node_modules/@typescript-eslint/parser/node_modules/typescript" "$prefix/node_modules/eslint-plugin-sonarjs/node_modules/typescript"; mkdir -p "$prefix/node_modules/typescript"; echo '{"version":"'"\${1##*@}"'"}' > "$prefix/node_modules/typescript/package.json" ;; # the one copy that both load (design 4: checked, see Context)
    eslint-plugin-sonarjs@*|@typescript-eslint/parser@*) mkdir -p "$prefix/node_modules/\${1%@*}"; echo '{"version":"'"\${1##*@}"'"}' > "$prefix/node_modules/\${1%@*}/package.json" ;;
  esac
  shift
done
`

const LINT = ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']
/** The three lint packages as folders with only a package.json, at their pins unless `versions` says otherwise, as npm leaves them beside eslint. */
function lintPackagesAt(modules, versions = {}) {
  for (const name of LINT) write(join(modules, name, 'package.json'), `${JSON.stringify({ name, version: versions[name] ?? STATIC[name] })}\n`)
}

function phaseOf(id, work, overrides = {}) {
  return {
    id, arms: ['plan-mode'], tasks: ['fx-1'], repetitions: 1, model: 'claude-opus-5-5', cli: CLI, permissionMode: 'bypassPermissions', authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    workRoot: work, ceilingUsd: 30, stepBudgetUsd: 10, stepMaxTurns: 200, stepWallClockMinutes: 45, gateRepeatLimit: 3, ...overrides
  }
}

/**
 * An account and a harness root. The bootstrap's Node is in ~/opt/node, as after `sh setup.sh`.
 * `ready`: the profile block, the tools and the checkout are in place and the task is prepared.
 * `answer`: the result of a harness command in place of running it, or nothing.
 */
function world({ ready = false, lintPackages = true, checkout = ready, loginFile = '.zprofile', allowed, node, install = false, tasks = { 'fx-1': 'start' }, phase = {}, answer = () => undefined, intercept = () => undefined } = {}) {
  const base = mkdtempSync(join(TMP, 'w-'))
  const home = join(base, 'homes', 'me')
  const root = join(base, 'root')
  const logs = join(base, 'logs')
  const stubs = join(base, 'stubs')
  const dest = join(home, 'IdeaProjects', 'fixture')
  for (const dir of [home, logs, stubs, join(root, 'phases')]) mkdirSync(dir, { recursive: true })
  for (const tool of TOOLS) write(join(stubs, tool), toolStub(logs, tool), 0o755)
  write(join(home, 'opt', 'node', 'bin', 'node'), nodeStub(BOOT_VERSION), 0o755)
  write(join(home, 'opt', 'node', 'bin', 'npm'), npmStub(logs, stubs), 0o755)
  write(join(home, 'opt', 'node', 'bin', 'sudo'), `#!/bin/sh\necho "$@" >> '${logs}/sudo.args'\nexit 1\n`, 0o755)

  // The git this test uses, so that Apple's /usr/bin/git, slow where it cannot write its cache, is not looked up again for each call.
  symlinkSync(GIT, join(home, 'opt', 'node', 'bin', 'git'))

  cpSync(join(REPO, 'arms'), join(root, 'arms'), { recursive: true })
  writeFixtureTarget(root, { checkout: FULL, defaultPath: '~/IdeaProjects/fixture', tasks, install, ...(allowed ? { allowed } : {}), ...(node ? { node } : {}) })
  write(join(root, 'phases', 'plan-mode-smoke.json'), JSON.stringify(phaseOf('plan-mode-smoke', join(base, 'work'), phase)))
  if (checkout) makePartial(dest, true)
  if (ready) {
    writeFileSync(join(home, '.zprofile'), `${profileBlock()}\n`)
    for (const tool of TOOLS) write(join(home, '.npm-global', 'bin', tool), toolStub(logs, tool), 0o755)
    if (lintPackages) lintPackagesAt(join(home, '.npm-global', 'node_modules'))
    cpSync(preparedCache(), join(root, '.cache'), { recursive: true })
  }

  const { spawn, calls } = recordingSpawn((call, real, options) => {
    const intercepted = intercept(call)
    if (intercepted) return intercepted
    if (isLoginCall(call.program, call.args)) return loginShell(call, options, loginFile)
    if (isHarnessCall(call)) return answer(call) ?? runHarnessCall(call, real, { temp: join(base, 'temp'), defaultPath: dest })
    // Never a real npm of the machine, whatever its default PATH holds.
    if (call.program === 'npm' && !call.env.PATH.includes(home)) return { status: null, error: Object.assign(new Error('spawnSync npm ENOENT'), { code: 'ENOENT' }) }
    return undefined
  })
  const readLog = name => (existsSync(join(logs, name)) ? readFileSync(join(logs, name), 'utf8') : '')

  /** Run the setup once. `answers` are typed at a terminal, then the input ends; without them the input is no terminal. */
  async function run(argv = [], { answers = null, env = {}, served = {}, exists } = {}) {
    calls.length = 0
    const input = new PassThrough()
    if (answers) {
      input.isTTY = true
      input.end(answers.map(answer => `${answer}\n`).join(''))
    } else input.end()
    const said = []
    const { fetch, urls } = fixtureFetch(served, { other: { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) } })
    const print = text => said.push(`${text}\n`)
    const starting = { HOME: home, USER: 'me', TERM: 'dumb', PATH: process.env.PATH, CHRONOMETER_ROOT: root, ...env }
    const code = await main(argv, { env: starting, log: print, warn: print, input, output: { write: text => said.push(text) }, spawn, fetch, exists: exists ?? (path => path === '/bin/zsh' || existsSync(path)) })
    const text = said.join('')
    /** The commands that change something or grade, in order, with the folders shortened. */
    const commands = calls.filter(call => !isLoginCall(call.program, call.args) && !call.args.includes('--version')).map(call => lineOf(call).replaceAll(home, '~').replaceAll(base, '<base>'))
    const rows = Object.fromEntries([...text.matchAll(/^\[(pass|fail|unobserved|n\/a)\] (\S+) —/gm)].map(match => [match[2], match[1]]))
    return { code, text, commands, rows, calls: [...calls], downloads: urls.filter(url => url.startsWith('GET')), asked: text.includes('Type disposable') }
  }
  return { base, home, root, logs, dest, run, readLog, profile: () => (existsSync(join(home, '.zprofile')) ? readFileSync(join(home, '.zprofile'), 'utf8') : null) }
}

function makePartial(dest, full) {
  mkdirSync(dirname(dest), { recursive: true })
  if (full) cpSync(FULL.repo, dest, { recursive: true })
  else makePartialCheckout(dest, FULL.repo)
}

const SNAPSHOT = 'node targets/fixture/snapshot.mjs start'
const ORACLE = 'node bin/tasks.mjs oracle fx-1'
const GRADE = 'node bin/grade.mjs oracle fx-1'
const NPM = `npm install --global --prefix ~/.npm-global @anthropic-ai/claude-code@${CLI} jscpd@${STATIC.jscpd} knip@${STATIC.knip} eslint@${STATIC.eslint} ${LINT.map(name => `${name}@${STATIC[name]}`).join(' ')}`
const isClone = line => line.startsWith('git ')
const listOf = (text, heading) => text.slice(text.lastIndexOf(`${heading}:`)).split('\n\n')[0]
const changed = w => ({ home: treeOf(w.home), root: treeOf(w.root) })
/** A tree without the .git folder: what a fetch of refs must leave as it was. */
const withoutGit = tree => Object.fromEntries(Object.entries(tree).filter(([name]) => name !== '.git' && !name.startsWith('.git/')))

// --- a full run ---------------------------------------------------------------------------------

describe('a fresh account, from nothing to ready', () => {
  let w
  let first
  before(async () => {
    w = world()
    write(join(w.home, '.zprofile'), "# mine\nalias ll='ls -l'\n")
    const bundle = join(w.home, 'fixture.bundle')
    git(FULL.repo, 'bundle', 'create', '-q', bundle, '--all')
    first = await w.run([], { answers: ['disposable', '~/fixture.bundle', 'y'], env: { CLAUDE_CODE_OAUTH_TOKEN: SECRET, ANTHROPIC_API_KEY: SECRET } })
  })

  test('No phase is given: it prepares plan-mode-smoke and says so in its first lines', () => {
    assert.match(first.text.split('\n')[0], /plan-mode-smoke.*no phase was given/)
  })

  test('Ready: the steps run in order, the last read fails only run rows, and the exit code is 0', () => {
    assert.equal(first.code, 0, first.text)
    const [npm, clone, ...rest] = first.commands
    assert.equal(npm, NPM)
    assert.match(clone, /^git -c credential\.helper= clone -- ~\/fixture\.bundle ~\/IdeaProjects\/\.fixture\.clone-\w+$/)
    assert.deepEqual(rest, [SNAPSHOT, ORACLE, GRADE])
    const failing = Object.entries(first.rows).filter(([, status]) => status === 'fail' || status === 'unobserved').map(([id]) => id)
    assert.ok(failing.length > 0 && failing.every(id => RUN_ROWS.includes(id)), failing.join(', '))
    for (const id of failing) assert.ok(listOf(first.text, 'Left for the run').includes(id), id)
    assert.ok(listOf(first.text, 'For you to do').includes('nothing'))
  })

  test('the plan was shown first: the steps behind the clone by kind, under it, and no task finding for a person', () => {
    const plan = first.text.slice(0, first.text.indexOf('Carry out this plan?'))
    assert.match(plan, /1\. write the marked block to ~\/\.zprofile/)
    assert.match(plan, /clone fixture from .*fixture\.bundle/)
    assert.ok(plan.includes(SNAPSHOT) && plan.includes(ORACLE))
    assert.ok(!plan.includes('For you to do'), plan)
  })

  test('the profile holds the block once, below the lines of the person', () => {
    assert.ok(w.profile().startsWith("# mine\nalias ll='ls -l'\n"))
    assert.equal(w.profile().split(BLOCK_OPEN).length, 2)
    assert.ok(w.profile().includes(profileBlock()))
  })

  test('The next window: the last line names the profile file and a new login window', () => {
    const last = first.text.trimEnd().split('\n').at(-1)
    assert.match(last, /open a new login window/)
    assert.ok(last.includes('~/.zprofile'))
  })

  test('No model is called: claude was only asked for its version', () => {
    const asked = w.readLog('claude.args').trim().split('\n')
    assert.ok(asked.length > 1)
    assert.deepEqual([...new Set(asked)], ['--version'])
  })

  test('sudo is never called', () => {
    assert.equal(w.readLog('sudo.args'), '')
  })

  test("npm's configuration is untouched", () => {
    assert.equal(existsSync(join(w.home, '.npmrc')), false)
  })

  test('A token in the environment stays there: no stub, no child, no file and no output holds it', () => {
    assert.ok(w.readLog('npm.env').includes('PATH='))
    for (const name of readdirSync(w.logs)) assert.ok(!/CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY/.test(w.readLog(name)), name)
    for (const call of first.calls) assert.ok(!('CLAUDE_CODE_OAUTH_TOKEN' in call.env) && !('ANTHROPIC_API_KEY' in call.env), lineOf(call))
    assert.ok(!first.text.includes(SECRET))
    const visit = dir => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) visit(path)
        else if (entry.isFile()) assert.ok(!readFileSync(path).includes(SECRET), path)
      }
    }
    for (const dir of [w.home, w.root, w.logs]) visit(dir)
  })

  test('A rerun from the window that ran the setup: no question and no step, with the old environment', async () => {
    const before = changed(w)
    const again = await w.run()
    assert.equal(again.code, 0, again.text)
    assert.equal(again.asked, false)
    assert.deepEqual(again.commands, [GRADE])
    assert.match(again.text, /no step: none was needed/)
    assert.deepEqual(changed(w), before)
  })
})

// --- the questions ------------------------------------------------------------------------------

describe('The person declares the account disposable', () => {
  const unchanged = async (options, expected, argv = []) => {
    const w = world({ checkout: true })
    const before = changed(w)
    const result = await w.run(argv, options)
    assert.equal(result.code, 1, result.text)
    assert.match(result.text, expected)
    assert.deepEqual(result.commands, [])
    assert.deepEqual(changed(w), before)
    return result
  }

  test('Another answer: yes is not the word', () => unchanged({ answers: ['yes'] }, /The answer was not "disposable"/))

  test('The yes flag is not the declaration: it still asks', async () => {
    const result = await unchanged({ answers: ['y'] }, /The answer was not "disposable"/, ['--yes'])
    assert.equal(result.asked, true)
  })

  test('No terminal: the declaration needs a person', () => unchanged({}, /needs a person/, ['--yes']))

  test('Already declared, in the login environment or in the starting one: the question is not asked', async () => {
    const w = world({ ready: true })
    assert.equal((await w.run(['--dry-run'])).asked, false)
    const login = await w.run([], { answers: [] })
    assert.equal(login.asked, false)
    assert.equal(login.code, 0, login.text)
    const starting = await world({ checkout: true }).run([], { answers: ['n'], env: DECLARED })
    assert.equal(starting.asked, false)
    assert.match(starting.text, /Carry out this plan\?/)
  })
})

describe('The plan is shown before it is carried out', () => {
  test('The person says no, Input ends at the plan, No terminal and no yes flag: no step, exit 1', async () => {
    const w = world({ checkout: true })
    const before = changed(w)
    for (const [answers, expected] of [[['n'], /No yes was given/], [[], /No yes was given/], [null, /Pass --yes/]]) {
      const result = await w.run([], { answers, env: DECLARED })
      assert.equal(result.code, 1)
      assert.match(result.text, /Steps:\n {2}1\. write the marked block/)
      assert.match(result.text, expected)
      assert.deepEqual(result.commands, [])
    }
    assert.deepEqual(changed(w), before)
  })

  test('The yes flag: the plan is printed and carried out without asking', async () => {
    const w = world({ checkout: true })
    const result = await w.run(['--yes'], { env: DECLARED })
    assert.equal(result.code, 0, result.text)
    assert.ok(!result.text.includes('[y/N]'))
    assert.ok(result.text.indexOf('The plan for') < result.text.indexOf('> write the marked block'))
    assert.deepEqual(result.commands, [NPM, SNAPSHOT, ORACLE, GRADE])
  })

  test('A ready account is left alone, without a terminal: no question, the grade, exit 0, nothing changed', async () => {
    const w = world({ ready: true })
    const before = changed(w)
    const result = await w.run()
    assert.equal(result.code, 0, result.text)
    assert.ok(!result.text.includes('[y/N]') && !result.asked)
    assert.deepEqual(result.commands, [GRADE])
    assert.deepEqual(result.downloads, [])
    assert.deepEqual(changed(w), before)
  })
})

describe('The lint packages are installed with eslint', () => {
  const PACKAGES_ONLY = `npm install --global --prefix ~/.npm-global ${LINT.map(name => `${name}@${STATIC[name]}`).join(' ')}`

  test('A runner set up before the packages were pinned: one npm step names the three, no eslint, and the row passes after it', async () => {
    const w = world({ ready: true, lintPackages: false })
    const result = await w.run(['--yes'])
    assert.equal(result.code, 0, result.text)
    assert.deepEqual(result.commands, [PACKAGES_ONLY, GRADE])
    assert.ok(!result.commands[0].includes('eslint@'), 'eslint itself is at its pin and is not installed again')
    assert.equal(result.rows['tool.eslint-packages'], 'pass', result.text)
    assert.ok(!listOf(result.text, 'For you to do').includes('tool.eslint-packages'), 'the row is not left for a person')
    assert.ok(!listOf(result.text, 'Left for the run').includes('tool.eslint-packages'))
  })

  test('A package off its pin is replaced by the same command, and the packages already at their pins leave no step', async () => {
    const w = world({ ready: true, lintPackages: false })
    lintPackagesAt(join(w.home, '.npm-global', 'node_modules'), { typescript: '5.9.3' })
    write(join(w.home, '.npm-global', 'node_modules', '@typescript-eslint', 'parser', 'node_modules', 'typescript', 'package.json'), '{"version":"5.9.3"}\n')
    const result = await w.run(['--yes'])
    assert.deepEqual(result.commands, [PACKAGES_ONLY, GRADE])
    assert.equal(result.rows['tool.eslint-packages'], 'pass', result.text)
    const again = await w.run()
    assert.deepEqual(again.commands, [GRADE], 'at their pins, the plan holds no step that names them')
  })

  test('A fresh account: one npm command installs eslint and the three packages together', async () => {
    const w = world()
    const result = await w.run(['--dry-run', '--source', `fixture=${FULL.repo}`], { answers: ['disposable'] })
    const npm = new Set(result.text.split('\n').filter(line => line.includes('npm install --global')).map(line => line.trim()))
    assert.equal(npm.size, 1, 'one command')
    assert.ok([...npm][0].endsWith(`eslint@${STATIC.eslint} ${LINT.map(name => `${name}@${STATIC[name]}`).join(' ')}`), [...npm][0])
  })
})

describe('Dry run', () => {
  test('Nothing is written: the plan lists every step, nothing is asked, started or changed', async () => {
    const w = world()
    const before = changed(w)
    const result = await w.run(['--dry-run', '--source', `fixture=${FULL.repo}`], { answers: ['disposable', 'y'] })
    assert.equal(result.code, 0)
    assert.deepEqual(result.commands, [])
    assert.deepEqual(result.downloads, [])
    for (const step of ['write the marked block', 'npm install --global', 'clone fixture from', SNAPSHOT, ORACLE, 'the oracle grade of fx-1']) assert.ok(result.text.includes(step), step)
    assert.ok(!result.asked && !result.text.includes('[y/N]'))
    assert.deepEqual(changed(w), before)
  })

  test('A dry run on an account that would be refused: that row comes first, and the exit code is 0', async () => {
    const w = world()
    write(join(w.home, '.config', 'gh', 'hosts.yml'), 'github.com:\n')
    const result = await w.run(['--dry-run'])
    assert.equal(result.code, 0)
    assert.ok(result.text.indexOf('STOPS THE SETUP: account.forge-credentials') > 0)
    assert.ok(result.text.indexOf('STOPS THE SETUP') < result.text.indexOf('Steps:'))
  })
})

test('A stored git-host login stops the setup before any question or change, and is still there', async () => {
  const w = world({ checkout: true })
  write(join(w.home, '.config', 'gh', 'hosts.yml'), 'github.com:\n')
  const before = changed(w)
  const result = await w.run(['--yes'], { answers: ['disposable'], env: DECLARED })
  assert.equal(result.code, 1)
  assert.match(result.text, /~\/\.config\/gh\/hosts\.yml/)
  assert.match(result.text, /fix: log out of the GitHub CLI/)
  assert.equal(result.asked, false)
  assert.deepEqual(result.commands, [])
  assert.deepEqual(changed(w), before)
})

// --- a target's source --------------------------------------------------------------------------

describe('A missing target checkout is asked for', () => {
  test('A URL and other forms are refused: each is explained and asked again, and git never sees one', async () => {
    const refused = ['https://host/repo', 'ssh://host/repo', 'ext::sh -c id', '--upload-pack=x']
    const w = world()
    const result = await w.run([], { answers: [...refused, FULL.repo, 'n'], env: DECLARED })
    assert.equal(result.text.split('The checkout of fixture is missing').length - 1, refused.length + 1)
    assert.equal(result.text.match(/takes a bundle file or a folder/g).length, refused.length)
    assert.ok(result.text.includes(`clone fixture from ${FULL.repo}`))
    assert.ok(!result.calls.some(call => refused.some(value => call.args.includes(value))))
  })

  test('An empty answer: the target is skipped and listed, the other steps go on, its task is named and not graded', async () => {
    const w = world()
    const result = await w.run([], { answers: ['', 'y'], env: DECLARED })
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [NPM])
    const mine = listOf(result.text, 'For you to do')
    assert.match(mine, /target\.fixture/)
    assert.match(mine, /task fx-1: not prepared, so not graded: no source was given for fixture/)
    assert.equal(result.rows['tool.claude'], 'pass')
  })

  test('Nobody to ask: without a terminal the target is listed and the other steps go on', async () => {
    const w = world()
    const result = await w.run(['--yes'], { env: DECLARED })
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [NPM])
    assert.match(listOf(result.text, 'For you to do'), /target\.fixture[\s\S]*--source fixture=/)
  })

  test('a built snapshot without its checkout: the files still wait for the checkout, so nothing fails half-way', async () => {
    const w = world({ ready: true })
    rmSync(w.dest, { recursive: true })
    rmSync(join(w.root, '.cache', 'fixture', 'fx-1'), { recursive: true })
    const result = await w.run()
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [])
    assert.match(listOf(result.text, 'For you to do'), /task fx-1: not prepared/)
  })

  test('A source without the task source commit: the step fails, names the commit, and leaves no folder', async () => {
    const w = world()
    const partial = makePartialCheckout(join(w.base, 'partial'), FULL.repo)
    const result = await w.run(['--yes', '--source', `fixture=${partial}`], { env: DECLARED })
    assert.equal(result.code, 1)
    assert.ok(result.text.includes(FULL.commit.slice(0, 7)))
    assert.match(result.text, /git bundle create <file> --all/)
    assert.deepEqual(readdirSync(dirname(w.dest)), [])
    assert.deepEqual(Object.keys(result.rows), [], 'no readiness report after a failed step')
  })

  test('The variable names a path that does not exist: nothing is cloned, and the variable is named', async () => {
    const w = world({ ready: true })
    rmSync(join(w.root, '.cache'), { recursive: true })
    const result = await w.run(['--yes', '--source', `fixture=${FULL.repo}`], { env: { FIXTURE_REPO: join(w.base, 'nowhere') } })
    assert.equal(result.code, 1)
    assert.ok(!result.commands.some(isClone))
    assert.ok(result.text.includes('--source fixture is not used: FIXTURE_REPO decides where fixture is read from'))
    const mine = listOf(result.text, 'For you to do')
    assert.ok(mine.includes('target.fixture') && mine.includes('FIXTURE_REPO'), mine)
  })

  test('A checkout variable from this window: the target passes, and it must be set again in each window', async () => {
    const w = world({ ready: true, checkout: false })
    rmSync(join(w.root, '.cache'), { recursive: true })
    const result = await w.run(['--yes'], { env: { FIXTURE_REPO: FULL.repo } })
    assert.equal(result.code, 0, result.text)
    assert.equal(result.rows['target.fixture'], 'pass')
    assert.match(result.text, /FIXTURE_REPO is set in this window only: set it again in each new window/)
    assert.ok(!w.profile().includes('FIXTURE_REPO'))
  })

  test('An existing checkout that lacks a commit, with a source: its refs are fetched, its files stay, and the task is prepared and graded', async () => {
    const w = world({ ready: true, checkout: false })
    makePartial(w.dest, false)
    rmSync(join(w.root, '.cache'), { recursive: true })
    const files = withoutGit(treeOf(w.dest))
    const result = await w.run(['--yes', '--source', `fixture=${FULL.repo}`])
    assert.equal(result.code, 0, result.text)
    assert.ok(!result.text.includes('--source fixture is not used'))
    assert.ok(result.commands[0].startsWith('git -C ~/IdeaProjects/fixture -c credential.helper= fetch --quiet --no-tags -- '), result.commands[0])
    assert.ok(!result.commands.some(line => line.includes(' clone ')))
    assert.equal(result.rows['target.fixture'], 'pass')
    assert.deepEqual(withoutGit(treeOf(w.dest)), files)
  })

  test('An existing checkout that lacks a commit, with no source: listed for a person with the token named, and not written to', async () => {
    const w = world({ ready: true, checkout: false })
    makePartial(w.dest, false)
    rmSync(join(w.root, '.cache'), { recursive: true })
    const before = treeOf(w.dest)
    const result = await w.run(['--yes'])
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [])
    assert.match(listOf(result.text, 'For you to do'), /target\.fixture[\s\S]*CHRONOMETER_TARGETS_TOKEN[\s\S]*--source fixture=/)
    assert.deepEqual(treeOf(w.dest), before)
  })
})

// --- the private targets repository -------------------------------------------------------------

describe('The private targets repository is the source of a target with none', () => {
  const TOKEN = 'github_pat_SETUP-CLI-TARGETS-TOKEN'
  const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString('base64')
  const targetsOf = w => join(w.home, 'IdeaProjects', 'chronometer-targets')
  const putBundle = dir => {
    mkdirSync(dir, { recursive: true })
    git(FULL.repo, 'bundle', 'create', '-q', join(dir, 'fixture.bundle'), '--all')
  }
  /** Plays the host: the clone of the targets URL gets the bundle, a fast-forward succeeds. */
  const host = call => {
    if (call.program !== 'git') return undefined
    if (call.args[0] === 'clone' && call.args.includes(TARGETS_REPO.url)) {
      putBundle(call.args.at(-1))
      return { status: 0, stdout: '', stderr: '' }
    }
    if (call.args.includes('pull')) return { status: 0, stdout: '', stderr: '' }
    return undefined
  }
  const fileHolding = (dir, needles) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        const found = fileHolding(path, needles)
        if (found) return found
      } else if (entry.isFile() && needles.some(needle => readFileSync(path).includes(needle))) return path
    }
    return null
  }

  test('in place: a missing checkout is cloned from its bundle, with no question and no --source', async () => {
    const w = world({ ready: true, checkout: false })
    rmSync(join(w.root, '.cache'), { recursive: true })
    putBundle(targetsOf(w))
    const result = await w.run(['--yes'], { answers: ['y'] })
    assert.equal(result.code, 0, result.text)
    assert.ok(!result.text.includes('The checkout of fixture is missing'))
    assert.ok(result.text.includes(`clone fixture from ${join(targetsOf(w), 'fixture.bundle')}`))
    assert.equal(result.rows['target.fixture'], 'pass')
  })

  test('with the token: the repository is cloned first, the token reaches that one call as a header and nothing stores it', async () => {
    const w = world({ ready: true, checkout: false, intercept: host })
    rmSync(join(w.root, '.cache'), { recursive: true })
    const result = await w.run(['--yes'], { env: { [TARGETS_REPO.tokenVar]: TOKEN } })
    assert.equal(result.code, 0, result.text)
    const at = result.calls.findIndex(call => call.args.includes(TARGETS_REPO.url))
    const clone = result.calls.findIndex(call => call.args.includes('clone') && call.args.some(arg => arg.endsWith('fixture.bundle')))
    assert.ok(at >= 0 && at < clone, 'the targets repository comes before the clone it is the source of')
    assert.equal(result.calls[at].env.GIT_CONFIG_VALUE_1, `Authorization: Basic ${BASIC}`)
    for (const [index, call] of result.calls.entries()) {
      assert.ok(!lineOf(call).includes(TOKEN) && !lineOf(call).includes(BASIC), lineOf(call))
      assert.ok(!Object.values(call.env).some(value => String(value).includes(TOKEN)), lineOf(call))
      if (index !== at) assert.ok(!Object.values(call.env).some(value => String(value).includes(BASIC)), lineOf(call))
    }
    assert.ok(!result.text.includes(TOKEN) && !result.text.includes(BASIC))
    for (const dir of [w.home, w.root, w.logs]) assert.equal(fileHolding(dir, [TOKEN, BASIC]), null)
  })

  test('with the token and the repository there: it is fast-forwarded before it is read', async () => {
    const w = world({ ready: true, checkout: false, intercept: host })
    rmSync(join(w.root, '.cache'), { recursive: true })
    putBundle(targetsOf(w))
    const result = await w.run(['--yes'], { env: { [TARGETS_REPO.tokenVar]: TOKEN } })
    assert.equal(result.code, 0, result.text)
    const pull = result.calls.findIndex(call => call.args.includes('pull'))
    const clone = result.calls.findIndex(call => call.args.includes('clone'))
    assert.ok(pull >= 0 && pull < clone)
    assert.deepEqual(result.calls[pull].args, ['-C', targetsOf(w), 'pull', '--ff-only', '--quiet'])
  })

  test('a dry run lists the step and runs no git', async () => {
    const w = world({ ready: true, checkout: false, intercept: host })
    rmSync(join(w.root, '.cache'), { recursive: true })
    const result = await w.run(['--dry-run'], { env: { [TARGETS_REPO.tokenVar]: TOKEN } })
    assert.equal(result.code, 0, result.text)
    assert.match(result.text, /1\. clone the targets repository into .*chronometer-targets/)
    assert.ok(!result.calls.some(call => call.program === 'git'))
    assert.equal(existsSync(targetsOf(w)), false)
  })

  test('--source wins over the repository', async () => {
    const w = world({ ready: true, checkout: false, intercept: host })
    rmSync(join(w.root, '.cache'), { recursive: true })
    const result = await w.run(['--yes', '--source', `fixture=${FULL.repo}`], { env: { [TARGETS_REPO.tokenVar]: TOKEN } })
    assert.equal(result.code, 0, result.text)
    assert.ok(!result.calls.some(call => call.args.includes(TARGETS_REPO.url)))
    assert.ok(result.text.includes(`clone fixture from ${FULL.repo}`))
  })
})

// --- the Node and the login shell ---------------------------------------------------------------

test('A target that needs a newer Node: it is unpacked, first on the PATH, and the task is built and graded under it', async () => {
  // The fixture floor is above the Node that runs this test, as griddle's is above the bootstrap's.
  const version = '99.0.0'
  const archive = nodeArchive(version, platformOf({ system: type(), machine: machine() }))
  const bytes = archiveOf(TMP, archive.file.replace('.tar.gz', ''), { 'bin/node': [nodeStub(version), 0o755] })
  const w = world({ checkout: true, node: version, install: true, tasks: { 'fx-1': 'base' } })
  const result = await w.run(['--yes'], { env: DECLARED, served: { [archive.url]: bytes, [archive.listUrl]: `${sha256(bytes)}  ${archive.file}\n` } })
  assert.equal(result.code, 0, result.text)
  assert.deepEqual(result.downloads, [`GET ${archive.url}`, `GET ${archive.listUrl}`])
  assert.ok(existsSync(join(w.home, 'opt', 'node99', 'bin', 'node')))
  assert.ok(w.profile().includes('export PATH="$HOME/opt/node99/bin:'))
  assert.equal(result.rows['tool.node'], 'pass')
  assert.deepEqual(result.commands.filter(line => !line.startsWith('tar ')), [NPM, 'node bin/targets.mjs install fixture --task fx-1 --online', ORACLE, GRADE])
  const [entry] = readdirSync(join(w.root, '.cache', 'fixture', 'deps'))
  assert.match(entry, /-node99$/)
})

test('An older Node in the folder: nothing is downloaded, the folder is as it was, and the row is listed with it', async () => {
  const w = world({ ready: true, node: '99.2.0' })
  write(join(w.home, 'opt', 'node99', 'bin', 'node'), nodeStub('99.0.0'), 0o755)
  const before = treeOf(join(w.home, 'opt'))
  const result = await w.run(['--yes'])
  assert.equal(result.code, 1)
  assert.deepEqual(result.downloads, [])
  assert.deepEqual(treeOf(join(w.home, 'opt')), before)
  assert.match(listOf(result.text, 'For you to do'), /tool\.node: ~\/opt\/node99 holds 99\.0\.0/)
})

test('A profile the login shell does not read: the account is not reported as ready', async () => {
  const fresh = world({ checkout: true, loginFile: '.another' })
  const written = await fresh.run(['--yes'], { env: DECLARED })
  assert.equal(written.code, 1)
  assert.match(written.text, /FAILED: write the marked block[\s\S]*the login shell does not show it/)
  // The block and the tools are in place already: the tool rows fail, so the npm step is planned again.
  const placed = world({ ready: true, loginFile: '.another' })
  const result = await placed.run(['--yes'], { env: DECLARED })
  assert.equal(result.code, 1)
  assert.ok(result.text.includes('install the npm tools at their pins'))
  assert.ok(!/is ready for/.test(result.text))
})

test('bash reads ~/.bash_profile: the block goes to ~/.profile and the one line is added, also when only the line is missing', async () => {
  const bash = path => path === '/bin/bash' || (path !== '/bin/zsh' && existsSync(path))
  const w = world({ checkout: true, loginFile: '.bash_profile' })
  write(join(w.home, '.bash_profile'), 'export A=1\n')
  const result = await w.run(['--yes'], { env: DECLARED, exists: bash })
  assert.equal(result.code, 0, result.text)
  assert.equal(readFileSync(join(w.home, '.bash_profile'), 'utf8'), 'export A=1\n. ~/.profile\n')
  assert.equal(readFileSync(join(w.home, '.profile'), 'utf8'), `${profileBlock()}\n`)
  writeFileSync(join(w.home, '.bash_profile'), 'export A=2\n')
  const again = await w.run(['--yes'], { env: DECLARED, exists: bash })
  assert.equal(again.code, 0, again.text)
  assert.equal(readFileSync(join(w.home, '.bash_profile'), 'utf8'), 'export A=2\n. ~/.profile\n')
})

test('No login shell: no block is written, and the rows it would fix are listed for a person', async () => {
  const w = world({ ready: true })
  rmSync(join(w.home, '.zprofile'))
  const before = changed(w)
  const result = await w.run(['--yes'], { env: DECLARED, exists: path => path !== '/bin/zsh' && path !== '/bin/bash' && existsSync(path) })
  assert.equal(result.code, 1)
  const mine = listOf(result.text, 'For you to do')
  for (const id of ['env.disposable-marker', 'env.updates-off', 'tool.claude', 'tool.eslint']) assert.ok(mine.includes(`- ${id}`), `${id}: ${mine}`)
  assert.deepEqual(changed(w), before)
})

test('a login shell that cannot print its environment is named, and nothing is changed', async () => {
  const w = world({ ready: true })
  writeFileSync(join(w.home, '.zprofile'), 'exit 3\n')
  const result = await w.run(['--yes'], { env: DECLARED })
  assert.equal(result.code, 1)
  assert.match(result.text, /could not print its environment: exited 3/)
  assert.deepEqual(result.commands, [])
})

// --- failures and the report --------------------------------------------------------------------

describe('A failed step stops the setup', () => {
  test('The npm install fails, and After a failed npm install: the next run starts at the npm step', async () => {
    const w = world({ checkout: true })
    write(join(w.logs, 'npm-fails'), '')
    const result = await w.run(['--yes'], { env: DECLARED })
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [NPM])
    assert.match(result.text, /FAILED: install the npm tools at their pins/)
    assert.ok(result.text.trimEnd().endsWith('npm error code E503'), result.text.slice(-300))
    assert.deepEqual(Object.keys(result.rows), [], 'no readiness report')

    rmSync(join(w.logs, 'npm-fails'))
    const profile = w.profile()
    const again = await w.run(['--yes'])
    assert.equal(again.code, 0, again.text)
    assert.equal(again.commands[0], NPM)
    assert.deepEqual(again.downloads, [])
    assert.ok(!again.text.includes('write the marked block'))
    assert.equal(w.profile(), profile)
  })

  test('Half a block: the setup stops, names the file, and leaves it as it was', async () => {
    const w = world({ checkout: true })
    const half = `alias a=1\n${BLOCK_OPEN}\nexport X=1\n`
    write(join(w.home, '.zprofile'), half)
    const result = await w.run(['--yes'], { env: DECLARED })
    assert.equal(result.code, 1)
    assert.match(result.text, /~\/\.zprofile has the opening marker line/)
    assert.deepEqual(result.commands, [])
    assert.equal(w.profile(), half)
  })
})

test('The grade is run every time: a grade that fails is named with its criterion, and a second run grades again', async () => {
  const w = world({ ready: true, allowed: 'app/test/**\n' })
  for (let i = 0; i < 2; i += 1) {
    const result = await w.run()
    assert.equal(result.code, 1)
    assert.deepEqual(result.commands, [GRADE])
    assert.match(result.text, /no step: none was needed/)
    assert.match(listOf(result.text, 'For you to do'), /task fx-1: its oracle grade did not pass[\s\S]*scope fail/)
    assert.equal(result.rows['tool.claude'], 'pass', 'the report follows the failed grade')
  }
})

test('a grade that passes and prints nothing is shown as such', async () => {
  const w = world({ ready: true, answer: call => (call.args[0] === 'bin/grade.mjs' ? { status: 0, stdout: '', stderr: '' } : undefined) })
  const result = await w.run()
  assert.equal(result.code, 0, result.text)
  assert.ok(result.text.includes(`> ${GRADE}\n    (no output)\n`), result.text)
})

test('A row for a person: a listable home beside this one fails at the last read, with its fix line', async () => {
  const w = world({ ready: true })
  mkdirSync(join(w.base, 'homes', 'other'))
  const result = await w.run()
  assert.equal(result.code, 1)
  assert.match(listOf(result.text, 'For you to do'), /account\.other-homes[\s\S]*fix: .*chmod 700/)
})

test('A check that could not run: an unobserved row is listed with the reason of the doctor, and the exit code is 1', { skip: process.getuid?.() === 0 ? 'root lists any folder' : false }, async () => {
  const w = world({ ready: true })
  chmodSync(join(w.base, 'homes'), 0o300)
  const result = await w.run()
  assert.equal(result.code, 1)
  assert.equal(result.rows['account.other-homes'], 'unobserved')
  assert.match(listOf(result.text, 'For you to do'), /account\.other-homes[\s\S]*the check could not run: EACCES/)
})

// --- the command line ---------------------------------------------------------------------------

describe('The command line is checked before any change', () => {
  test('An unknown phase, a source path that does not exist and the other unusable forms: exit 2, nothing asked or changed', async () => {
    const w = world({ checkout: true })
    const before = changed(w)
    for (const [argv, expected] of [
      [['no-such-phase'], /no-such-phase/],
      [['--source', 'fixture=/no/such/file'], /\/no\/such\/file does not exist/],
      [['--source', 'fixture=https://host/repo'], /never a URL/],
      [['--source', `nobody=${FULL.repo}`], /nobody is not a declared target/],
      [['--source', 'fixture'], /is not <target>=<path>/],
      [['--source'], /--source needs/],
      [['--source', `fixture=${FULL.repo}`, '--source', `fixture=${FULL.repo}`], /twice/],
      [['--force'], /unknown option --force/],
      [['a', 'b'], /only one phase/]
    ]) {
      const result = await w.run(argv, { answers: ['disposable', 'y'] })
      assert.equal(result.code, 2, `${argv.join(' ')}: ${result.text}`)
      assert.match(result.text, expected)
      assert.ok(!result.asked)
      assert.deepEqual(result.commands, [])
    }
    assert.deepEqual(changed(w), before)
  })

  test('A source for a checkout that exists, or for a target no task uses: one line, and no clone', async () => {
    const w = world({ ready: true })
    const result = await w.run(['--source', `fixture=${FULL.repo}`, '--source', `kettle=${FULL.repo}`])
    assert.equal(result.code, 0, result.text)
    assert.equal(result.text.match(/--source fixture is not used: the checkout .* exists/g).length, 1)
    assert.match(result.text, /--source kettle is not used: no task of plan-mode-smoke uses kettle/)
    assert.ok(!result.commands.some(isClone))
  })

  test('--help names every argument, what the setup asks and what it never does', async () => {
    const result = await world().run(['--help'])
    assert.equal(result.code, 0)
    for (const word of ['[phase]', '--dry-run', '--yes', '--source <target>=<path>', '--help']) assert.ok(result.text.includes(word), word)
    assert.match(result.text, /^It asks: .*disposable/m)
    assert.match(result.text, /^It never: .*sudo.*token.*model/m)
  })

  test('main never calls process.exit, and importing the file runs nothing', () => {
    assert.doesNotMatch(readFileSync(join(REPO, 'bin', 'setup.mjs'), 'utf8').replace(/\/\/.*|\* .*/g, ''), /process\.exit\(/)
  })
})
