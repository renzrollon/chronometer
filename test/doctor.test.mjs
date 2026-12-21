// Tests for bin/doctor.mjs (spec: runner-lifecycle "Readiness report without a model call", "Row
// shape and exit code", "Secrets are never printed", "Tools resolve where the runs resolve them",
// "Tool requirements", "Account checks", "No stored forge credentials", "Environment checks",
// "Target checkout holds the pinned refs", "Dependency cache row", "Dependency keys are read without
// writing", "Tool requirements", "Work root is usable", "Phase-specific checks", "Egress checks are
// opt-in"; design D21, D24).
//
// Three layers, following test/driver-e2e.test.mjs:
//   1. Each row builder, called with injected observations. No machine is touched.
//   2. `main` called in this process against a throwaway harness root, a fixture HOME, a fetch spy
//      and an injected `exists` / `geteuid`.
//   3. `bin/doctor.mjs` spawned with process.execPath: row ids, statuses that do not depend on the
//      host's own tools, the exit-code contract, the stub `claude` argv log, and a git repository
//      that must be byte-identical after the doctor has read it.
//
// The stub tools in test/fixtures/bin answer `--version` only. A macOS login shell runs
// `path_helper`, which can put system directories ahead of them, so the spawned doctor is not asked
// for exact login-shell versions (design D21).

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import * as doctor from '../bin/doctor.mjs'
import { TASK_SOURCE_COMMIT, recipeHash } from '../lib/catalog.mjs'
import { STATUS } from '../lib/criterion.mjs'
import { DISPOSABLE_RUNNER_VAR, validatePhase } from '../lib/phase.mjs'
import { readTargetDeclarations, snapshotOf } from '../lib/targets.mjs'
import { BASELINE_COMMIT, BASELINE_TAG } from '../targets/kettle/snapshot.mjs'

const {
  API_URL,
  FORGE_CREDENTIAL_FILES,
  FORGE_TOKEN_NAMES,
  PYPI_URLS,
  REQUIREMENTS,
  ROW_IDS,
  armHosts,
  armNeedsTool,
  armToolRow,
  authRow,
  builtinSkillsRow,
  checkoutVarsOf,
  claudeRow,
  collect,
  countRows,
  depsRequirement,
  depsRow,
  disposableMarkerRow,
  exitCodeOf,
  forgeCredentialsRow,
  formatRow,
  highestFloor,
  GIT_FLOOR,
  gitRow,
  isForbiddenLoginName,
  lintPackagesRow,
  lookLogin,
  lookParent,
  loginCleanRow,
  loginProfileOf,
  loginRequirement,
  main,
  meetsFloor,
  namesInEnvOutput,
  netRow,
  nodeFloorOf,
  nodeRow,
  notRootRow,
  otherHomesRow,
  phaseConfigRow,
  probesRow,
  profileNeed,
  redactShellText,
  requirementsFor,
  row,
  staticToolRow,
  targetCheck,
  targetRequirement,
  targetRow,
  targetRowIds,
  toolRow,
  updatesOffRow,
  versionIn,
  workRootRow
} = doctor

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const DOCTOR = join(REPO, 'bin', 'doctor.mjs')
const STUB_BIN = join(HERE, 'fixtures', 'bin')
const CLI = '2.1.307'
const AUTH = 'CLAUDE_CODE_OAUTH_TOKEN'
const TOKEN = 'sk-ant-oat01-DOCTOR-TEST-SECRET-VALUE'
const SELF_UID = process.getuid?.() ?? null

const readJson = (...parts) => JSON.parse(readFileSync(join(REPO, ...parts), 'utf8'))
const TARGETS = readTargetDeclarations().targets
const KETTLE = TARGETS.kettle
const GRIDDLE = TARGETS.griddle
const CHECKOUT_VARS = checkoutVarsOf(TARGETS)
const STATIC_PINS = readJson('graders', 'static-tools.json')
const LINT_NAMES = ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']
const HAS_LOGIN_SHELL = existsSync('/bin/zsh') || existsSync('/bin/bash')

/** `exists` for a machine with neither /bin/zsh nor /bin/bash. */
const noLoginShell = path => path !== '/bin/zsh' && path !== '/bin/bash' && existsSync(path)

// ---------------------------------------------------------------------------------------------
// 1. Row builders with injected observations
// ---------------------------------------------------------------------------------------------

describe('row shape and exit code', () => {
  test('a row is a criterion record with the requirement, and a fix only on a fail', () => {
    const failing = row('tool.git', STATUS.FAIL, 'not found', 'install git')
    assert.equal(failing.id, 'tool.git')
    assert.equal(failing.status, 'fail')
    assert.equal(failing.met, false)
    assert.equal(failing.requirement, REQUIREMENTS['tool.git'])
    assert.equal(failing.fix, 'install git')
    for (const status of [STATUS.PASS, STATUS.UNOBSERVED, STATUS.NOT_APPLICABLE]) {
      const other = row('tool.git', status, 'a reason', 'install git')
      assert.equal(other.fix, null, `a ${status} row carries no fix`)
      assert.equal(other.detail, 'a reason')
    }
    assert.equal(row('tool.git', STATUS.PASS, 'ok').met, true)
    assert.equal(row('tool.git', STATUS.NOT_APPLICABLE, 'x').met, null)
  })

  test('ROW_IDS is the requirement table, one id per runner requirement', () => {
    assert.deepEqual(ROW_IDS, Object.keys(REQUIREMENTS))
    assert.equal(new Set(ROW_IDS).size, ROW_IDS.length)
    for (const id of ['account.not-root', 'account.other-homes', 'account.forge-credentials', 'env.disposable-marker', 'env.auth', 'env.updates-off', 'env.login-clean', 'target.kettle', 'work-root', 'phase.config', 'phase.probes', 'phase.builtin-skills', 'net.api', 'net.github', 'net.pypi']) {
      assert.ok(ROW_IDS.includes(id), `${id} is a row`)
    }
    for (const tool of ['node', 'git', 'claude', 'uv', 'openspec', 'jscpd', 'knip', 'eslint', 'eslint-packages']) assert.ok(ROW_IDS.includes(`tool.${tool}`))
    assert.equal(ROW_IDS.indexOf('tool.eslint-packages'), ROW_IDS.indexOf('tool.eslint') + 1, 'the lint packages follow eslint')
  })

  test('exit 0 with no fail row, whatever else the rows hold', () => {
    const rows = [row('tool.git', STATUS.PASS, 'ok'), row('env.auth', STATUS.UNOBSERVED, 'no phase'), row('tool.uv', STATUS.NOT_APPLICABLE, 'none needs it')]
    assert.equal(exitCodeOf(rows), 0)
    assert.equal(exitCodeOf([]), 0)
  })

  test('exit 1 on one fail row among passes', () => {
    const rows = [row('tool.git', STATUS.PASS, 'ok'), row('tool.node', STATUS.FAIL, 'too old', 'upgrade'), row('tool.uv', STATUS.PASS, 'ok')]
    assert.equal(exitCodeOf(rows), 1)
  })

  test('countRows names every status, even at zero', () => {
    assert.deepEqual(countRows([row('tool.git', STATUS.PASS, 'ok')]), { pass: 1, fail: 0, unobserved: 0, 'n/a': 0 })
    assert.deepEqual(countRows([]), { pass: 0, fail: 0, unobserved: 0, 'n/a': 0 })
  })

  test('formatRow prints status, id, requirement, reason, and the fix on a fail only', () => {
    const failing = formatRow(row('env.updates-off', STATUS.FAIL, 'DISABLE_UPDATES is unset; expected 1', 'export DISABLE_UPDATES=1'))
    const lines = failing.split('\n')
    assert.match(lines[0], /^\[fail\] env\.updates-off — /)
    assert.match(lines[1], /^ {4}DISABLE_UPDATES is unset/)
    assert.equal(lines[2], '    fix: export DISABLE_UPDATES=1')
    assert.equal(formatRow(row('env.updates-off', STATUS.PASS, 'DISABLE_UPDATES is 1')).split('\n').length, 2)
    assert.match(formatRow({ id: 'x', status: 'pass', detail: null }), /no reason recorded/)
  })
})

describe('versions', () => {
  test('versionIn reads the first x.y.z from a tool banner', () => {
    assert.equal(versionIn('v10.12.0'), '10.12.0')
    assert.equal(versionIn('2.1.307 (Claude Code)'), '2.1.307')
    assert.equal(versionIn('uv 0.12.24 (stub)'), '0.12.24')
    assert.equal(versionIn('git version 2.40.1.apple'), '2.40.1')
    assert.equal(versionIn('no digits here'), null)
    assert.equal(versionIn(undefined), null)
  })

  test('nodeFloorOf accepts only a >=x.y range', () => {
    assert.equal(nodeFloorOf('>=22.13'), '22.13')
    assert.equal(nodeFloorOf(' >= v22.13.1 '), '22.13.1')
    assert.equal(nodeFloorOf('^22'), null)
    assert.equal(nodeFloorOf(undefined), null)
  })

  test('the package.json floor is one nodeFloorOf can read', () => {
    assert.equal(nodeFloorOf(readJson('package.json').engines.node), '22.13')
  })

  test('meetsFloor compares numerically, not as text', () => {
    assert.equal(meetsFloor('22.13.0', '22.13'), true)
    assert.equal(meetsFloor('22.12.9', '22.13'), false)
    assert.equal(meetsFloor('24.0.0', '22.13'), true)
    assert.equal(meetsFloor('22.9.0', '22.13'), false)
    assert.equal(meetsFloor('100.0.0', '22.13'), true)
    assert.equal(meetsFloor('not-a-version', '22.13'), false)
  })
})

describe('account rows', () => {
  test('effective uid 0 fails and says why', () => {
    const entry = notRootRow({ euid: 0 })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /root/)
    assert.match(entry.detail, /bypassPermissions/)
    assert.match(entry.fix, /standard \(non-admin\) user/)
  })

  test('a non-root uid passes and a platform with no uid is unobserved', () => {
    assert.equal(notRootRow({ euid: 501 }).status, 'pass')
    assert.equal(notRootRow({ euid: undefined }).status, 'unobserved')
    assert.equal(notRootRow({ euid: null }).status, 'unobserved')
  })

  test('a listable other home fails, naming the folder', () => {
    const entry = otherHomesRow({ homesDir: '/Users', entries: [{ name: 'alice', readable: true }, { name: 'bob', readable: false }] })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /\/Users\/alice/)
    assert.doesNotMatch(entry.detail, /\/Users\/bob/)
    assert.match(entry.fix, /chmod 700\) from \/Users\/alice/)
  })

  test('other homes that cannot be listed pass; no other home passes; an unclear attempt is unobserved', () => {
    assert.equal(otherHomesRow({ homesDir: '/Users', entries: [{ name: 'bob', readable: false }] }).status, 'pass')
    assert.equal(otherHomesRow({ homesDir: '/Users', entries: [] }).status, 'pass')
    const unclear = otherHomesRow({ homesDir: '/Users', entries: [{ name: 'carol', readable: null, error: 'EIO' }] })
    assert.equal(unclear.status, 'unobserved')
    assert.match(unclear.detail, /carol/)
    assert.match(unclear.detail, /EIO/)
  })

  test('a stored GitHub CLI hosts file fails with the logout step', () => {
    const entry = forgeCredentialsRow({ found: ['~/.config/gh/hosts.yml'] })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /hosts\.yml/)
    assert.match(entry.detail, /contents not read/)
    assert.match(entry.fix, /gh auth logout/)
  })

  test('a .git-credentials file and a private key each get their own step', () => {
    const entry = forgeCredentialsRow({ found: ['~/.git-credentials', '~/.ssh/id_ed25519'] })
    assert.equal(entry.status, 'fail')
    assert.match(entry.fix, /delete ~\/\.git-credentials/)
    assert.match(entry.fix, /move private keys out of ~\/\.ssh/)
    assert.doesNotMatch(entry.fix, /gh auth logout/)
  })

  test('a ~/.netrc and a credential-store file under ~/.config/git each fail with a delete step', () => {
    const entry = forgeCredentialsRow({ found: ['~/.config/git/credentials', '~/.netrc'] })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /~\/\.config\/git\/credentials, ~\/\.netrc/)
    assert.match(entry.fix, /delete ~\/\.config\/git\/credentials, ~\/\.netrc/)
    assert.doesNotMatch(entry.fix, /gh auth logout|~\/\.ssh/)
  })

  test('the lstat list covers git\'s credential stores, netrc and the GitHub CLI hosts file', () => {
    assert.deepEqual([...FORGE_CREDENTIAL_FILES], ['.git-credentials', join('.config', 'git', 'credentials'), '.netrc', join('.config', 'gh', 'hosts.yml')])
  })

  test('nothing found passes and says what was not checked; an unreadable path is unobserved', () => {
    const pass = forgeCredentialsRow({ found: [], unread: [] })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /keychain/)
    assert.match(pass.detail, /~\/\.netrc/)
    const unread = forgeCredentialsRow({ found: [], unread: ['~/.ssh (EACCES)'] })
    assert.equal(unread.status, 'unobserved')
    assert.match(unread.detail, /~\/\.ssh \(EACCES\)/)
  })
})

describe('environment rows', () => {
  test('the disposable marker missing fails and says the driver would refuse every phase', () => {
    const entry = disposableMarkerRow({ env: {} })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /would refuse every phase/)
    assert.match(entry.fix, new RegExp(`${DISPOSABLE_RUNNER_VAR}=1`))
  })

  test('the disposable marker set passes', () => {
    assert.equal(disposableMarkerRow({ env: { [DISPOSABLE_RUNNER_VAR]: '1' } }).status, 'pass')
    assert.equal(disposableMarkerRow({ env: { [DISPOSABLE_RUNNER_VAR]: '1' }, phase: { permissionMode: 'bypassPermissions' } }).status, 'pass')
    assert.equal(disposableMarkerRow({ env: { [DISPOSABLE_RUNNER_VAR]: 'yes' } }).status, 'fail')
  })

  test('auth: no phase names a variable is unobserved; set passes without showing the value', () => {
    assert.equal(authRow({ env: {}, authVars: [] }).status, 'unobserved')
    const pass = authRow({ env: { [AUTH]: TOKEN }, authVars: [AUTH] })
    assert.equal(pass.status, 'pass')
    assert.ok(pass.detail.includes(AUTH))
    assert.ok(!JSON.stringify(pass).includes(TOKEN))
  })

  test('auth: unset or empty fails, naming the variable and never a value', () => {
    for (const env of [{}, { [AUTH]: '' }]) {
      const entry = authRow({ env, authVars: [AUTH] })
      assert.equal(entry.status, 'fail')
      assert.ok(entry.detail.includes(AUTH))
      assert.match(entry.fix, /claude setup-token/)
    }
  })

  test('auth: a second variable that is unset fails the row even when the first is set', () => {
    const entry = authRow({ env: { [AUTH]: TOKEN }, authVars: [AUTH, 'ANTHROPIC_API_KEY'] })
    assert.equal(entry.status, 'fail')
    assert.ok(entry.detail.includes('ANTHROPIC_API_KEY'))
    assert.ok(!entry.detail.includes(TOKEN))
  })

  test('DISABLE_UPDATES must be exactly 1', () => {
    assert.equal(updatesOffRow({ value: '1' }).status, 'pass')
    const unset = updatesOffRow({ value: undefined })
    assert.equal(unset.status, 'fail')
    assert.match(unset.detail, /unset/)
    assert.match(updatesOffRow({ value: '0' }).detail, /not 1/)
  })

  test('which login-shell names are forbidden', () => {
    assert.deepEqual(CHECKOUT_VARS, ['GRIDDLE_REPO', 'KETTLE_REPO'], 'the declared checkout variables, in target name order')
    assert.equal(isForbiddenLoginName('KETTLE_REPO', [], CHECKOUT_VARS), true)
    assert.equal(isForbiddenLoginName('GRIDDLE_REPO', [], CHECKOUT_VARS), true)
    assert.equal(isForbiddenLoginName('GRIDDLE_REPO', []), false, 'no declared target, no checkout variable')
    assert.equal(isForbiddenLoginName('OTHER_REPO', [], CHECKOUT_VARS), false)
    assert.equal(isForbiddenLoginName('ANTHROPIC_BASE_URL'), true)
    assert.equal(isForbiddenLoginName('CLAUDE_CONFIG_DIR'), true)
    assert.equal(isForbiddenLoginName('MY_TOKEN', ['MY_TOKEN']), true)
    assert.equal(isForbiddenLoginName('MY_TOKEN', []), false)
    assert.equal(isForbiddenLoginName('PATH'), false)
    assert.equal(isForbiddenLoginName('FOO'), false)
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) assert.equal(isForbiddenLoginName(name), true, name)
    assert.deepEqual([...FORGE_TOKEN_NAMES], ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'CHRONOMETER_TARGETS_TOKEN'])
    assert.equal(isForbiddenLoginName('GH_HOST'), false)
  })

  test('a profile that exports a git-host token fails, naming it and saying never to set it', () => {
    const entry = loginCleanRow({ passed: ['HOME'], printed: ['HOME', 'GH_TOKEN', 'GITHUB_TOKEN'], authVars: [AUTH], profile: '~/.zprofile' })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /GH_TOKEN, GITHUB_TOKEN/)
    assert.match(entry.fix, /never set GH_TOKEN, GITHUB_TOKEN on the runner/)
    const pass = loginCleanRow({ passed: ['HOME'], printed: ['HOME'], authVars: [AUTH], profile: '~/.zprofile' })
    assert.match(pass.detail, /GH_TOKEN/)
    assert.doesNotMatch(loginCleanRow({ passed: ['HOME'], printed: ['HOME', 'KETTLE_REPO'], authVars: [AUTH], checkoutVars: CHECKOUT_VARS, profile: '~/.zprofile' }).fix, /never set/)
  })

  test('namesInEnvOutput keeps names and drops values and continuation lines', () => {
    const names = namesInEnvOutput('A=1\nB=secret-value\ncontinuation of B\n=bad\n1BAD=x\nC_2=\n')
    assert.deepEqual(names.sort(), ['A', 'B', 'C_2'])
    assert.deepEqual(namesInEnvOutput(undefined), [])
  })

  test('a profile that exports KETTLE_REPO fails, naming the variable and where to remove it', () => {
    const entry = loginCleanRow({ passed: ['HOME', 'PATH'], printed: ['HOME', 'PATH', 'KETTLE_REPO', 'SHLVL'], authVars: [AUTH], checkoutVars: CHECKOUT_VARS, profile: '~/.zprofile' })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /KETTLE_REPO/)
    assert.match(entry.detail, /values not shown/)
    assert.doesNotMatch(entry.detail, /SHLVL/)
    assert.match(entry.fix, /~\/\.zprofile/)
  })

  test('a profile that exports another target\'s checkout variable fails too, and the pass names every declared variable', () => {
    const entry = loginCleanRow({ passed: ['HOME'], printed: ['HOME', 'GRIDDLE_REPO'], authVars: [AUTH], checkoutVars: CHECKOUT_VARS, profile: '~/.zprofile' })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /GRIDDLE_REPO/)
    assert.doesNotMatch(entry.detail, /KETTLE_REPO/)
    assert.match(entry.fix, /GRIDDLE_REPO or KETTLE_REPO when needed/)
    assert.equal(entry.requirement, loginRequirement(CHECKOUT_VARS))
    const pass = loginCleanRow({ passed: ['HOME'], printed: ['HOME'], authVars: [AUTH], checkoutVars: CHECKOUT_VARS, profile: '~/.zprofile' })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /GRIDDLE_REPO, KETTLE_REPO/)
  })

  test('a profile that adds an auth variable, ANTHROPIC_* or CLAUDE_* fails', () => {
    for (const name of [AUTH, 'ANTHROPIC_BASE_URL', 'CLAUDE_SOMETHING']) {
      const entry = loginCleanRow({ passed: ['HOME'], printed: ['HOME', name], authVars: [AUTH], profile: '~/.profile' })
      assert.equal(entry.status, 'fail', name)
      assert.ok(entry.detail.includes(name))
    }
  })

  test('names the harness itself passed are not the profile\'s doing', () => {
    const entry = loginCleanRow({ passed: ['HOME', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY'], printed: ['HOME', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'FOO'], authVars: [AUTH], profile: '~/.profile' })
    assert.equal(entry.status, 'pass')
  })

  test('a login shell that printed nothing is unobserved, with the reason it was given', () => {
    const entry = loginCleanRow({ passed: [], printed: null, unobservedReason: 'neither /bin/zsh nor /bin/bash exists', authVars: [], profile: 'none' })
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /neither \/bin\/zsh nor \/bin\/bash/)
  })
})

describe('tool rows', () => {
  const found = (path, version) => ({ path, version, printed: `v${version}` })

  test('a login-shell claude that shadows the pinned one fails, naming both paths and the pin', () => {
    const entry = claudeRow({ parent: found('/opt/pinned/claude', CLI), login: found('/usr/local/bin/claude', '2.0.0'), pins: [CLI] })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /doctor PATH: \/opt\/pinned\/claude 2\.1\.307/)
    assert.match(entry.detail, /login shell: \/usr\/local\/bin\/claude 2\.0\.0/)
    assert.match(entry.detail, new RegExp(`pin ${CLI.replaceAll('.', '\\.')}`))
    assert.match(entry.fix, new RegExp(`claude-code@${CLI.replaceAll('.', '\\.')}`))
  })

  test('the pinned claude in both environments passes', () => {
    assert.equal(claudeRow({ parent: found('/a/claude', CLI), login: found('/a/claude', CLI), pins: [CLI] }).status, 'pass')
  })

  test('claude: no pin in scope and conflicting pins are unobserved, never a guess', () => {
    const none = claudeRow({ pins: [] })
    assert.equal(none.status, 'unobserved')
    const two = claudeRow({ pins: ['2.1.307', '2.2.0'] })
    assert.equal(two.status, 'unobserved')
    assert.match(two.detail, /2\.1\.307, 2\.2\.0/)
  })

  test('claude: a refused assertClaudeCli is the fail reason; a missing login claude fails', () => {
    const refused = claudeRow({ parent: { failed: 'claude at /x/claude is version 2.0.0 but the phase pins 2.1.307' }, login: found('/x/claude', CLI), pins: [CLI] })
    assert.equal(refused.status, 'fail')
    assert.match(refused.detail, /is version 2\.0\.0 but the phase pins 2\.1\.307/)
    const missing = claudeRow({ parent: found('/x/claude', CLI), login: { missing: true }, pins: [CLI] })
    assert.equal(missing.status, 'fail')
    assert.match(missing.detail, /login shell: not found/)
  })

  test('eslint at another version fails the doctor PATH and names the pin', () => {
    const entry = staticToolRow({ tool: 'eslint', pin: STATIC_PINS.eslint, parent: found('/p/eslint', '9.0.0'), login: found('/p/eslint', STATIC_PINS.eslint) })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /9\.0\.0/)
    assert.ok(entry.detail.includes(`pin ${STATIC_PINS.eslint}`))
    assert.equal(entry.fix, `npm install -g eslint@${STATIC_PINS.eslint}`)
  })

  test('a static tool: the login shell is reported but never required', () => {
    const entry = staticToolRow({ tool: 'knip', pin: STATIC_PINS.knip, parent: found('/p/knip', STATIC_PINS.knip), login: { missing: true } })
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /login shell \(reported, not required\): not found/)
  })

  test('a static tool that prints no version fails and shows what it printed', () => {
    const entry = staticToolRow({ tool: 'jscpd', pin: STATIC_PINS.jscpd, parent: { path: '/p/jscpd', version: null, printed: 'banner without digits' }, login: { missing: true } })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /printed no version: banner without digits/)
  })

  test('a tool whose --version failed, and a lookup that could not run', () => {
    const failed = toolRow({ id: 'tool.git', parent: { path: '/x/git', error: 'exit 1' }, login: found('/x/git', '2.40.0'), need: { kind: 'present' }, fix: 'install git' })
    assert.equal(failed.status, 'fail')
    assert.match(failed.detail, /\/x\/git --version failed \(exit 1\)/)
    const unseen = toolRow({ id: 'tool.git', parent: found('/x/git', '2.40.0'), login: { unobserved: 'no shell' }, need: { kind: 'present' }, fix: 'install git' })
    assert.equal(unseen.status, 'unobserved')
    assert.match(unseen.detail, /unobserved \(no shell\)/)
    const never = toolRow({ id: 'tool.git', need: { kind: 'present' }, fix: 'x' })
    assert.equal(never.status, 'unobserved')
  })

  test('a fail outranks an unobserved part', () => {
    const entry = toolRow({ id: 'tool.git', parent: { missing: true }, login: { unobserved: 'no shell' }, need: { kind: 'present' }, fix: 'install git' })
    assert.equal(entry.status, 'fail')
  })

  test('node: below the floor in either environment fails; at or above passes; no floor is unobserved', () => {
    assert.equal(nodeRow({ parent: found('/n/node', '22.20.0'), login: found('/n/node', '22.20.0'), floor: '22.13' }).status, 'pass')
    const loginOld = nodeRow({ parent: found('/n/node', '22.20.0'), login: found('/old/node', '22.12.0'), floor: '22.13' })
    assert.equal(loginOld.status, 'fail')
    assert.match(loginOld.detail, /floor >=22\.13/)
    const none = nodeRow({ parent: found('/n/node', '22.20.0'), login: found('/n/node', '22.20.0'), floor: null, floorError: 'package.json could not be read' })
    assert.equal(none.status, 'unobserved')
    assert.match(none.detail, /could not be read/)
  })

  test('node: the floor is the highest among the harness and the targets in scope, and the row says who sets it', () => {
    assert.deepEqual(highestFloor([{ who: 'the harness', floor: '22.13' }, { who: 'target kettle', floor: '20.0.0' }]), { floor: '22.13', setBy: ['the harness'] })
    assert.deepEqual(highestFloor([{ who: 'the harness', floor: '22.13' }, { who: 'target griddle', floor: '26.0.0' }]), { floor: '26.0.0', setBy: ['target griddle'] })
    assert.deepEqual(highestFloor([{ who: 'the harness', floor: '26.0' }, { who: 'target griddle', floor: '26.0.0' }]).setBy, ['the harness', 'target griddle'], 'a tie names both')
    assert.equal(highestFloor([]), null)

    const floors = [{ who: 'the harness', floor: '22.13' }, { who: 'target griddle', floor: '26.0.0' }]
    const { floor, setBy } = highestFloor(floors)
    const onNode22 = nodeRow({ parent: found('/n/node', '22.20.0'), login: found('/n/node', '22.20.0'), floor, setBy, floors })
    assert.equal(onNode22.status, 'fail')
    assert.match(onNode22.detail, /floor >=26\.0\.0/)
    assert.match(onNode22.detail, /floor set by target griddle/)
    assert.match(onNode22.detail, /22\.20\.0/)
    assert.match(onNode22.fix, /Node 26\.0\.0 or later.*target griddle needs it/)
    const onNode26 = nodeRow({ parent: found('/n/node', '26.1.0'), login: found('/n/node', '26.1.0'), floor, setBy, floors })
    assert.equal(onNode26.status, 'pass')
    const harnessOnly = nodeRow({ parent: found('/n/node', '22.12.0'), login: found('/n/node', '22.12.0'), floor: '22.13', setBy: ['the harness'], floors: [{ who: 'the harness', floor: '22.13' }] })
    assert.match(harnessOnly.detail, /floor set by the harness/)
    assert.doesNotMatch(harnessOnly.fix, /need/)
  })

  test('git must be 2.31.0 or later in both environments, the first that reads GIT_CONFIG_COUNT', () => {
    assert.equal(GIT_FLOOR, '2.31.0')
    assert.equal(gitRow({ parent: found('/g/git', '2.50.1'), login: found('/g/git', '2.31.0') }).status, 'pass')
    assert.equal(gitRow({ parent: { missing: true }, login: found('/g/git', '2.40.0') }).status, 'fail')
    const old = gitRow({ parent: found('/usr/bin/git', '2.50.1'), login: found('/usr/local/bin/git', '2.25.1') })
    assert.equal(old.status, 'fail')
    assert.match(old.detail, /\/usr\/local\/bin\/git 2\.25\.1.*floor >=2\.31\.0/)
    assert.match(old.fix, /2\.31\.0 or later/)
    assert.match(REQUIREMENTS['tool.git'], /2\.31\.0 or later/)
  })

  test('uv and openspec are n/a when no arm in scope needs them (vibe plus plan-mode)', () => {
    for (const tool of ['uv', 'openspec']) {
      const entry = armToolRow({ tool, needing: [], wouldNeed: tool === 'uv' ? ['spec-kit'] : ['interlock'], pins: {} })
      assert.equal(entry.status, 'n/a', tool)
      assert.equal(entry.met, null)
      assert.match(entry.detail, new RegExp(`no arm in scope needs ${tool}`))
      assert.match(entry.detail, tool === 'uv' ? /spec-kit would/ : /interlock would/)
    }
  })

  test('uv or openspec with an unreadable arm out of scope is unobserved, not n/a', () => {
    const entry = armToolRow({ tool: 'uv', needing: [], wouldNeed: [], pins: {}, unreadArms: ['ghost'] })
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /arms\/ghost/)
  })

  test('uv: the arm pin is the requirement in both environments', () => {
    const ok = armToolRow({ tool: 'uv', needing: ['spec-kit'], wouldNeed: ['spec-kit'], pins: { 'spec-kit': '0.12.24' }, parent: found('/u/uv', '0.12.24'), login: found('/u/uv', '0.12.24') })
    assert.equal(ok.status, 'pass')
    assert.match(ok.detail, /needed by spec-kit/)
    const wrong = armToolRow({ tool: 'uv', needing: ['spec-kit'], wouldNeed: ['spec-kit'], pins: { 'spec-kit': '0.12.24' }, parent: found('/u/uv', '0.11.0'), login: found('/u/uv', '0.12.24') })
    assert.equal(wrong.status, 'fail')
    assert.match(wrong.fix, /uv 0\.12\.24/)
  })

  test('uv: the fix points at the setup script and its checked archive, never a bare curl | sh', () => {
    for (const pins of [{ 'spec-kit': '0.12.24' }, {}]) {
      const entry = armToolRow({ tool: 'uv', needing: ['spec-kit'], wouldNeed: ['spec-kit'], pins, parent: { missing: true }, login: { missing: true } })
      assert.equal(entry.status, 'fail')
      assert.match(entry.fix, /release archive/)
      assert.match(entry.fix, /sh setup\.sh <phase>/)
      assert.match(entry.fix, /\.sha256/)
      assert.doesNotMatch(entry.fix, /\| *sh/)
    }
  })

  test('openspec: an arm that declares no pin only needs the tool present', () => {
    const entry = armToolRow({ tool: 'openspec', needing: ['interlock'], wouldNeed: ['interlock'], pins: {}, parent: found('/o/openspec', '9.9.9'), login: found('/o/openspec', '9.9.9') })
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /requires present/)
  })

  test('arms that pin different versions of the tool fail, naming each arm and pin', () => {
    const entry = armToolRow({ tool: 'uv', needing: ['a', 'b'], wouldNeed: ['a', 'b'], pins: { a: '1.0.0', b: '2.0.0' }, parent: found('/u/uv', '1.0.0'), login: found('/u/uv', '1.0.0') })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /a 1\.0\.0, b 2\.0\.0/)
    assert.match(entry.fix, /make the arms pin one version; one binary serves every arm on the runner/)
  })

  test('interlock 2.3.0 and openspec 2.0.0 fail the tool.openspec row with both arms and versions', () => {
    const entry = armToolRow({ tool: 'openspec', needing: ['interlock', 'openspec'], wouldNeed: ['interlock', 'openspec'], pins: { interlock: '2.3.0', openspec: '2.0.0' }, parent: found('/o/openspec', '2.3.0'), login: found('/o/openspec', '2.3.0') })
    assert.equal(entry.id, 'tool.openspec')
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /interlock 2\.3\.0/)
    assert.match(entry.detail, /openspec 2\.0\.0/)
    assert.match(entry.fix, /one version/)
  })

  test('interlock and openspec both on 2.3.0 require 2.3.0 and name both arms as needing it', () => {
    const entry = armToolRow({ tool: 'openspec', needing: ['interlock', 'openspec'], wouldNeed: ['interlock', 'openspec'], pins: { interlock: '2.3.0', openspec: '2.3.0' }, parent: found('/o/openspec', '2.3.0'), login: found('/o/openspec', '2.3.0') })
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /requires pin 2\.3\.0/)
    assert.match(entry.detail, /needed by interlock, openspec/)
  })

  test('the shipped arms: spec-kit needs uv and interlock needs openspec; vibe and plan-mode need neither', () => {
    const load = name => ({ arm: readJson('arms', name, 'arm.json'), setup: readFileSync(join(REPO, 'arms', name, 'setup.sh'), 'utf8') })
    assert.equal(armNeedsTool(load('spec-kit'), 'uv'), true)
    assert.equal(armNeedsTool(load('interlock'), 'openspec'), true)
    for (const name of ['vibe', 'plan-mode']) {
      assert.equal(armNeedsTool(load(name), 'uv'), false, `${name} uv`)
      assert.equal(armNeedsTool(load(name), 'openspec'), false, `${name} openspec`)
    }
    assert.equal(armHosts(load('spec-kit')).pypi, true)
    assert.deepEqual(armHosts(load('vibe')), { github: [], pypi: false })
    assert.deepEqual(armHosts(load('interlock')).github, ['https://github.com'])
  })
})

describe('lookups with injected spawn and exists', () => {
  const allExist = () => true

  test('lookParent reads the stub uv, which prints the arm pin', () => {
    const got = lookParent('uv', { env: { PATH: STUB_BIN }, runEnv: { PATH: process.env.PATH } })
    assert.equal(got.path, join(STUB_BIN, 'uv'))
    assert.equal(got.version, readJson('arms', 'spec-kit', 'arm.json').pins.uv)
  })

  test('lookParent reports a tool that is not on the PATH', () => {
    assert.deepEqual(lookParent('no-such-tool-xyz', { env: { PATH: STUB_BIN }, runEnv: { PATH: process.env.PATH } }), { missing: true })
    assert.deepEqual(lookParent('uv', { env: { PATH: '' }, runEnv: {} }), { missing: true })
  })

  test('lookLogin with neither /bin/zsh nor /bin/bash is unobserved and spawns nothing', () => {
    let spawned = 0
    const got = lookLogin('git', { loginEnv: {}, exists: path => path !== '/bin/zsh' && path !== '/bin/bash', spawn: () => ((spawned += 1), {}) })
    assert.match(got.unobserved, /neither \/bin\/zsh nor \/bin\/bash exists/)
    assert.equal(spawned, 0)
  })

  test('lookLogin starts a login shell and parses the path and version', () => {
    let seen
    const got = lookLogin('git', {
      loginEnv: { PATH: '/usr/bin' },
      exists: allExist,
      spawn: (file, args) => {
        seen = [file, ...args]
        return { status: 0, stdout: '/usr/bin/git\ngit version 2.40.1\n', stderr: '' }
      }
    })
    assert.deepEqual(got, { path: '/usr/bin/git', version: '2.40.1', printed: 'git version 2.40.1' })
    assert.deepEqual(seen.slice(0, 2), ['/bin/zsh', '-l'])
  })

  test('lookLogin: a timeout and a signal are unobserved; nothing found is missing; a failing --version is an error', () => {
    const timeout = lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) }) })
    assert.match(timeout.unobserved, /timed out after 30 s/)
    const killed = lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: null, signal: 'SIGKILL', stdout: '' }) })
    assert.match(killed.unobserved, /killed by SIGKILL/)
    assert.deepEqual(lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: 1, stdout: '', stderr: '' }) }), { missing: true })
    assert.match(lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: 0, stdout: '', stderr: '' }) }).unobserved, /printed no path for git/)
    const failing = lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: 3, stdout: '/usr/bin/git\n', stderr: 'boom' }) })
    assert.equal(failing.path, '/usr/bin/git')
    assert.match(failing.error, /exit 3: boom/)
  })

  test('lookLogin: only exit 1 with empty stderr is missing; any other exit before a path is unobserved with its status', () => {
    const look = run => lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ stdout: '', stderr: '', ...run }) })
    assert.deepEqual(look({ status: 1 }), { missing: true })
    assert.deepEqual(look({ status: 1, stderr: '  \n' }), { missing: true })
    const profileError = look({ status: 1, stderr: '/h/.zprofile:3: no such file or directory: /h/.cargo/env' })
    assert.match(profileError.unobserved, /^the login shell exited 1 before printing a path for git: \/h\/\.zprofile:3: no such file/)
    assert.equal(profileError.missing, undefined)
    assert.match(look({ status: 2 }).unobserved, /^the login shell exited 2 before printing a path for git$/)
    assert.match(look({ status: 127, stderr: 'zsh: command not found: brew' }).unobserved, /exited 127 .*command not found: brew/)
  })

  test('the inner lookup script exits 1 with no output when the tool is absent, under every /bin shell here', () => {
    let script
    lookLogin('no-such-tool-xyz', { loginEnv: {}, exists: allExist, spawn: (file, args) => ((script = args[args.indexOf('/bin/sh') + 2]), { status: 1, stdout: '', stderr: '' }) })
    assert.match(script, /command -v "\$1"/)
    const shells = ['/bin/sh', '/bin/dash', '/bin/bash', '/bin/zsh'].filter(shell => existsSync(shell))
    assert.ok(shells.length > 0)
    for (const shell of shells) {
      const run = spawnSync(shell, ['-c', script, 'sh', 'no-such-tool-xyz'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
      assert.equal(run.status, 1, `${shell}: dash's own command -v exits 127, so the script must exit 1 itself`)
      assert.equal(run.stdout, '', shell)
      assert.equal(run.stderr, '', shell)
    }
  })

  test('redactShellText drops assignment values and sk-ant- tokens, and keeps the rest', () => {
    assert.equal(redactShellText('+export X=probe-secret'), '+export X=…')
    assert.equal(redactShellText('+/h/.zprofile:1> export X=probe-secret'), '+/h/.zprofile:1> export X=…')
    assert.equal(redactShellText("+zsh:1> export X='probe secret'"), '+zsh:1> export X=…')
    assert.equal(redactShellText("+ export 'X=probe secret'"), "+ export 'X=…'")
    assert.equal(redactShellText('Y="two words" Z=3'), 'Y=… Z=…')
    assert.equal(redactShellText('echo sk-ant-oat01-abc done'), 'echo sk-ant-… done')
    assert.equal(redactShellText('zsh: command not found: brew'), 'zsh: command not found: brew')
    for (const text of ['+export X=probe-secret', 'sk-ant-oat01-abc', "+ export 'X=probe secret'"]) {
      assert.doesNotMatch(redactShellText(text), /probe|secret|oat01|abc/, text)
    }
  })

  test('lookLogin redacts login-shell stderr on a non-zero exit, with or without a path', () => {
    const stderr = '+export X=probe-secret\nsk-ant-oat01-abc\nprofile broke'
    const withPath = lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: 3, stdout: '/usr/bin/git\n', stderr }) })
    const noPath = lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ status: 3, stdout: '', stderr }) })
    for (const text of [withPath.error, noPath.unobserved]) {
      assert.match(text, /X=…/)
      assert.match(text, /sk-ant-…/)
      assert.match(text, /profile broke/)
      assert.doesNotMatch(text, /probe-secret|oat01-abc/)
    }
  })

  test('after one login-shell lookup times out, the next ones are not started and name the first', () => {
    const timeout = () => ({ error: Object.assign(new Error('spawnSync /bin/zsh ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGTERM' })
    let spawned = 0
    const spawn = () => ((spawned += 1), timeout())
    const gate = { timedOut: null }
    const first = lookLogin('node', { loginEnv: {}, exists: allExist, spawn, gate })
    assert.match(first.unobserved, /login-shell lookup of node failed: timed out after 30 s/)
    for (const tool of ['git', 'claude', 'uv']) {
      const later = lookLogin(tool, { loginEnv: {}, exists: allExist, spawn, gate })
      assert.match(later.unobserved, /^not started: the login-shell lookup of node timed out after 30 s earlier in this pass/, tool)
    }
    assert.equal(spawned, 1)
    // A failure other than a timeout does not trip the gate.
    const other = { timedOut: null }
    lookLogin('git', { loginEnv: {}, exists: allExist, spawn: () => ({ error: new Error('EACCES') }), gate: other })
    assert.equal(other.timedOut, null)
  })

  test('loginProfileOf names the profile the operator guide writes', () => {
    assert.equal(loginProfileOf({ exists: allExist, home: '/h' }).profile, '~/.zprofile')
    const bash = loginProfileOf({ exists: path => path === '/bin/bash', home: '/h' })
    assert.equal(bash.profile, '~/.profile')
    const bashWithProfile = loginProfileOf({ exists: path => path === '/bin/bash' || path === '/h/.bash_profile', home: '/h' })
    assert.match(bashWithProfile.profile, /source/)
    const none = loginProfileOf({ exists: () => false, home: '/h' })
    assert.equal(none.profile, 'none')
    assert.match(none.shell, /no login shell/)
  })
})

describe('target and work-root rows', () => {
  const REPO_PATH = '/k/kettle'
  const kettleRow = observed => targetRow({ target: KETTLE, repo: REPO_PATH, usedBy: ['T1'], ...observed })
  const pinned = resolved => [{ ref: BASELINE_TAG, commit: BASELINE_COMMIT, resolved }]
  const sourceCommit = resolved => [{ commit: TASK_SOURCE_COMMIT, resolved }]
  /** The finding `targetReadiness` returns for a ref that does not resolve. */
  const unresolved = rev => ({ kind: 'commit-unresolved', task: 'T1', target: 'kettle', message: `target kettle: ${rev} does not resolve to a commit in the checkout ${REPO_PATH}`, fix: `fetch it into ${REPO_PATH}` })
  const missingCheckout = { kind: 'checkout-missing', task: null, target: 'kettle', message: `target kettle: the checkout ${REPO_PATH} does not exist`, fix: 'clone it there, or set KETTLE_REPO' }

  test('a checkout with the baseline tag but no task commit fails, naming the missing commit only', () => {
    const entry = kettleRow({ pins: pinned(BASELINE_COMMIT), taskCommits: sourceCommit(false) })
    assert.equal(entry.id, 'target.kettle')
    assert.equal(entry.status, 'fail')
    assert.ok(entry.detail.includes(TASK_SOURCE_COMMIT))
    assert.match(entry.detail, /is missing/)
    assert.doesNotMatch(entry.detail, /does not resolve/)
    assert.doesNotMatch(entry.detail, /harness pins/)
    assert.match(entry.fix, /no --single-branch, no --depth/)
    assert.match(entry.fix, /export KETTLE_REPO per session only/)
  })

  test('a checkout with the tag at another commit, and one with no tag, each fail', () => {
    const moved = kettleRow({ pins: pinned('f'.repeat(40)), taskCommits: sourceCommit(true) })
    assert.equal(moved.status, 'fail')
    assert.ok(moved.detail.includes(BASELINE_COMMIT))
    assert.match(moved.detail, /resolves to f{12}, but the harness pins /)
    const untagged = kettleRow({ findings: [unresolved(BASELINE_TAG)], taskCommits: sourceCommit(true) })
    assert.equal(untagged.status, 'fail')
    assert.ok(untagged.detail.includes(`${BASELINE_TAG} does not resolve`))
    assert.ok(!untagged.detail.includes('the checkout /k/kettle'), 'the repo is named once, at the front')
    const absent = kettleRow({ findings: [missingCheckout] })
    assert.equal(absent.status, 'fail')
    assert.equal(absent.detail, `the kettle checkout ${REPO_PATH} does not exist`)
  })

  test('with the pins injected, a matching checkout passes', () => {
    const pins = [{ ref: 'demo-baseline', commit: 'abcdef', resolved: 'abcdef0123456789' }]
    assert.equal(kettleRow({ pins, taskCommits: [{ commit: '123456', resolved: true }] }).status, 'pass')
    assert.equal(kettleRow({ pins, taskCommits: [{ commit: '123456', resolved: false }] }).status, 'fail')
    assert.equal(kettleRow({ pins: [{ ...pins[0], resolved: '0000000000' }], taskCommits: [{ commit: '123456', resolved: true }] }).status, 'fail')
  })

  test('the real pins pass when both resolve', () => {
    const entry = kettleRow({ pins: pinned(BASELINE_COMMIT), taskCommits: sourceCommit(true) })
    assert.equal(entry.status, 'pass')
    assert.equal(entry.detail, `${REPO_PATH}: ${BASELINE_TAG} is ${BASELINE_COMMIT}, ${TASK_SOURCE_COMMIT} resolves`)
    assert.equal(entry.requirement, REQUIREMENTS['target.kettle'])
    assert.ok(entry.requirement.includes(`${BASELINE_TAG} at ${BASELINE_COMMIT}`), 'built from the declaration')
  })

  test('a target no task in scope uses is n/a with that reason; an unreadable task makes it unobserved instead', () => {
    const unused = targetRow({ target: GRIDDLE, repo: '/k/griddle' })
    assert.equal(unused.status, 'n/a')
    assert.equal(unused.detail, 'no task in scope uses griddle')
    const unknown = targetRow({ target: GRIDDLE, repo: '/k/griddle', unreadTasks: ['K1'] })
    assert.equal(unknown.status, 'unobserved')
    assert.match(unknown.detail, /tasks\/K1\/task\.json/)
  })

  test('a griddle checkout is checked for the commits its tasks name, with the clone fix naming its variable', () => {
    const entry = targetRow({ target: GRIDDLE, repo: '/k/griddle', usedBy: ['K1'], findings: [{ kind: 'commit-unresolved', task: 'K1', target: 'griddle', message: `target griddle: ${'a'.repeat(40)} does not resolve to a commit in the checkout /k/griddle`, fix: 'fetch it' }] })
    assert.equal(entry.id, 'target.griddle')
    assert.equal(entry.status, 'fail')
    assert.ok(entry.detail.includes(`${'a'.repeat(40)} does not resolve`))
    assert.match(entry.fix, /clone griddle with every branch and tag/)
    assert.match(entry.fix, /export GRIDDLE_REPO per session only/)
    assert.equal(targetRow({ target: GRIDDLE, repo: '/k/griddle', usedBy: ['K1'] }).status, 'pass')
  })

  test('a work root owned by another uid (EACCES) fails, naming the owner and the cleanup', () => {
    const entry = workRootRow({
      workRoot: '/tmp/chronometer-work',
      exists: true,
      probe: { ok: false, code: 'EACCES', message: "EACCES: permission denied, mkdtemp '/tmp/chronometer-work/doctor-XXXXXX'", ownerUid: 0, ownerName: 'root', selfUid: 501 }
    })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /owned by uid 0 \(root\)/)
    assert.match(entry.detail, /uid 501/)
    assert.match(entry.fix, /bin\/clean\.mjs/)
    assert.equal(entry.workRoot, '/tmp/chronometer-work')
  })

  test('EPERM is treated like EACCES; another error code is a plain failure to create', () => {
    const eperm = workRootRow({ workRoot: '/w', exists: true, probe: { ok: false, code: 'EPERM', message: 'x', ownerUid: null } })
    assert.match(eperm.detail, /an unknown owner/)
    const other = workRootRow({ workRoot: '/w', exists: true, probe: { ok: false, code: 'ENOSPC', message: 'no space' } })
    assert.equal(other.status, 'fail')
    assert.match(other.detail, /could not create and remove a directory in it: no space/)
  })

  test('an existing writable work root passes; a file in its place fails', () => {
    assert.equal(workRootRow({ workRoot: '/w', exists: true, probe: { ok: true } }).status, 'pass')
    const file = workRootRow({ workRoot: '/w', exists: true, isDirectory: false })
    assert.equal(file.status, 'fail')
    assert.match(file.detail, /not a directory/)
  })

  test('a missing work root under a writable ancestor passes and says nothing was created', () => {
    const entry = workRootRow({ workRoot: '/tmp/a/b/c', exists: false, ancestor: { path: '/tmp', writable: true } })
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /nothing was created/)
  })

  test('a missing work root under an unwritable ancestor fails; with no ancestor it is unobserved', () => {
    const entry = workRootRow({ workRoot: '/root-only/work', exists: false, ancestor: { path: '/root-only', writable: false, message: 'EACCES' } })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /\(EACCES\)/)
    assert.equal(workRootRow({ workRoot: '/w', exists: false }).status, 'unobserved')
  })

  test('a work root inside a protected root is refused with the reason', () => {
    const entry = workRootRow({ workRoot: '/repo/runs/x', refused: 'refusing to use /repo/runs/x as a scratch root', exists: false })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /refusing to use/)
  })
})

describe('phase rows', () => {
  test('phases/phase-0.json lists every null cap by name', () => {
    const phase = readJson('phases', 'phase-0.json')
    const entry = phaseConfigRow({ given: true, phase })
    assert.equal(entry.status, 'fail')
    for (const cap of ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) {
      assert.ok(entry.detail.includes(cap), `${cap} is listed`)
    }
    assert.match(entry.detail, /phase phase-0/)
    assert.deepEqual(validatePhase(phase).errors.length, 4)
    assert.match(entry.fix, /caps ship null/)
  })

  test('a valid phase passes', () => {
    const phase = readJson('phases', 'plan-mode-vs-vibe.json')
    const entry = phaseConfigRow({ given: true, phase })
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /plan-mode-vs-vibe/)
  })

  test('no phase given: the three phase rows are unobserved with the same reason', () => {
    for (const entry of [phaseConfigRow({ given: false }), probesRow({ given: false }), builtinSkillsRow({ given: false })]) {
      assert.equal(entry.status, 'unobserved')
      assert.equal(entry.detail, 'no phase given')
    }
  })

  test('probes: a refusal fails, an ungated phase is n/a, verdicts pass', () => {
    const refused = probesRow({ given: true, result: { refused: 'phase-0 is refused: probes/exit-plan-mode/ holds no verdict; run `node bin/probe.mjs exit-plan-mode`' } })
    assert.equal(refused.status, 'fail')
    assert.match(refused.fix, /bin\/probe\.mjs/)
    const none = probesRow({ given: true, result: { verdicts: {} } })
    assert.equal(none.status, 'n/a')
    assert.equal(none.detail, 'no probe gates this phase')
    assert.match(refused.fix, /--phase/)
    const pass = probesRow({ given: true, result: { verdicts: { 'exit-plan-mode': {}, 'builtin-skills': {} } } })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /2 verdict/)
  })

  test('built-in skills: recorded on another CLI fails; recorded on the pin passes', () => {
    const refused = builtinSkillsRow({ given: true, result: { refused: 'probes/builtin-skills.json was recorded for CLI 2.0.0, but the phase pins 2.1.307' } })
    assert.equal(refused.status, 'fail')
    assert.match(refused.fix, /builtin-skills/)
    const pass = builtinSkillsRow({ given: true, result: { cli: CLI, skills: ['a', 'b'] } })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /2 built-in skill\(s\) recorded on CLI 2\.1\.307/)
  })
})

describe('egress rows', () => {
  const base = { id: 'net.api', network: true, needing: ['vibe'], wouldNeed: ['vibe'], urls: [API_URL] }

  test('without --network every net row is unobserved and names the flag', () => {
    const entry = netRow({ ...base, network: false })
    assert.equal(entry.status, 'unobserved')
    assert.equal(entry.detail, '--network not passed')
  })

  test('an arm set that needs no host makes the row n/a, naming who would', () => {
    const entry = netRow({ id: 'net.pypi', network: true, needing: [], wouldNeed: ['spec-kit'], urls: [...PYPI_URLS] })
    assert.equal(entry.status, 'n/a')
    assert.match(entry.detail, /spec-kit would/)
  })

  test('reachable passes with the HTTP status; unreachable fails and names the host', () => {
    const pass = netRow({ ...base, results: [{ url: API_URL, ok: true, status: 404 }] })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /HTTP 404/)
    const fail = netRow({ ...base, results: [{ url: API_URL, ok: false, error: 'ENOTFOUND: getaddrinfo' }] })
    assert.equal(fail.status, 'fail')
    assert.match(fail.detail, /ENOTFOUND/)
    assert.match(fail.fix, /proxy variables/)
  })

  test('a host that was never tried is unobserved, not a pass', () => {
    const entry = netRow({ id: 'net.pypi', network: true, needing: ['spec-kit'], wouldNeed: ['spec-kit'], urls: [...PYPI_URLS], results: [{ url: PYPI_URLS[0], ok: true, status: 200 }] })
    assert.equal(entry.status, 'unobserved')
    assert.ok(entry.detail.includes(PYPI_URLS[1]))
  })
})

describe('tool.eslint-packages', () => {
  const PINS = Object.fromEntries(LINT_NAMES.map(name => [name, STATIC_PINS[name]]))
  const FIX = `npm install -g ${LINT_NAMES.map(name => `${name}@${STATIC_PINS[name]}`).join(' ')}`
  const at = (parser = STATIC_PINS.typescript, plugin = STATIC_PINS.typescript) => ({
    'eslint-plugin-sonarjs': STATIC_PINS['eslint-plugin-sonarjs'],
    '@typescript-eslint/parser': STATIC_PINS['@typescript-eslint/parser'],
    typescript: { parser, plugin }
  })
  const eslint = { path: '/p/bin/eslint', version: STATIC_PINS.eslint, printed: `v${STATIC_PINS.eslint}` }

  test('the pins come from the grader pin file: the three names are keys of it, each a version', () => {
    for (const name of LINT_NAMES) assert.match(STATIC_PINS[name], /^\d+\.\d+\.\d+$/, name)
    assert.ok(REQUIREMENTS['tool.eslint-packages'])
  })

  test('every package at its pin: the row passes and names each package with its version', () => {
    const entry = lintPackagesRow({ eslint, pins: STATIC_PINS, find: () => at() })
    assert.equal(entry.status, 'pass')
    for (const name of LINT_NAMES) assert.ok(entry.detail.includes(`${name} ${STATIC_PINS[name]}`), `${name}: ${entry.detail}`)
    assert.equal(entry.fix, null)
  })

  test('the typescript that the parser loads is at another version: the row fails, names it with both versions, and one npm command names all three', () => {
    const entry = lintPackagesRow({ eslint, pins: STATIC_PINS, find: () => at('5.9.3') })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, new RegExp(`typescript as @typescript-eslint/parser loads it 5\\.9\\.3 is not its pin ${STATIC_PINS.typescript.replaceAll('.', '\\.')}`))
    assert.ok(!/as eslint-plugin-sonarjs loads it/.test(entry.detail), 'the copy the plugin loads is at its pin')
    assert.equal(entry.fix, FIX)
  })

  test('the typescript that the plugin loads is at another version: the row fails on that copy', () => {
    const entry = lintPackagesRow({ eslint, pins: STATIC_PINS, find: () => at(undefined, '5.9.3') })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /typescript as eslint-plugin-sonarjs loads it 5\.9\.3 is not its pin/)
    assert.equal(entry.fix, FIX)
  })

  test('a package that eslint cannot resolve is named as not found, and the fix still names all three', () => {
    const missing = { ...at(), '@typescript-eslint/parser': null, typescript: { parser: null, plugin: STATIC_PINS.typescript } }
    const entry = lintPackagesRow({ eslint, pins: STATIC_PINS, find: () => missing })
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /@typescript-eslint\/parser not found beside eslint/)
    assert.equal(entry.fix, FIX)
  })

  test('no eslint to look from: the row is unobserved with that reason, and the eslint row still fails', () => {
    const entry = lintPackagesRow({ eslint: { missing: true }, pins: STATIC_PINS, find: () => assert.fail('nothing is looked up') })
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /eslint is not on the doctor PATH/)
    assert.equal(entry.fix, null)
    assert.equal(staticToolRow({ tool: 'eslint', pin: STATIC_PINS.eslint, parent: { missing: true }, login: { missing: true } }).status, 'fail')
    assert.equal(lintPackagesRow({ eslint: { unobserved: 'spawn failed' }, pins: STATIC_PINS }).status, 'unobserved')
  })

  test('a pin the file does not give: the row is unobserved and names the package', () => {
    const entry = lintPackagesRow({ eslint, pins: { ...PINS, typescript: undefined }, find: () => at() })
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /pins no version for typescript/)
  })

  describe('with packages on disk, found from the eslint on the doctor PATH', () => {
    /** A bin folder whose `eslint` answers --version as the stub does, and the three packages beside it as an install leaves them. */
    function lintBin(name, { omit = [], versions = {}, privateTypescript = null } = {}) {
      const dir = join(world.base, name)
      const put = (folder, version) => {
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, 'package.json'), `${JSON.stringify({ version })}\n`)
      }
      for (const lint of LINT_NAMES) if (!omit.includes(lint)) put(join(dir, 'node_modules', lint), versions[lint] ?? STATIC_PINS[lint])
      if (privateTypescript) put(join(dir, 'node_modules', '@typescript-eslint', 'parser', 'node_modules', 'typescript'), privateTypescript)
      mkdirSync(join(dir, 'bin'), { recursive: true })
      writeFileSync(join(dir, 'bin', 'eslint'), `#!/bin/sh\nexec '${process.execPath}' '${join(STUB_BIN, 'eslint')}' "$@"\n`)
      chmodSync(join(dir, 'bin', 'eslint'), 0o755)
      return join(dir, 'bin')
    }
    const run = bin => runMain(['e2e-pv'], { env: doctorEnv({ stubDirs: [bin, STUB_BIN] }), exists: noLoginShell })

    test('every package at its pin: the row passes and the row follows tool.eslint', async () => {
      const result = await run(lintBin('lint-ok'))
      assert.equal(result.byId['tool.eslint'].status, 'pass')
      assert.equal(result.byId['tool.eslint-packages'].status, 'pass', result.byId['tool.eslint-packages'].detail)
      assert.ok(result.byId['tool.eslint-packages'].detail.includes(`typescript ${STATIC_PINS.typescript}`))
      const ids = result.rows.map(entry => entry.id)
      assert.equal(ids.indexOf('tool.eslint-packages'), ids.indexOf('tool.eslint') + 1)
    })

    test('a private typescript beside the parser at another version fails the row with the one fix command', async () => {
      const result = await run(lintBin('lint-private', { privateTypescript: '5.9.3' }))
      const entry = result.byId['tool.eslint-packages']
      assert.equal(entry.status, 'fail')
      assert.match(entry.detail, /typescript as @typescript-eslint\/parser loads it 5\.9\.3 is not its pin/)
      assert.equal(entry.fix, FIX)
    })

    test('a parser that is missing fails the row and names it', async () => {
      const result = await run(lintBin('lint-missing', { omit: ['@typescript-eslint/parser'] }))
      assert.equal(result.byId['tool.eslint-packages'].status, 'fail')
      assert.match(result.byId['tool.eslint-packages'].detail, /@typescript-eslint\/parser not found beside eslint/)
    })

    test('no eslint on PATH: the row is unobserved and the eslint row fails', async () => {
      const bare = join(world.base, 'bare-bin')
      mkdirSync(bare, { recursive: true })
      for (const tool of ['claude', 'jscpd', 'knip', 'uv', 'openspec']) cpSync(join(STUB_BIN, tool), join(bare, tool))
      const result = await runMain(['e2e-pv'], { env: doctorEnv({ stubDirs: [bare], extra: { PATH: [bare, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) } }), exists: noLoginShell })
      assert.equal(result.byId['tool.eslint'].status, 'fail')
      assert.equal(result.byId['tool.eslint-packages'].status, 'unobserved')
      assert.match(result.byId['tool.eslint-packages'].detail, /eslint is not on the doctor PATH/)
    })

    test('needs carries the three pins from the pin file, for the setup to read', async () => {
      const { needs } = await collect({ phaseArg: 'e2e-pv', env: doctorEnv(), exists: noLoginShell })
      assert.deepEqual(needs.tools['eslint-packages'], { needed: true, pins: PINS })
    })

    // On purpose: the row and the need do not depend on the phase or on the tools a target lists, as for
    // eslint itself. A later edit that makes eslint depend on the targets takes the packages with it.
    test('the packages are needed whenever eslint is: with a phase, and with none', async () => {
      for (const phaseArg of ['e2e-pv', null]) {
        const { needs, rows } = await collect({ phaseArg, env: doctorEnv(), exists: noLoginShell })
        assert.equal(needs.tools.eslint.needed, true, `eslint, phase ${phaseArg}`)
        assert.equal(needs.tools['eslint-packages'].needed, needs.tools.eslint.needed, `the packages, phase ${phaseArg}`)
        assert.ok(rows.some(entry => entry.id === 'tool.eslint-packages'), `the row, phase ${phaseArg}`)
      }
    })

    test('every target lists eslint among its static tools, so no phase is asked for packages it does not use', () => {
      const declared = readdirSync(join(REPO, 'targets'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
      assert.ok(declared.length > 0)
      for (const name of declared) assert.ok(readJson('targets', name, 'target.json').staticTools?.includes('eslint'), `targets/${name}/target.json lists no eslint: set the need of the lint packages from the targets in scope`)
    })
  })
})

describe('the row list follows the declarations', () => {
  const futureTarget = { ...GRIDDLE, name: 'future', repo: { env: 'FUTURE_REPO', default: '~/IdeaProjects/future' }, node: '99.0.0' }

  test('for the shipped declarations: target.griddle, deps.griddle, target.kettle in name order, and no deps.kettle', () => {
    assert.deepEqual(targetRowIds(TARGETS), ['target.griddle', 'deps.griddle', 'target.kettle'])
    assert.deepEqual(requirementsFor(TARGETS), REQUIREMENTS)
    const ids = [...ROW_IDS]
    assert.ok(!ids.includes('deps.kettle'))
    const at = id => ids.indexOf(id)
    assert.ok(at('tool.eslint') < at('target.griddle') && at('target.griddle') < at('deps.griddle') && at('deps.griddle') < at('target.kettle') && at('target.kettle') < at('work-root'), 'where target.kettle stood')
  })

  test('a declared target of its own adds its rows, with requirement text built from the declaration', () => {
    const withFuture = { ...TARGETS, future: futureTarget }
    assert.deepEqual(targetRowIds(withFuture), ['target.future', 'deps.future', 'target.griddle', 'deps.griddle', 'target.kettle'])
    const requirements = requirementsFor(withFuture)
    assert.deepEqual(Object.keys(requirements).filter(id => /^(target|deps)\./.test(id)), targetRowIds(withFuture))
    assert.ok(requirements['target.future'].includes('future'))
    assert.ok(requirements['deps.future'].includes('npm ci'))
    assert.match(requirements['env.login-clean'], /FUTURE_REPO, GRIDDLE_REPO, KETTLE_REPO/)
    assert.deepEqual(checkoutVarsOf(withFuture), ['FUTURE_REPO', 'GRIDDLE_REPO', 'KETTLE_REPO'])
    assert.equal(targetRequirement(GRIDDLE), requirements['target.griddle'])
    assert.equal(depsRequirement(GRIDDLE), requirements['deps.griddle'])
  })
})

describe('dependency row', () => {
  const finding = (kind, extra = {}) => ({ kind, task: 'K1', target: 'griddle', message: `task K1: ${kind}`, fix: 'the command', ...extra })

  test('a missing entry fails, naming the key and the install command with --task', () => {
    const entry = depsRow({
      target: GRIDDLE,
      usedBy: ['K1'],
      findings: [finding('deps-missing', { message: 'task K1: no dependency entry abc123-darwin-arm64-node26 for target griddle', fix: 'node bin/targets.mjs install griddle --task K1' })]
    })
    assert.equal(entry.id, 'deps.griddle')
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /abc123-darwin-arm64-node26/)
    assert.equal(entry.fix, 'node bin/targets.mjs install griddle --task K1')
    assert.equal(entry.requirement, REQUIREMENTS['deps.griddle'])
  })

  test('each missing task names its own command', () => {
    const entry = depsRow({
      target: GRIDDLE,
      usedBy: ['K1', 'K2'],
      findings: [finding('deps-missing', { fix: 'node bin/targets.mjs install griddle --task K1' }), finding('deps-missing', { task: 'K2', fix: 'node bin/targets.mjs install griddle --task K2' })]
    })
    assert.match(entry.fix, /--task K1.*--task K2/)
  })

  test('an entry for every task passes; no task in scope is n/a; an unread task is unobserved', () => {
    const pass = depsRow({ target: GRIDDLE, usedBy: ['K1', 'K2'], findings: [] })
    assert.equal(pass.status, 'pass')
    assert.match(pass.detail, /K1, K2/)
    const unused = depsRow({ target: GRIDDLE })
    assert.equal(unused.status, 'n/a')
    assert.equal(unused.detail, 'no task in scope uses griddle')
    assert.equal(depsRow({ target: GRIDDLE, unreadTasks: ['K1'] }).status, 'unobserved')
  })

  test('an undecided key is unobserved and names the command that builds the snapshot; a fail outranks it', () => {
    const undecided = finding('unobserved', { message: 'task K1: the dependency entry is unobserved (neither a built snapshot nor the checkout)', fix: 'node bin/tasks.mjs oracle K1' })
    const entry = depsRow({ target: GRIDDLE, usedBy: ['K1'], findings: [undecided] })
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /node bin\/tasks\.mjs oracle K1/)
    assert.equal(entry.fix, null)
    const both = depsRow({ target: GRIDDLE, usedBy: ['K1', 'K2'], findings: [undecided, finding('deps-missing', { task: 'K2', fix: 'node bin/targets.mjs install griddle --task K2' })] })
    assert.equal(both.status, 'fail')
    assert.match(both.detail, /also unobserved/)
  })
})

// ---------------------------------------------------------------------------------------------
// Throwaway world for layers 2 and 3
// ---------------------------------------------------------------------------------------------

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }
delete GIT_ENV.NODE_TEST_CONTEXT

function git(dir, ...args) {
  const run = spawnSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env: GIT_ENV, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')} in ${dir}: ${run.stderr}`)
  return run.stdout
}

/** A repository with a tracked file whose index stat is stale, a staged file and an untracked one. */
function initRepo(dir) {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a.txt'), 'alpha\n')
  git(dir, 'add', 'a.txt')
  git(dir, 'commit', '-q', '-m', 'first')
  git(dir, 'tag', BASELINE_TAG)
  // Same bytes, new mtime: a plain `git status` would refresh the index and write it back.
  writeFileSync(join(dir, 'a.txt'), 'alpha\n')
  utimesSync(join(dir, 'a.txt'), new Date('2001-01-01T00:00:00Z'), new Date('2001-01-01T00:00:00Z'))
  writeFileSync(join(dir, 'staged.txt'), 'staged\n')
  git(dir, 'add', 'staged.txt')
  writeFileSync(join(dir, 'untracked.txt'), 'untracked\n')
}

/** What a read of the repository must leave alone. */
function repoState(dir) {
  const index = readFileSync(join(dir, '.git', 'index')).toString('hex')
  return {
    index,
    refs: git(dir, '--no-optional-locks', 'for-each-ref'),
    status: git(dir, '--no-optional-locks', 'status', '--porcelain'),
    entries: readdirSync(join(dir, '.git')).sort().join(',')
  }
}

let world
before(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'doctor-test-')))
  const root = join(base, 'root')
  mkdirSync(join(root, 'phases'), { recursive: true })
  mkdirSync(join(root, 'probes'), { recursive: true })
  cpSync(join(REPO, 'arms'), join(root, 'arms'), { recursive: true })
  cpSync(join(REPO, 'tasks'), join(root, 'tasks'), { recursive: true })
  writeFileSync(join(root, 'probes', 'builtin-skills.json'), JSON.stringify({ cli: CLI, skills: ['init', 'review'] }))
  world = { base, root, work: join(base, 'work'), kettle: join(base, 'kettle'), counter: 0 }
  world.home = newHome()
  writePhase('e2e-pv', {})
  writePhase('e2e-all', { arms: ['interlock', 'spec-kit', 'vibe', 'plan-mode'] })
  writePhase('e2e-nocaps', { ceilingUsd: null, stepBudgetUsd: null, stepMaxTurns: null, stepWallClockMinutes: null })
})

after(() => {
  const unlock = dir => {
    try {
      chmodSync(dir, 0o700)
    } catch {
      // gone already
    }
  }
  for (const dir of [world.work, ...world.locked ?? []]) unlock(dir)
  rmSync(world.base, { recursive: true, force: true })
})

/** A HOME with no sibling, so the other-homes row has nothing to find unless a test adds one. */
function newHome() {
  world.counter += 1
  const parent = join(world.base, `homes-${world.counter}`)
  const home = join(parent, 'me')
  mkdirSync(home, { recursive: true })
  return home
}

function writePhase(id, overrides, root = world.root) {
  const phase = {
    id,
    arms: ['vibe', 'plan-mode'],
    tasks: ['T1'],
    repetitions: 1,
    model: 'claude-opus-5-5',
    cli: CLI,
    permissionMode: 'bypassPermissions',
    authVar: AUTH,
    workRoot: world.work,
    ceilingUsd: 30,
    stepBudgetUsd: 10,
    stepMaxTurns: 200,
    stepWallClockMinutes: 45,
    gateRepeatLimit: 3,
    ...overrides
  }
  writeFileSync(join(root, 'phases', `${id}.json`), `${JSON.stringify(phase, null, 2)}\n`)
  return join(root, 'phases', `${id}.json`)
}

/** The environment a runner would hold: stub tools first on PATH, a token, the marker, the pin file. */
function doctorEnv({ home = world.home, stubDirs = [STUB_BIN], extra = {} } = {}) {
  return {
    HOME: home,
    USER: 'fixture',
    TERM: 'dumb',
    PATH: [...stubDirs, dirname(process.execPath), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    [AUTH]: TOKEN,
    [DISPOSABLE_RUNNER_VAR]: '1',
    DISABLE_UPDATES: '1',
    CHRONOMETER_ROOT: world.root,
    KETTLE_REPO: world.kettle,
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    ...extra
  }
}

/** Parse the printed report into rows. */
function parseReport(stdout) {
  const rows = []
  for (const line of stdout.split('\n')) {
    const head = /^\[(pass|fail|unobserved|n\/a)\] (\S+) — (.*)$/.exec(line)
    if (head) {
      rows.push({ status: head[1], id: head[2], requirement: head[3], detail: '', fix: null })
    } else if (rows.length > 0 && line.startsWith('    fix: ')) {
      rows.at(-1).fix = line.slice('    fix: '.length)
    } else if (rows.length > 0 && line.startsWith('    ')) {
      rows.at(-1).detail += (rows.at(-1).detail ? '\n' : '') + line.slice(4)
    }
  }
  const summary = /^pass (\d+), fail (\d+), unobserved (\d+), n\/a (\d+)$/m.exec(stdout)
  return { rows, summary: summary && { pass: +summary[1], fail: +summary[2], unobserved: +summary[3], na: +summary[4] }, byId: Object.fromEntries(rows.map(entry => [entry.id, entry])) }
}

/** `main` in this process, output captured. */
async function runMain(argv, { env = doctorEnv(), ...injected } = {}) {
  const out = []
  const err = []
  const calls = []
  const fetch = injected.fetch ?? (async (url, init) => (calls.push({ url, method: init?.method }), { status: 200 }))
  const code = await main(argv, { env, log: line => out.push(String(line)), warn: line => err.push(String(line)), fetch, ...injected })
  const stdout = out.join('\n')
  return { code, stdout, stderr: err.join('\n'), calls, ...parseReport(stdout) }
}

/** `bin/doctor.mjs` as its own process. */
function spawnDoctor(argv, env = doctorEnv()) {
  const run = spawnSync(process.execPath, [DOCTOR, ...argv], { env, cwd: world.root, encoding: 'utf8', timeout: 240_000 })
  return { code: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '', ...parseReport(run.stdout ?? '') }
}

// ---------------------------------------------------------------------------------------------
// 2. main in this process
// ---------------------------------------------------------------------------------------------

describe('main with injected observations', () => {
  test('importing the module ran nothing', () => {
    assert.equal(typeof main, 'function')
  })

  test('several failures are reported together in one pass', async () => {
    const env = doctorEnv()
    delete env.DISABLE_UPDATES
    delete env[DISPOSABLE_RUNNER_VAR]
    delete env[AUTH]
    const result = await runMain(['e2e-pv'], { env, exists: noLoginShell, geteuid: () => 0 })
    const failed = result.rows.filter(entry => entry.status === 'fail').map(entry => entry.id)
    for (const id of ['account.not-root', 'env.disposable-marker', 'env.auth', 'env.updates-off', 'target.kettle']) {
      assert.ok(failed.includes(id), `${id} fails (failed: ${failed})`)
    }
    assert.equal(result.code, 1)
    assert.equal(result.summary.fail, failed.length)
    assert.ok(failed.length >= 5)
    assert.deepEqual([...new Set(result.rows.map(entry => entry.id))], ROW_IDS, 'every requirement is reported, in order, even after failures')
    for (const entry of result.rows.filter(candidate => candidate.status === 'fail')) assert.ok(entry.fix, `${entry.id} carries a fix`)
  })

  test('effective uid 0 fails account.not-root through main', async () => {
    const result = await runMain(['e2e-pv'], { exists: noLoginShell, geteuid: () => 0 })
    assert.equal(result.byId['account.not-root'].status, 'fail')
    assert.equal(result.code, 1)
    const normal = await runMain(['e2e-pv'], { exists: noLoginShell, geteuid: () => 501 })
    assert.equal(normal.byId['account.not-root'].status, 'pass')
  })

  test('the token value is absent from every line of output, stdout and stderr', async () => {
    const result = await runMain(['e2e-pv', '--network'], { exists: noLoginShell })
    assert.equal(result.byId['env.auth'].status, 'pass')
    assert.ok(result.byId['env.auth'].detail.includes(AUTH))
    assert.ok(!result.stdout.includes(TOKEN))
    assert.ok(!result.stderr.includes(TOKEN))
    assert.ok(!result.stdout.includes('DOCTOR-TEST-SECRET'))
  })

  test('a phase that fails to name a token fails env.auth with the variable name, not a value', async () => {
    const env = doctorEnv()
    env[AUTH] = ''
    const result = await runMain(['e2e-pv'], { env, exists: noLoginShell })
    assert.equal(result.byId['env.auth'].status, 'fail')
    assert.ok(result.byId['env.auth'].detail.includes(AUTH))
  })

  test('no /bin/zsh and no /bin/bash leaves the login-shell parts unobserved and every row reported', async () => {
    const result = await runMain(['e2e-pv'], { exists: noLoginShell })
    assert.deepEqual([...new Set(result.rows.map(entry => entry.id))], ROW_IDS)
    assert.equal(result.byId['env.login-clean'].status, 'unobserved')
    assert.match(result.byId['env.login-clean'].detail, /neither \/bin\/zsh nor \/bin\/bash exists/)
    for (const id of ['tool.node', 'tool.git', 'tool.claude']) {
      assert.equal(result.byId[id].status, 'unobserved', id)
      assert.match(result.byId[id].detail, /login shell: unobserved \(neither \/bin\/zsh nor \/bin\/bash exists/)
      assert.match(result.byId[id].detail, /doctor PATH: \//, `${id} still reports the doctor's own PATH`)
    }
    // The login shell is only reported for the grader tools, so the missing shell does not fail them.
    for (const tool of ['jscpd', 'knip', 'eslint']) assert.equal(result.byId[`tool.${tool}`].status, 'pass', tool)
    // And the rows that need no shell still ran, including the one that fails on this fixture.
    assert.equal(result.byId['target.kettle'].status, 'fail')
    assert.match(result.stdout, /login shell: \/bin\/sh \(no login shell/)
  })

  test('uv and openspec are n/a for vibe plus plan-mode, present for the arms that need them', async () => {
    const small = await runMain(['e2e-pv'], { exists: noLoginShell })
    assert.equal(small.byId['tool.uv'].status, 'n/a')
    assert.equal(small.byId['tool.openspec'].status, 'n/a')
    assert.match(small.byId['tool.uv'].detail, /spec-kit would/)
    const all = await runMain(['e2e-all'], { exists: noLoginShell })
    const pins = { uv: readJson('arms', 'spec-kit', 'arm.json').pins.uv, openspec: readJson('arms', 'interlock', 'arm.json').pins.openspec }
    for (const tool of ['uv', 'openspec']) {
      assert.notEqual(all.byId[`tool.${tool}`].status, 'n/a', tool)
      assert.ok(all.byId[`tool.${tool}`].detail.includes(`pin ${pins[tool]}`), `${tool} is held to the arm pin`)
      assert.ok(all.byId[`tool.${tool}`].detail.includes(`doctor PATH: ${join(STUB_BIN, tool)} ${pins[tool]}`), `${tool} stub answers the pin`)
    }
  })

  test('no phase given: the three phase rows are unobserved and the header says every shipped phase', async () => {
    const result = await runMain([], { exists: noLoginShell })
    for (const id of ['phase.config', 'phase.probes', 'phase.builtin-skills']) {
      assert.equal(result.byId[id].status, 'unobserved', id)
      assert.equal(result.byId[id].detail, 'no phase given')
    }
    assert.match(result.stdout, /scope: every shipped phase/)
    assert.equal(result.code, 1, 'the kettle row still fails')
  })

  test('a phase with null caps is listed with each cap by name, and the run is exit 1', async () => {
    const result = await runMain(['e2e-nocaps'], { exists: noLoginShell })
    const entry = result.byId['phase.config']
    assert.equal(entry.status, 'fail')
    for (const cap of ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) assert.ok(entry.detail.includes(cap), cap)
    assert.equal(result.code, 1)
  })

  test('a phase given by file path is read from that file', async () => {
    const path = writePhase('e2e-by-path', {})
    const result = await runMain([path], { exists: noLoginShell })
    assert.equal(result.byId['phase.config'].status, 'pass')
    assert.match(result.stdout, /scope: phase e2e-by-path/)
  })

  test('--network on plan-mode-vs-vibe checks only the API', async () => {
    writePhase('plan-mode-vs-vibe', { tasks: ['T1', 'T3'], repetitions: 3 })
    const result = await runMain(['--network', 'plan-mode-vs-vibe'], { exists: noLoginShell })
    assert.deepEqual(result.calls, [{ url: API_URL, method: 'HEAD' }])
    assert.equal(result.byId['net.api'].status, 'pass')
    assert.equal(result.byId['net.github'].status, 'n/a')
    assert.equal(result.byId['net.pypi'].status, 'n/a')
  })

  test('--network with spec-kit and interlock in scope also reaches GitHub and PyPI', async () => {
    const result = await runMain(['--network', 'e2e-all'], { exists: noLoginShell })
    const urls = result.calls.map(call => call.url)
    assert.ok(urls.includes(API_URL))
    assert.ok(urls.includes('https://github.com'))
    for (const url of PYPI_URLS) assert.ok(urls.includes(url), url)
    assert.ok(result.calls.every(call => call.method === 'HEAD'))
  })

  test('--network sends every HEAD request at once and keeps the net rows in order', async () => {
    let inFlight = 0
    let most = 0
    const calls = []
    const fetch = async url => {
      calls.push(url)
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise(resolve => setTimeout(resolve, 20))
      inFlight -= 1
      return { status: 200 }
    }
    const result = await runMain(['--network', 'e2e-all'], { exists: noLoginShell, fetch })
    assert.equal(most, calls.length, `all ${calls.length} requests were in flight together`)
    assert.ok(calls.length >= 4)
    assert.deepEqual(result.rows.map(entry => entry.id).slice(-3), ['net.api', 'net.github', 'net.pypi'])
    assert.ok(result.byId['net.pypi'].detail.indexOf(PYPI_URLS[0]) < result.byId['net.pypi'].detail.indexOf(PYPI_URLS[1]), 'results keep the URL order')
    for (const id of ['net.api', 'net.github', 'net.pypi']) assert.equal(result.byId[id].status, 'pass', id)
  })

  test('a login shell that times out once is spawned once; every later login-shell part is unobserved', async () => {
    const spawned = []
    const loginSpawn = (file, args) => (spawned.push([file, ...args]), { error: Object.assign(new Error('spawnSync /bin/zsh ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGTERM' })
    const withZsh = path => path === '/bin/zsh' || existsSync(path)
    const result = await runMain(['e2e-all'], { exists: withZsh, loginSpawn })
    assert.equal(spawned.length, 1, 'only the first login-shell lookup was started')
    assert.equal(spawned[0][0], '/bin/zsh')
    assert.deepEqual([...new Set(result.rows.map(entry => entry.id))], ROW_IDS)
    assert.equal(result.byId['env.login-clean'].status, 'unobserved')
    assert.match(result.byId['env.login-clean'].detail, /login shell running \/usr\/bin\/env timed out after 30 s/)
    for (const id of ['tool.node', 'tool.git', 'tool.claude', 'tool.uv', 'tool.openspec', 'tool.jscpd', 'tool.knip', 'tool.eslint']) {
      assert.match(result.byId[id].detail, /login shell[^:]*: unobserved \(not started: the login shell running \/usr\/bin\/env timed out after 30 s earlier in this pass/, id)
      assert.match(result.byId[id].detail, /doctor PATH: \//, `${id} still reports the doctor's own PATH`)
    }
  })

  test('an unreachable host fails its row and the run exits 1; the other rows still ran', async () => {
    const fetch = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), { code: 'ENOTFOUND' }) })
    }
    const result = await runMain(['--network', 'e2e-pv'], { exists: noLoginShell, fetch })
    assert.equal(result.byId['net.api'].status, 'fail')
    assert.match(result.byId['net.api'].detail, /ENOTFOUND/)
    assert.equal(result.code, 1)
  })

  test('no fetch is made without --network, and the net rows say so', async () => {
    const calls = []
    const fetch = async (...args) => (calls.push(args), { status: 200 })
    const result = await runMain(['e2e-all'], { exists: noLoginShell, fetch })
    assert.equal(calls.length, 0)
    for (const id of ['net.api', 'net.github', 'net.pypi']) {
      assert.equal(result.byId[id].status, 'unobserved', id)
      assert.equal(result.byId[id].detail, '--network not passed')
    }
  })

  test('a phase that cannot be used exits 2 with no rows', async () => {
    const result = await runMain(['no-such-phase'], { exists: noLoginShell })
    assert.equal(result.code, 2)
    assert.equal(result.stdout, '')
    assert.equal(result.rows.length, 0)
    assert.match(result.stderr, /no-such-phase/)
    assert.match(result.stderr, /usage: node bin\/doctor\.mjs/)
  })

  test('an unknown option and a second phase exit 2 before any row', async () => {
    for (const argv of [['--bogus'], ['e2e-pv', 'e2e-all']]) {
      const result = await runMain(argv, { exists: noLoginShell })
      assert.equal(result.code, 2, argv.join(' '))
      assert.equal(result.stdout, '')
    }
  })

  test('--help prints the usage and exits 0', async () => {
    const result = await runMain(['--help'], { exists: noLoginShell })
    assert.equal(result.code, 0)
    assert.match(result.stdout, /usage: node bin\/doctor\.mjs/)
    assert.equal(result.rows.length, 0)
  })

  test('a malformed phase file exits 2', async () => {
    writeFileSync(join(world.root, 'phases', 'e2e-broken.json'), '{ not json')
    const result = await runMain(['e2e-broken'], { exists: noLoginShell })
    assert.equal(result.code, 2)
    assert.match(result.stderr, /e2e-broken/)
    rmSync(join(world.root, 'phases', 'e2e-broken.json'))
  })

  test('the header names the harness, the kettle checkout, the login shell and the scope', async () => {
    const result = await runMain(['e2e-pv'], { exists: noLoginShell })
    assert.match(result.stdout, /^harness: .* at /m)
    assert.match(result.stdout, /^uncommitted paths: /m)
    assert.ok(result.stdout.includes(`kettle checkout: ${world.kettle}`))
    assert.match(result.stdout, /^scope: phase e2e-pv; arms vibe, plan-mode$/m)
  })
})

describe('main against a fixture HOME and work root', () => {
  test('~/.config/gh/hosts.yml fails account.forge-credentials and its contents are not read', async () => {
    const home = newHome()
    mkdirSync(join(home, '.config', 'gh'), { recursive: true })
    writeFileSync(join(home, '.config', 'gh', 'hosts.yml'), 'github.com:\n    oauth_token: ghp_DOCTORTESTGITHUBSECRET\n')
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
    const entry = result.byId['account.forge-credentials']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /~\/\.config\/gh\/hosts\.yml/)
    assert.match(entry.fix, /gh auth logout/)
    assert.ok(!result.stdout.includes('ghp_DOCTORTESTGITHUBSECRET'))
    assert.equal(result.code, 1)
  })

  test('~/.ssh holding only id_ed25519.pub and known_hosts passes; a private key beside them fails', async () => {
    const home = newHome()
    mkdirSync(join(home, '.ssh'), { recursive: true })
    writeFileSync(join(home, '.ssh', 'id_ed25519.pub'), 'ssh-ed25519 AAAA fixture\n')
    writeFileSync(join(home, '.ssh', 'known_hosts'), 'github.com ssh-ed25519 AAAA\n')
    const pass = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
    assert.equal(pass.byId['account.forge-credentials'].status, 'pass')
    writeFileSync(join(home, '.ssh', 'id_ed25519'), 'PRIVATE KEY MATERIAL')
    const fail = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
    assert.equal(fail.byId['account.forge-credentials'].status, 'fail')
    assert.match(fail.byId['account.forge-credentials'].detail, /~\/\.ssh\/id_ed25519(?!\.pub)/)
    assert.ok(!fail.stdout.includes('PRIVATE KEY MATERIAL'))
  })

  test('a ~/.netrc or a ~/.config/git/credentials file fails account.forge-credentials, contents not read', async () => {
    const files = { '.netrc': 'machine github.com login x password ghp_NETRCDOCTORSECRET\n', [join('.config', 'git', 'credentials')]: 'https://user:xdg-store-secret@github.com\n' }
    for (const [rel, text] of Object.entries(files)) {
      const home = newHome()
      mkdirSync(dirname(join(home, rel)), { recursive: true })
      writeFileSync(join(home, rel), text)
      const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
      const entry = result.byId['account.forge-credentials']
      assert.equal(entry.status, 'fail', rel)
      assert.ok(entry.detail.includes(`~/${rel}`), entry.detail)
      assert.ok(entry.fix.includes(`delete ~/${rel}`), entry.fix)
      assert.ok(!result.stdout.includes('NETRCDOCTORSECRET') && !result.stdout.includes('xdg-store-secret'))
      assert.equal(result.code, 1)
    }
  })

  test('a ~/.git-credentials file fails account.forge-credentials', async () => {
    const home = newHome()
    writeFileSync(join(home, '.git-credentials'), 'https://user:hunter2@github.com\n')
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
    assert.equal(result.byId['account.forge-credentials'].status, 'fail')
    assert.ok(!result.stdout.includes('hunter2'))
  })

  test('a fixture HOME with no credentials passes', async () => {
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home: newHome() }), exists: noLoginShell })
    assert.equal(result.byId['account.forge-credentials'].status, 'pass')
  })

  test('a listable other home beside this one fails account.other-homes', async () => {
    const home = newHome()
    mkdirSync(join(dirname(home), 'neighbour'))
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }), exists: noLoginShell })
    const entry = result.byId['account.other-homes']
    assert.equal(entry.status, 'fail')
    assert.ok(entry.detail.includes(join(dirname(home), 'neighbour')))
    assert.match(entry.fix, /chmod 700/)
  })

  test('with no other home beside it, account.other-homes passes', async () => {
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home: newHome() }), exists: noLoginShell })
    assert.equal(result.byId['account.other-homes'].status, 'pass')
  })

  test('a missing work root under a writable ancestor passes and is not created', async () => {
    const workRoot = join(world.base, 'not', 'yet', 'made')
    writePhase('e2e-missing-work', { workRoot })
    const result = await runMain(['e2e-missing-work'], { exists: noLoginShell })
    const entry = result.byId['work-root']
    assert.equal(entry.status, 'pass')
    assert.match(entry.detail, /nothing was created/)
    assert.equal(existsSync(workRoot), false)
    assert.equal(existsSync(join(world.base, 'not')), false)
  })

  test('an existing work root is probed with a doctor-* directory that is removed again', async () => {
    const workRoot = join(world.base, 'probed')
    mkdirSync(workRoot)
    writePhase('e2e-probed-work', { workRoot })
    const result = await runMain(['e2e-probed-work'], { exists: noLoginShell })
    assert.equal(result.byId['work-root'].status, 'pass')
    assert.deepEqual(readdirSync(workRoot), [], 'no doctor-* directory is left behind')
  })

  test('a work root this user cannot write into fails and leaves it untouched', { skip: SELF_UID === 0 ? 'root can write anywhere' : false }, async () => {
    const workRoot = join(world.base, 'locked')
    mkdirSync(workRoot)
    chmodSync(workRoot, 0o500)
    world.locked = [...(world.locked ?? []), workRoot]
    writePhase('e2e-locked-work', { workRoot })
    const result = await runMain(['e2e-locked-work'], { exists: noLoginShell })
    const entry = result.byId['work-root']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /cannot create a directory in it/)
    assert.match(entry.fix, /bin\/clean\.mjs/)
    assert.equal(result.code, 1)
    chmodSync(workRoot, 0o700)
    assert.deepEqual(readdirSync(workRoot), [])
  })

  test('a work root inside the harness root is refused', async () => {
    writePhase('e2e-inside-work', { workRoot: join(world.root, 'runs', 'work') })
    const result = await runMain(['e2e-inside-work'], { exists: noLoginShell })
    assert.equal(result.byId['work-root'].status, 'fail')
    assert.match(result.byId['work-root'].detail, /protected root/)
  })
})

describe('main with several targets', () => {
  let griddle
  let fakeNode
  let roots

  /** A harness root of its own: the world's arms, probes and tasks, plus the phases, tasks and declarations given. */
  function makeRoot(label, { phases = {}, tasks = {}, targets = {} }) {
    const root = join(world.base, `root-${label}`)
    mkdirSync(join(root, 'phases'), { recursive: true })
    for (const dir of ['arms', 'probes', 'tasks']) cpSync(join(world.root, dir), join(root, dir), { recursive: true })
    for (const [id, manifest] of Object.entries(tasks)) {
      mkdirSync(join(root, 'tasks', id), { recursive: true })
      writeFileSync(join(root, 'tasks', id, 'task.json'), `${JSON.stringify({ task: id, ...manifest }, null, 2)}\n`)
    }
    for (const [name, declaration] of Object.entries(targets)) {
      mkdirSync(join(root, 'targets', name), { recursive: true })
      writeFileSync(join(root, 'targets', name, 'target.json'), `${JSON.stringify(declaration, null, 2)}\n`)
    }
    for (const [id, overrides] of Object.entries(phases)) writePhase(id, overrides, root)
    return root
  }

  const envFor = (root, extra = {}, stubDirs = [STUB_BIN]) => doctorEnv({ stubDirs, extra: { CHRONOMETER_ROOT: root, GRIDDLE_REPO: griddle.repo, KETTLE_REPO: join(world.base, 'no-kettle'), ...extra } })
  const keyIn = detail => /no dependency entry (\S+) for target griddle/.exec(detail)?.[1]

  before(() => {
    griddle = { repo: join(world.base, 'griddle') }
    mkdirSync(join(griddle.repo, 'hub'), { recursive: true })
    git(griddle.repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(griddle.repo, 'hub', 'package.json'), '{"name":"hub","version":"1.0.0"}\n')
    writeFileSync(join(griddle.repo, 'hub', 'package-lock.json'), '{"lockfileVersion":3}\n')
    git(griddle.repo, 'add', '.')
    git(griddle.repo, 'commit', '-q', '-m', 'start')
    griddle.base = git(griddle.repo, 'rev-parse', 'HEAD').trim()

    fakeNode = join(world.base, 'fake-node')
    mkdirSync(fakeNode)
    writeFileSync(join(fakeNode, 'node'), '#!/bin/sh\necho v31.0.0\n')
    chmodSync(join(fakeNode, 'node'), 0o755)

    const griddleTask = { target: 'griddle', base: griddle.base }
    roots = {
      two: makeRoot('two', { phases: { 'e2e-two': { tasks: ['T1', 'K1'] }, 'e2e-griddle': { tasks: ['K1'] } }, tasks: { K1: griddleTask } }),
      built: makeRoot('built', { phases: { 'e2e-griddle': { tasks: ['K1'] } }, tasks: { K1: griddleTask } }),
      future: makeRoot('future', {
        phases: { 'e2e-future': { tasks: ['F1'] } },
        tasks: { F1: { target: 'future', base: griddle.base } },
        targets: { future: { ...GRIDDLE, name: 'future', repo: { env: 'FUTURE_REPO', default: join(world.base, 'no-future') }, node: '99.0.0' } }
      })
    }
  })

  test('a phase whose tasks use two targets prints both rows, and a failure in one does not hide the other', async () => {
    const result = await runMain(['e2e-two'], { env: envFor(roots.two), exists: noLoginShell })
    assert.deepEqual(result.rows.map(entry => entry.id), ROW_IDS)
    assert.equal(result.byId['target.kettle'].status, 'fail')
    assert.match(result.byId['target.kettle'].detail, /does not exist/)
    assert.equal(result.byId['target.griddle'].status, 'pass', result.byId['target.griddle'].detail)
    assert.ok(result.byId['target.griddle'].detail.includes(griddle.repo))
    assert.equal(result.byId['deps.griddle'].status, 'fail')
    assert.ok(result.stdout.includes(`griddle checkout: ${griddle.repo}`))
    assert.equal(result.code, 1)
  })

  // Spec "Every failing declared probe is named", "The doctor names the same probes": one pass of the
  // doctor over a phase of the four arms says everything the operator still has to do.
  test('four arms on a kettle task and a task of a target with an install: one pass names the four probes, the tool and the install command', async () => {
    const root = makeRoot('four', {
      phases: { 'e2e-four': { arms: ['vibe', 'plan-mode', 'openspec', 'interlock'], tasks: ['T1', 'X1'] } },
      tasks: { X1: { target: 'installed', base: griddle.base } },
      targets: { installed: { ...GRIDDLE, name: 'installed', repo: { env: 'INSTALLED_REPO', default: join(world.base, 'no-installed') }, node: '22.13.0' } }
    })
    const bin = join(world.base, 'four-bin')
    const logFile = join(world.base, 'four-argv.jsonl')
    mkdirSync(bin)
    writeFileSync(
      join(bin, 'claude'),
      [
        '#!/usr/bin/env node',
        "import { appendFileSync } from 'node:fs'",
        `appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + '\\n')`,
        `if (process.argv.includes('--version')) console.log(${JSON.stringify(`${CLI} (Claude Code)`)})`,
        'else process.exit(64)',
        ''
      ].join('\n')
    )
    writeFileSync(join(bin, 'openspec'), '#!/bin/sh\necho 2.0.0\n')
    for (const name of ['claude', 'openspec']) chmodSync(join(bin, name), 0o755)

    const result = await runMain(['e2e-four'], { env: envFor(root, { INSTALLED_REPO: griddle.repo }, [bin, STUB_BIN]), exists: noLoginShell })
    assert.equal(result.code, 1)
    const probes = result.byId['phase.probes']
    assert.equal(probes.status, 'fail')
    const armOf = { 'project-skill': 'openspec', 'openspec-chain': 'openspec', 'plugin-slash': 'interlock', 'interlock-chain': 'interlock' }
    for (const [id, arm] of Object.entries(armOf)) {
      assert.ok(probes.detail.includes(`arm ${arm} declares the probe ${id}, and probes/${id}/ holds no verdict; run \`node bin/probe.mjs ${id} --phase e2e-four\``), probes.detail)
    }
    const tool = result.byId['tool.openspec']
    assert.equal(tool.status, 'fail')
    assert.match(tool.detail, /2\.0\.0/)
    const pin = readJson('arms', 'openspec', 'arm.json').pins.openspec
    assert.ok(tool.fix.includes(`@fission-ai/openspec@${pin}`), tool.fix)
    const deps = result.byId['deps.installed']
    assert.equal(deps.status, 'fail')
    assert.equal(deps.fix, 'node bin/targets.mjs install installed --task X1')
    const calls = readFileSync(logFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(calls.length >= 1, 'the doctor did call claude')
    for (const argv of calls) assert.deepEqual(argv, ['--version'])
  })

  test('phase-0 with its caps unset: the probe row gives the command for interlock-chain and the caps to set first', async () => {
    const root = makeRoot('phase-0', {})
    cpSync(join(REPO, 'phases', 'phase-0.json'), join(root, 'phases', 'phase-0.json'))
    const entry = (await runMain(['phase-0'], { env: envFor(root), exists: noLoginShell })).byId['phase.probes']
    assert.equal(entry.status, 'fail')
    const line = entry.detail.split('\n').find(text => text.includes('declares the probe interlock-chain'))
    assert.ok(line.includes('node bin/probe.mjs interlock-chain --phase phase-0'), line)
    for (const cap of ['stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) assert.ok(line.includes(cap), `${cap}: ${line}`)
    assert.ok(entry.detail.includes('node bin/probe.mjs exit-plan-mode`'), 'the other probes are named in the same pass')
  })

  // design D25: the shipped three-way phases list griddle tasks, so those rows are checked there; this
  // test uses the throwaway root, whose phase files list kettle tasks only.
  test('over phases that list kettle tasks only target.griddle and deps.griddle are n/a, and there is no deps.kettle row', async () => {
    for (const argv of [['e2e-pv'], []]) {
      const result = await runMain(argv, { exists: noLoginShell })
      assert.deepEqual([...new Set(result.rows.map(entry => entry.id))], ROW_IDS, `argv ${argv}`)
      assert.equal(result.byId['target.griddle'].status, 'n/a')
      assert.equal(result.byId['target.griddle'].detail, 'no task in scope uses griddle')
      assert.equal(result.byId['deps.griddle'].status, 'n/a')
      assert.equal(result.byId['deps.griddle'].detail, 'no task in scope uses griddle')
      assert.ok(!('deps.kettle' in result.byId))
      assert.equal(result.byId['target.kettle'].status, 'fail', 'the kettle checkout of the throwaway world is absent')
    }
  })

  test('a missing dependency entry fails deps.<name> with the --task command, and the key carries the Node major of the node on PATH', async () => {
    const result = await runMain(['e2e-griddle'], { env: envFor(roots.two, {}, [fakeNode, STUB_BIN]), exists: noLoginShell })
    const entry = result.byId['deps.griddle']
    assert.equal(entry.status, 'fail')
    assert.equal(entry.fix, 'node bin/targets.mjs install griddle --task K1')
    assert.match(keyIn(entry.detail), /^[0-9a-f]{64}-\S+-node31$/, 'the major of the stub node on PATH, not the doctor\'s own')
    const own = await runMain(['e2e-griddle'], { env: envFor(roots.two), exists: noLoginShell })
    assert.match(keyIn(own.byId['deps.griddle'].detail), new RegExp(`-node${process.versions.node.split('.')[0]}$`))
  })

  test('an unbuilt snapshot with a checkout still yields the key, and nothing is written', async () => {
    const before = repoState(griddle.repo)
    const result = await runMain(['e2e-griddle'], { env: envFor(roots.two), exists: noLoginShell })
    assert.equal(result.byId['deps.griddle'].status, 'fail')
    assert.ok(keyIn(result.byId['deps.griddle'].detail), 'the key was computed from the starting commit')
    assert.deepEqual(repoState(griddle.repo), before, 'the checkout')
    assert.equal(existsSync(join(roots.two, '.cache')), false, 'no snapshot, no dependency entry')
    assert.match(result.stderr, /the snapshot \S+ of target griddle is not built; run node bin\/tasks\.mjs oracle K1/)
  })

  test('the key from a built snapshot is the key from the commit, and an entry for it makes the row pass', async () => {
    const fromCommit = keyIn((await runMain(['e2e-griddle'], { env: envFor(roots.built), exists: noLoginShell })).byId['deps.griddle'].detail)
    const snapshot = snapshotOf({ root: roots.built, target: GRIDDLE, manifest: { task: 'K1', base: griddle.base } })
    mkdirSync(join(snapshot.dir, 'hub'), { recursive: true })
    for (const name of ['package.json', 'package-lock.json']) cpSync(join(griddle.repo, 'hub', name), join(snapshot.dir, 'hub', name))
    const built = await runMain(['e2e-griddle'], { env: envFor(roots.built, { GRIDDLE_REPO: join(world.base, 'no-griddle') }), exists: noLoginShell })
    assert.equal(keyIn(built.byId['deps.griddle'].detail), fromCommit, 'read from the snapshot, with no checkout at all')
    mkdirSync(join(roots.built, '.cache', 'griddle', 'deps', fromCommit), { recursive: true })
    const passed = await runMain(['e2e-griddle'], { env: envFor(roots.built), exists: noLoginShell })
    assert.equal(passed.byId['deps.griddle'].status, 'pass', passed.byId['deps.griddle'].detail)
    assert.equal(passed.byId['target.griddle'].status, 'pass')
  })

  test('neither a snapshot nor a checkout: the dependency row is unobserved and names the command that builds the snapshot', async () => {
    const result = await runMain(['e2e-griddle'], { env: envFor(roots.two, { GRIDDLE_REPO: join(world.base, 'no-griddle') }), exists: noLoginShell })
    const entry = result.byId['deps.griddle']
    assert.equal(entry.status, 'unobserved')
    assert.match(entry.detail, /node bin\/tasks\.mjs oracle K1/)
    assert.equal(result.byId['target.griddle'].status, 'fail')
    assert.match(result.byId['target.griddle'].detail, /does not exist/)
  })

  test('a target whose Node floor is above the node found fails tool.node, naming the target, the floor and the version', async () => {
    const result = await runMain(['e2e-future'], { env: envFor(roots.future, { FUTURE_REPO: griddle.repo }), exists: noLoginShell })
    const declared = { ...TARGETS, future: JSON.parse(readFileSync(join(roots.future, 'targets', 'future', 'target.json'), 'utf8')) }
    assert.deepEqual([...new Set(result.rows.map(entry => entry.id))], Object.keys(requirementsFor(declared)), 'a root that declares a target gets that target\'s rows')
    assert.ok(result.byId['target.future'] && result.byId['deps.future'])
    const entry = result.byId['tool.node']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /floor >=99\.0\.0/)
    assert.match(entry.detail, /floor set by target future/)
    assert.ok(entry.detail.includes(process.version.slice(1)), 'the version found')
    assert.match(entry.fix, /Node 99\.0\.0 or later/)
    assert.equal(result.byId['target.future'].status, 'pass')
    assert.equal(result.byId['target.kettle'].status, 'n/a', 'no task in scope uses kettle here')
    const shipped = await runMain(['e2e-pv'], { exists: noLoginShell })
    assert.match(shipped.byId['tool.node'].detail, /floor set by the harness/)
  })

  test('a task that cannot be read does not make a target look unused', async () => {
    writePhase('e2e-ghost', { tasks: ['T1', 'NOPE'] })
    const result = await runMain(['e2e-ghost'], { exists: noLoginShell })
    assert.equal(result.byId['target.kettle'].status, 'fail')
    assert.equal(result.byId['target.griddle'].status, 'unobserved')
    assert.match(result.byId['target.griddle'].detail, /tasks\/NOPE\/task\.json/)
    assert.match(result.stderr, /tasks\/NOPE\/task\.json could not be read/)
    rmSync(join(world.root, 'phases', 'e2e-ghost.json'))
  })

  // design D13: `collect` hands back the facts its rows were built from.
  describe('needs', () => {
    const zshHere = path => path === '/bin/zsh' || existsSync(path)
    const stubLogin = () => ({ status: 0, stdout: '/stub/bin/node\nv99.0.0\n', stderr: '' })

    test('a plan-mode phase on a kettle task needs no uv and no openspec, the phase CLI, and one target', async () => {
      const root = makeRoot('needs-plan', { phases: { 'e2e-needs-plan': { arms: ['plan-mode'], tasks: ['T1'] } } })
      const { needs } = await collect({ phaseArg: 'e2e-needs-plan', env: envFor(root), exists: noLoginShell })
      assert.equal(needs.phase, 'e2e-needs-plan')
      assert.deepEqual(needs.tools.uv, { needed: false, pin: null })
      assert.deepEqual(needs.tools.openspec, { needed: false, pin: null })
      assert.deepEqual(needs.tools.claude, { needed: true, pin: CLI })
      for (const tool of ['jscpd', 'knip', 'eslint']) assert.deepEqual(needs.tools[tool], { needed: true, pin: STATIC_PINS[tool] })
      assert.equal(needs.targets.length, 1)
      const [kettle] = needs.targets
      assert.equal(kettle.target, 'kettle')
      assert.deepEqual(kettle.manifests.map(manifest => manifest.task), ['T1'])
      assert.equal(kettle.repo, join(world.base, 'no-kettle'))
      assert.equal(kettle.fromVariable, true)
      assert.ok(kettle.checkout.some(finding => finding.kind === 'checkout-missing'))
      assert.ok(Array.isArray(kettle.run))
      const unset = await collect({ phaseArg: 'e2e-needs-plan', env: envFor(root, { KETTLE_REPO: '' }), exists: noLoginShell })
      assert.equal(unset.needs.targets[0].fromVariable, false)
      assert.equal(unset.needs.targets[0].repo, join(world.home, 'IdeaProjects', 'kettle'))
    })

    test('arms that pin two OpenSpec versions give openspec a null pin; one pin gives that pin', async () => {
      const root = makeRoot('needs-pins', { phases: { 'e2e-needs-two': { arms: ['openspec', 'interlock'], tasks: ['T1'] }, 'e2e-needs-one': { arms: ['openspec'], tasks: ['T1'] } } })
      const arm = join(root, 'arms', 'openspec', 'arm.json')
      writeFileSync(arm, JSON.stringify({ ...JSON.parse(readFileSync(arm, 'utf8')), pins: { openspec: '2.4.0' } }))
      const two = await collect({ phaseArg: 'e2e-needs-two', env: envFor(root), exists: noLoginShell })
      assert.deepEqual(two.needs.tools.openspec, { needed: true, pin: null })
      assert.equal(two.rows.find(entry => entry.id === 'tool.openspec').status, 'fail')
      const one = await collect({ phaseArg: 'e2e-needs-one', env: envFor(root), exists: noLoginShell })
      assert.deepEqual(one.needs.tools.openspec, { needed: true, pin: '2.4.0' })
    })

    test('a target whose floor is above the running Node gives that floor; tool.node passes with the PATH option and a stub node at it, and fails without it', async () => {
      const floorNode = join(world.base, 'floor-node')
      mkdirSync(floorNode)
      writeFileSync(join(floorNode, 'node'), '#!/bin/sh\necho v99.0.0\n')
      chmodSync(join(floorNode, 'node'), 0o755)
      const env = envFor(roots.future, { FUTURE_REPO: griddle.repo })
      const base = { phaseArg: 'e2e-future', env, exists: zshHere, loginSpawn: stubLogin }
      const without = await collect(base)
      assert.deepEqual(without.needs.node, { floor: '99.0.0', setBy: ['target future'] })
      const failing = without.rows.find(entry => entry.id === 'tool.node')
      assert.equal(failing.status, 'fail', 'A newer Node than the one running the setup')
      assert.ok(failing.detail.includes(`doctor PATH: ${process.execPath} ${process.version.slice(1)}`), failing.detail)
      const withPath = await collect({ ...base, nodePath: [floorNode, env.PATH].join(delimiter) })
      const passing = withPath.rows.find(entry => entry.id === 'tool.node')
      assert.equal(passing.status, 'pass', passing.detail)
      assert.ok(passing.detail.includes(`doctor PATH: ${join(floorNode, 'node')} 99.0.0`), passing.detail)
      assert.deepEqual(withPath.needs.node, without.needs.node)
    })

    test('the exported target check fails for a checkout that holds the pinned ref and lacks a task source commit', () => {
      const target = { ...GRIDDLE, name: 'pinned', repo: { env: 'PINNED_REPO', default: join(world.base, 'no-pinned') }, snapshots: { start: { ref: 'main', commit: griddle.base.slice(0, 12) } } }
      const env = envFor(roots.two, { PINNED_REPO: griddle.repo })
      const manifest = commit => ({ task: 'P1', target: 'pinned', snapshot: 'start', commit })
      const missing = targetCheck({ target, manifests: [manifest('f'.repeat(40))], env })
      assert.equal(missing.id, 'target.pinned')
      assert.equal(missing.status, 'fail')
      assert.ok(missing.detail.includes(`${griddle.repo}: the task source commit fffffff is missing`), missing.detail)
      assert.ok(!missing.detail.includes('main'), 'the pinned ref resolves')
      const held = targetCheck({ target, manifests: [manifest(griddle.base)], env })
      assert.equal(held.status, 'pass', held.detail)
      const unused = targetCheck({ target, manifests: [], env })
      assert.equal(unused.status, 'n/a')
    })

    test('~/.bash_login without ~/.bash_profile gives sourceFrom as that file; the other shells have none', async () => {
      const home = newHome()
      writeFileSync(join(home, '.bash_login'), 'true\n')
      const noZsh = path => path === '/bin/bash' || path === join(home, '.bash_login')
      assert.deepEqual(profileNeed({ exists: noZsh, home }), { shell: 'bash', file: '.profile', sourceFrom: '.bash_login' })
      const { needs } = await collect({ phaseArg: 'e2e-pv', env: doctorEnv({ home }), exists: noZsh, loginSpawn: () => ({ status: 1, stdout: '', stderr: '' }) })
      assert.deepEqual(needs.profile, { shell: 'bash', file: '.profile', sourceFrom: '.bash_login' })
      const both = path => path === '/bin/bash' || path === join(home, '.bash_login') || path === join(home, '.bash_profile')
      assert.equal(profileNeed({ exists: both, home }).sourceFrom, '.bash_profile')
      assert.deepEqual(profileNeed({ exists: path => path === '/bin/zsh', home }), { shell: 'zsh', file: '.zprofile', sourceFrom: null })
      assert.deepEqual(profileNeed({ exists: () => false, home }), { shell: null, file: null, sourceFrom: null })
    })
  })
})

describe('main through a real login shell', { skip: HAS_LOGIN_SHELL ? false : 'no /bin/zsh or /bin/bash on this host' }, () => {
  /** A HOME whose zsh and bash login profiles both hold `lines`. */
  function homeWithProfile(lines) {
    const home = newHome()
    for (const name of ['.zprofile', '.bash_profile']) writeFileSync(join(home, name), `${lines.join('\n')}\n`)
    return home
  }

  test('a profile that exports KETTLE_REPO fails env.login-clean without printing the value', async () => {
    const home = homeWithProfile(['export KETTLE_REPO=/somewhere/secret-kettle-location'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['env.login-clean']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /KETTLE_REPO/)
    assert.ok(!result.stdout.includes('secret-kettle-location'))
    assert.ok(!result.stderr.includes('secret-kettle-location'))
    assert.equal(result.code, 1)
  })

  test('a profile that exports GRIDDLE_REPO fails env.login-clean even when the phase lists kettle tasks only', async () => {
    const home = homeWithProfile(['export GRIDDLE_REPO=/somewhere/secret-griddle-location'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['env.login-clean']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /GRIDDLE_REPO/)
    assert.doesNotMatch(entry.detail, /KETTLE_REPO/)
    assert.ok(!result.stdout.includes('secret-griddle-location'))
    assert.ok(!result.stderr.includes('secret-griddle-location'))
    assert.equal(result.code, 1)
  })

  test('a profile that exports a token and an ANTHROPIC_ variable fails, naming both', async () => {
    const home = homeWithProfile([`export ${AUTH}=profile-secret-value`, 'export ANTHROPIC_BASE_URL=https://gateway.invalid'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['env.login-clean']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, new RegExp(AUTH))
    assert.match(entry.detail, /ANTHROPIC_BASE_URL/)
    assert.ok(!result.stdout.includes('profile-secret-value'))
    assert.ok(!result.stdout.includes('gateway.invalid'))
  })

  test('a profile that exports GH_TOKEN fails env.login-clean without printing the value', async () => {
    const home = homeWithProfile(['export GH_TOKEN=ghp_profile-forge-secret'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['env.login-clean']
    assert.equal(entry.status, 'fail')
    assert.match(entry.detail, /GH_TOKEN/)
    assert.ok(!result.stdout.includes('profile-forge-secret'))
    assert.ok(!result.stderr.includes('profile-forge-secret'))
  })

  test('a profile that exits non-zero under set -x is unobserved, not missing, and its secret is redacted', async () => {
    const home = homeWithProfile(['set -x', 'export X=probe-secret', 'echo sk-ant-oat01-abc >&2', 'exit 3'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['tool.git']
    assert.equal(entry.status, 'unobserved', entry.detail)
    assert.match(entry.detail, /login shell: unobserved \(the login shell exited 3 before printing a path for git/)
    assert.match(entry.detail, /X=…/)
    assert.doesNotMatch(result.stdout, /probe-secret|oat01-abc/)
    assert.doesNotMatch(result.stderr, /probe-secret|oat01-abc/)
  })

  test('a clean profile passes env.login-clean', async () => {
    const home = homeWithProfile(['export HARMLESS_SETTING=1'])
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    assert.equal(result.byId['env.login-clean'].status, 'pass', result.byId['env.login-clean'].detail)
  })

  test('a profile that puts another claude first on PATH fails tool.claude, naming that claude', async () => {
    const home = newHome()
    const shadow = join(home, 'shadow')
    mkdirSync(shadow)
    writeFileSync(join(shadow, 'claude'), '#!/bin/sh\necho "2.0.0 (Claude Code)"\n')
    chmodSync(join(shadow, 'claude'), 0o755)
    for (const name of ['.zprofile', '.bash_profile']) writeFileSync(join(home, name), 'export PATH="$HOME/shadow:$PATH"\n')
    const result = await runMain(['e2e-pv'], { env: doctorEnv({ home }) })
    const entry = result.byId['tool.claude']
    assert.equal(entry.status, 'fail')
    assert.ok(entry.detail.includes(`login shell: ${join(home, 'shadow', 'claude')} 2.0.0`), entry.detail)
    assert.ok(entry.detail.includes(`doctor PATH: ${join(STUB_BIN, 'claude')} ${CLI}`), entry.detail)
    assert.match(entry.fix, /claude-code@2\.1\.307/)
  })
})

// ---------------------------------------------------------------------------------------------
// 3. bin/doctor.mjs as a process
// ---------------------------------------------------------------------------------------------

describe('bin/doctor.mjs spawned', () => {
  test('a throwaway root: every row id once, statuses that do not depend on the host, exit 1', () => {
    const result = spawnDoctor(['e2e-pv'])
    assert.deepEqual(result.rows.map(entry => entry.id), ROW_IDS, `rows: ${result.stdout}`)
    assert.equal(result.code, 1, 'the kettle checkout of the throwaway world is absent')
    assert.equal(result.byId['target.kettle'].status, 'fail')
    assert.match(result.byId['target.kettle'].detail, /does not exist/)
    const expected = {
      'account.forge-credentials': 'pass',
      'account.other-homes': 'pass',
      'env.disposable-marker': 'pass',
      'env.auth': 'pass',
      'env.updates-off': 'pass',
      'tool.uv': 'n/a',
      'tool.openspec': 'n/a',
      'tool.jscpd': 'pass',
      'tool.knip': 'pass',
      'tool.eslint': 'pass',
      'work-root': 'pass',
      'phase.config': 'pass',
      'phase.probes': 'n/a',
      'phase.builtin-skills': 'pass',
      'net.api': 'unobserved',
      'net.github': 'unobserved',
      'net.pypi': 'unobserved'
    }
    for (const [id, status] of Object.entries(expected)) assert.equal(result.byId[id].status, status, `${id}: ${result.byId[id].detail}`)
    const total = result.rows.length
    assert.equal(result.summary.pass + result.summary.fail + result.summary.unobserved + result.summary.na, total)
    assert.equal(result.summary.fail, result.rows.filter(entry => entry.status === 'fail').length)
    assert.ok(result.rows.filter(entry => entry.status === 'fail').every(entry => entry.fix), 'every fail row prints a fix')
    assert.ok(!result.stdout.includes(TOKEN))
    assert.ok(!result.stderr.includes(TOKEN))
    assert.equal(existsSync(world.work), false, 'the missing work root was not created')
  })

  test('the exit code follows the rows: an environment with no fail row would exit 0', () => {
    const result = spawnDoctor(['e2e-pv'])
    assert.equal(result.code, exitCodeOf(result.rows))
  })

  test('node bin/doctor.mjs no-such-phase exits 2 and prints no rows', () => {
    const result = spawnDoctor(['no-such-phase'])
    assert.equal(result.code, 2)
    assert.equal(result.stdout, '')
    assert.equal(result.rows.length, 0)
    assert.match(result.stderr, /no-such-phase/)
  })

  test('with the stub claude logging its argv, only --version calls are made', () => {
    const logBin = join(world.base, 'logbin')
    const logFile = join(world.base, 'claude-argv.jsonl')
    mkdirSync(logBin, { recursive: true })
    writeFileSync(
      join(logBin, 'claude'),
      [
        '#!/usr/bin/env node',
        "import { appendFileSync } from 'node:fs'",
        `appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + '\\n')`,
        `if (process.argv.includes('--version')) console.log(${JSON.stringify(`${CLI} (Claude Code)`)})`,
        'else process.exit(64)',
        ''
      ].join('\n')
    )
    chmodSync(join(logBin, 'claude'), 0o755)
    const result = spawnDoctor(['e2e-pv'], doctorEnv({ stubDirs: [logBin, STUB_BIN] }))
    assert.ok(result.rows.length > 0)
    assert.equal(result.byId['tool.claude'].status === 'pass' || result.byId['tool.claude'].status === 'fail', true)
    assert.ok(result.byId['tool.claude'].detail.includes(`doctor PATH: ${join(logBin, 'claude')} ${CLI}`), result.byId['tool.claude'].detail)
    const calls = readFileSync(logFile, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(calls.length >= 1, 'the doctor did call claude')
    for (const argv of calls) assert.deepEqual(argv, ['--version'])
  })

  describe('the arm gate row', () => {
    /** A harness root of its own, so each case's verdicts stay out of the others'. */
    function gateRoot(label, verdicts) {
      const root = join(world.base, `gate-${label}`)
      mkdirSync(join(root, 'phases'), { recursive: true })
      for (const dir of ['arms', 'probes', 'tasks']) cpSync(join(world.root, dir), join(root, dir), { recursive: true })
      for (const [id, verdict] of Object.entries(verdicts)) {
        mkdirSync(join(root, 'probes', id, '2026-12-14T00-00-00Z'), { recursive: true })
        writeFileSync(join(root, 'probes', id, '2026-12-14T00-00-00Z', 'verdict.json'), JSON.stringify({ probe: id, cli: CLI, answer: 'ok', ...verdict }))
      }
      return root
    }

    /** Run the doctor on a phase with a claude that logs its argv, and check that only --version reached it. */
    function runGate(root, phase) {
      writePhase(phase, { arms: ['openspec'] }, root)
      const logBin = join(world.base, `gate-bin-${phase}`)
      const logFile = join(world.base, `gate-argv-${phase}.jsonl`)
      mkdirSync(logBin, { recursive: true })
      writeFileSync(
        join(logBin, 'claude'),
        [
          '#!/usr/bin/env node',
          "import { appendFileSync } from 'node:fs'",
          `appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + '\\n')`,
          `if (process.argv.includes('--version')) console.log(${JSON.stringify(`${CLI} (Claude Code)`)})`,
          'else process.exit(64)',
          ''
        ].join('\n')
      )
      chmodSync(join(logBin, 'claude'), 0o755)
      const result = spawnDoctor([phase], doctorEnv({ stubDirs: [logBin, STUB_BIN], extra: { CHRONOMETER_ROOT: root } }))
      const calls = existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
      assert.ok(calls.length >= 1, 'the doctor did call claude')
      for (const argv of calls) assert.deepEqual(argv, ['--version'])
      return result.byId['phase.probes']
    }

    test('a declared probe with no passing verdict fails, naming the arm, the probe and the command', () => {
      const root = gateRoot('failed', { 'project-skill': { pass: false, answer: 'plain prompting' } })
      const entry = runGate(root, 'e2e-gate-fail')
      assert.equal(entry.status, 'fail')
      assert.match(entry.detail, /arm openspec declares the probe project-skill/)
      assert.match(entry.detail, /node bin\/probe\.mjs project-skill --phase e2e-gate-fail/)
      assert.match(entry.fix, /--phase/)
    })

    test('every declared probe passing on the pin and the recipe passes', async () => {
      const recipe = await recipeHash(join(world.root, 'arms', 'openspec'))
      const root = gateRoot('pass', { 'project-skill': { pass: true, recipe }, 'openspec-chain': { pass: true, recipe } })
      const entry = runGate(root, 'e2e-gate-pass')
      assert.equal(entry.status, 'pass', entry.detail)
      assert.match(entry.detail, /project-skill/)
      assert.match(entry.detail, /openspec-chain/)
    })

    test('a phase whose arms declare no probe is n/a', () => {
      const root = gateRoot('na', {})
      writePhase('e2e-gate-na', { arms: ['vibe', 'plan-mode'] }, root)
      const result = spawnDoctor(['e2e-gate-na'], doctorEnv({ extra: { CHRONOMETER_ROOT: root } }))
      assert.equal(result.byId['phase.probes'].status, 'n/a')
      assert.match(result.byId['phase.probes'].detail, /no probe gates this phase/)
    })
  })

  test('the fixture claude answers --version and the doctor starts no session', () => {
    const home = newHome()
    const result = spawnDoctor(['e2e-pv'], doctorEnv({ home }))
    assert.ok(result.rows.length > 0)
    assert.equal(existsSync(join(home, 'stub-calls.jsonl')), false, 'the stub logs a call only after --version, so nothing past it ran')
  })

  test('a read-only git repository is unchanged by the doctor: refs, status and index bytes', () => {
    initRepo(world.kettle)
    const rootRepo = world.root
    initRepo(rootRepo)
    // initRepo staged and left untracked files beside the arms the world already holds.
    const before = { kettle: repoState(world.kettle), root: repoState(rootRepo) }
    assert.ok(before.kettle.index.length > 0)
    assert.match(before.kettle.status, /\?\? untracked\.txt/)
    assert.match(before.kettle.refs, /refs\/tags\/demo-baseline/)
    const result = spawnDoctor(['e2e-pv'])
    const after = { kettle: repoState(world.kettle), root: repoState(rootRepo) }
    assert.deepEqual(after.kettle, before.kettle, 'kettle checkout')
    assert.deepEqual(after.root, before.root, 'harness repository')
    // The doctor did read both: the header shows the harness commit, and the tag resolved to the wrong commit.
    assert.match(result.stdout, /^harness: .* at [0-9a-f]{7,}$/m)
    assert.match(result.stdout, /^uncommitted paths: [1-9]/m)
    assert.equal(result.byId['target.kettle'].status, 'fail')
    assert.match(result.byId['target.kettle'].detail, /resolves to [0-9a-f]{12}, but the harness pins /)
  })
})
