// The pure part of the guided setup: the class table, the plan, the profile block and its transform,
// the checksum line matcher, the platform mapping and source parsing.
// Spec: guided-setup. Design: D7, D8, D13, D23, D25, D26.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ROW_IDS } from '../bin/doctor.mjs'
import {
  BLOCK_CLOSE,
  BLOCK_OPEN,
  CLASSES,
  applyBlock,
  blockNeeded,
  checksumFor,
  classOf,
  nodeArchive,
  parseSource,
  parseSourceArg,
  planSetup,
  platformOf,
  profileBlock,
  sourcesProfile,
  unclassified,
  uvArchive,
  withSourceLine
} from '../lib/setup-plan.mjs'

const PACKAGES = { claude: '@anthropic-ai/claude-code', openspec: '@fission-ai/openspec', jscpd: 'jscpd', knip: 'knip', eslint: 'eslint', 'eslint-plugin-sonarjs': 'eslint-plugin-sonarjs', '@typescript-eslint/parser': '@typescript-eslint/parser', typescript: 'typescript' }
const LINT_AT_PINS = ['eslint-plugin-sonarjs@4.2.3', '@typescript-eslint/parser@8.76.0', 'typescript@6.0.3']
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

// --- fixtures -----------------------------------------------------------------------------------

const row = (id, status = 'pass', extra = {}) => ({ id, status, detail: `${id} ${status}`, fix: status === 'fail' ? `fix ${id}` : null, ...extra })

/** Every row of a phase on kettle (one target with no install) passing, plus the run rows. */
const passing = () => [
  ...['account.not-root', 'account.other-homes', 'account.forge-credentials', 'env.disposable-marker', 'env.updates-off', 'env.login-clean', 'tool.node', 'tool.git', 'tool.claude', 'tool.jscpd', 'tool.knip', 'tool.eslint', 'tool.eslint-packages', 'target.kettle', 'work-root', 'phase.config'].map(id => row(id)),
  row('tool.uv', 'n/a'),
  row('tool.openspec', 'n/a'),
  row('env.auth', 'fail'),
  row('phase.probes', 'n/a'),
  row('phase.builtin-skills', 'fail'),
  row('net.api', 'unobserved')
]
const withRows = (rows, changes) => rows.map(item => (changes[item.id] ? { ...item, ...changes[item.id], fix: changes[item.id].status === 'fail' ? `fix ${item.id}` : null } : item))

const needsOf = (extra = {}) => ({
  phase: 'plan-mode-smoke',
  profile: { shell: 'zsh', file: '.zprofile', sourceFrom: null },
  node: { floor: '22.13', setBy: ['harness'] },
  tools: {
    claude: { needed: true, pin: '2.1.337' },
    openspec: { needed: false, pin: null },
    uv: { needed: false, pin: null },
    jscpd: { needed: true, pin: '5.4.0' },
    knip: { needed: true, pin: '6.40.0' },
    eslint: { needed: true, pin: '10.12.0' },
    'eslint-packages': { needed: true, pins: { 'eslint-plugin-sonarjs': '4.2.3', '@typescript-eslint/parser': '8.76.0', typescript: '6.0.3' } }
  },
  targets: [{ target: 'kettle', manifests: [{ task: 'T1' }], repo: '/home/r/IdeaProjects/kettle', fromVariable: false, checkout: [], run: [] }],
  ...extra
})

const BOOT = { version: '22.20.0', installed: true, newer: [] }
const prepared = (task, target = 'kettle') => ({ task, target, findings: [], materialized: true, oracleCached: true })
const plan = (over = {}) => planSetup({ rows: passing(), needs: needsOf(), taskStates: [prepared('T1')], sources: {}, startingEnv: {}, bootstrapNode: BOOT, packages: PACKAGES, ...over })
const kinds = steps => steps.map(step => step.kind)

// --- the class table ----------------------------------------------------------------------------

describe('Every row has a setup class', () => {
  test('every id of the doctor ROW_IDS has a class', () => {
    assert.deepEqual(unclassified(ROW_IDS), [])
    for (const id of ROW_IDS) assert.ok(['setup', 'person', 'run'].includes(classOf(id)), id)
  })

  test('a new doctor row without a class is reported by name', () => {
    assert.deepEqual(unclassified([...ROW_IDS, 'tool.shiny']), ['tool.shiny'])
    assert.equal(classOf('tool.shiny'), null)
    const result = plan({ rows: [...passing(), row('tool.shiny', 'fail')] })
    assert.ok(result.forPerson.some(item => item.id === 'tool.shiny' && item.why.includes('tool.shiny')), 'the plan names it, never drops it')
  })

  test('rows of any declared target have a class, with no edit to the table', () => {
    assert.equal(classOf('target.newcomer'), 'setup')
    assert.equal(classOf('deps.newcomer'), 'setup')
    assert.equal(classOf('target.'), null)
    assert.ok(!Object.keys(CLASSES).some(id => id.startsWith('target.') || id.startsWith('deps.')))
  })

  test('env.auth, phase.probes and phase.builtin-skills are left for the run', () => {
    for (const id of ['env.auth', 'phase.probes', 'phase.builtin-skills']) assert.equal(classOf(id), 'run')
  })
})

// --- the plan -----------------------------------------------------------------------------------

describe('planSetup: what the rows and the tasks call for', () => {
  test('every row passes and a snapshot is not built: the plan holds the step that builds it', () => {
    const state = { task: 'T1', target: 'kettle', findings: [{ kind: 'snapshot-missing', argv: ['targets/kettle/snapshot.mjs', 'baseline'] }], materialized: false, oracleCached: false }
    const result = plan({ taskStates: [state] })
    assert.deepEqual(kinds(result.steps), ['snapshot', 'oracle'])
    assert.deepEqual(result.steps[0].argv, ['targets/kettle/snapshot.mjs', 'baseline'])
    assert.equal(result.steps[0].command, 'node targets/kettle/snapshot.mjs baseline')
    assert.equal(result.steps[0].task, 'T1')
  })

  test('a ready account: no step, the grades still named, the run rows listed for the run', () => {
    const result = plan()
    assert.deepEqual(result.steps, [])
    assert.deepEqual(result.forPerson, [])
    assert.deepEqual(result.grades, ['T1'])
    assert.deepEqual(result.forRun.map(item => item.id), ['env.auth', 'phase.builtin-skills', 'net.api'].filter(id => id !== 'net.api'))
  })

  test('a task step list is in the order of design D23: snapshot, install with --online, materialize, oracle', () => {
    const needs = needsOf()
    const rows = [...passing(), row('deps.kettle', 'fail')]
    const full = { task: 'T1', target: 'kettle', findings: [{ kind: 'snapshot-missing', argv: ['targets/kettle/snapshot.mjs', 'baseline'] }, { kind: 'deps-missing', argv: ['bin/targets.mjs', 'install', 'kettle', '--task', 'T1'] }], materialized: false, oracleCached: false }
    const result = plan({ rows, needs, taskStates: [full] })
    assert.deepEqual(kinds(result.steps), ['snapshot', 'install', 'oracle'])
    assert.deepEqual(result.steps[1].argv, ['bin/targets.mjs', 'install', 'kettle', '--task', 'T1', '--online'])
    const cachedOnly = plan({ rows, taskStates: [{ task: 'T1', target: 'kettle', findings: [], materialized: false, oracleCached: true }] })
    assert.deepEqual(cachedOnly.steps.map(step => step.argv), [['bin/tasks.mjs', 'materialize', 'T1']])
  })

  test('a task cut from a starting commit: the oracle check is its builder, and there is no step of its own', () => {
    const state = { task: 'T5', target: 'kettle', findings: [{ kind: 'snapshot-missing', argv: ['bin/tasks.mjs', 'oracle', 'T5'] }], materialized: false, oracleCached: false }
    assert.deepEqual(plan({ taskStates: [state] }).steps.map(step => step.argv), [['bin/tasks.mjs', 'oracle', 'T5']])
  })

  test('a tool the phase does not need is not installed: openspec and uv rows are n/a', () => {
    const rows = withRows(passing(), { 'tool.claude': { status: 'fail' } })
    const result = plan({ rows })
    const npm = result.steps.find(step => step.kind === 'npm')
    assert.deepEqual(npm.packages, ['@anthropic-ai/claude-code@2.1.337'])
    assert.ok(!result.steps.some(step => step.kind === 'uv'))
    assert.ok(!npm.command.includes('openspec'))
  })

  test('a pin bump is followed: the versions in the steps are those of needs', () => {
    const rows = withRows(passing(), { 'tool.claude': { status: 'fail' }, 'tool.eslint': { status: 'fail' } })
    const needs = needsOf()
    needs.tools.claude.pin = '9.9.9'
    needs.tools.eslint.pin = '11.0.1'
    const npm = plan({ rows, needs }).steps.find(step => step.kind === 'npm')
    assert.deepEqual(npm.packages, ['@anthropic-ai/claude-code@9.9.9', 'eslint@11.0.1', ...LINT_AT_PINS])
    assert.equal(npm.command, `npm install --global --prefix ~/.npm-global @anthropic-ai/claude-code@9.9.9 eslint@11.0.1 ${LINT_AT_PINS.join(' ')}`)
  })

  test('a tool already at its pin: no step for eslint', () => {
    const rows = withRows(passing(), { 'tool.claude': { status: 'fail' } })
    assert.deepEqual(plan({ rows }).steps.find(step => step.kind === 'npm').packages, ['@anthropic-ai/claude-code@2.1.337'])
    assert.deepEqual(plan().steps, [])
  })

  test('two arms pin different versions: no OpenSpec step, the row is listed for a person', () => {
    const rows = withRows(passing(), { 'tool.openspec': { status: 'fail' } })
    const needs = needsOf()
    needs.tools.openspec = { needed: true, pin: null }
    const result = plan({ rows, needs })
    assert.ok(!result.steps.some(step => step.kind === 'npm'))
    assert.deepEqual(result.forPerson.map(item => item.id), ['tool.openspec'])
  })

  test('uv at another version: the pinned uv is installed in its place', () => {
    const rows = withRows(passing(), { 'tool.uv': { status: 'fail' } })
    const needs = needsOf()
    needs.tools.uv = { needed: true, pin: '0.12.24' }
    const step = plan({ rows, needs }).steps.find(item => item.kind === 'uv')
    assert.equal(step.version, '0.12.24')
    assert.equal(step.folder, '~/.local/bin')
  })

  test('account rows that stop the setup are returned apart, with the doctor fix line', () => {
    const rows = withRows(passing(), { 'account.forge-credentials': { status: 'fail' } })
    const result = plan({ rows })
    assert.deepEqual(result.stop.map(item => item.id), ['account.forge-credentials'])
    assert.equal(result.stop[0].fix, 'fix account.forge-credentials')
    assert.ok(!result.forPerson.some(item => item.id === 'account.forge-credentials'))
  })

  test('person rows carry the doctor fix line, and an unobserved network row is not listed', () => {
    const rows = withRows(passing(), { 'tool.git': { status: 'fail' }, 'work-root': { status: 'unobserved' } })
    const result = plan({ rows })
    assert.deepEqual(result.forPerson.map(item => item.id).sort(), ['tool.git', 'work-root'])
    assert.equal(result.forPerson.find(item => item.id === 'tool.git').fix, 'fix tool.git')
  })
})

describe('planSetup: the lint packages go with eslint', () => {
  const LINT_ROW = 'tool.eslint-packages'

  test('the row is classed as fixed by setup', () => {
    assert.equal(classOf(LINT_ROW), 'setup')
  })

  test('a runner set up before the packages were pinned: one npm step names the three and no eslint, and the row is not left for a person', () => {
    const result = plan({ rows: withRows(passing(), { [LINT_ROW]: { status: 'fail' } }) })
    assert.deepEqual(kinds(result.steps), ['npm'])
    assert.deepEqual(result.steps[0].packages, LINT_AT_PINS)
    assert.equal(result.steps[0].command, `npm install --global --prefix ~/.npm-global ${LINT_AT_PINS.join(' ')}`)
    assert.equal(result.steps[0].row, LINT_ROW)
    assert.equal(result.steps[0].prefix, '~/.npm-global')
    assert.deepEqual(result.forPerson, [])
  })

  test('private copies of typescript off their pin: the row fails and the plan names all three packages', () => {
    const rows = withRows(passing(), { [LINT_ROW]: { status: 'fail', detail: 'typescript as @typescript-eslint/parser loads it 5.9.3 is not its pin 6.0.3; typescript as eslint-plugin-sonarjs loads it 5.9.3 is not its pin 6.0.3' } })
    const npm = plan({ rows }).steps.find(step => step.kind === 'npm')
    assert.deepEqual(npm.packages, LINT_AT_PINS)
  })

  test('a fresh account: the row is unobserved, eslint is installed, and the three come in the same command', () => {
    const rows = withRows(passing(), { 'tool.eslint': { status: 'fail' }, [LINT_ROW]: { status: 'unobserved' } })
    const result = plan({ rows })
    assert.deepEqual(kinds(result.steps), ['profile', 'npm'])
    const npm = result.steps[1]
    assert.deepEqual(npm.packages, ['eslint@10.12.0', ...LINT_AT_PINS])
    assert.equal(npm.command, `npm install --global --prefix ~/.npm-global eslint@10.12.0 ${LINT_AT_PINS.join(' ')}`)
    assert.ok(npm.row.includes('tool.eslint') && npm.row.includes(LINT_ROW), npm.row)
    assert.ok(!result.forPerson.some(item => item.id === LINT_ROW), 'the step is the fix of the row')
  })

  test('eslint installed with a passing row (a wrong version): the three are named all the same', () => {
    const npm = plan({ rows: withRows(passing(), { 'tool.eslint': { status: 'fail' } }) }).steps.find(step => step.kind === 'npm')
    assert.deepEqual(npm.packages, ['eslint@10.12.0', ...LINT_AT_PINS])
  })

  test('a pin bump is followed without an edit: the command names the new version of typescript', () => {
    const needs = needsOf()
    needs.tools['eslint-packages'].pins.typescript = '6.1.0'
    const npm = plan({ rows: withRows(passing(), { [LINT_ROW]: { status: 'fail' } }), needs }).steps.find(step => step.kind === 'npm')
    assert.deepEqual(npm.packages, ['eslint-plugin-sonarjs@4.2.3', '@typescript-eslint/parser@8.76.0', 'typescript@6.1.0'])
  })

  test('packages already at their pins: no step names any of them', () => {
    assert.deepEqual(plan().steps, [])
    const other = plan({ rows: withRows(passing(), { 'tool.claude': { status: 'fail' } }) }).steps.find(step => step.kind === 'npm')
    for (const name of ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']) assert.ok(!other.command.includes(name), name)
    assert.ok(!other.row.includes(LINT_ROW))
  })

  test('a pin the file does not give: the row is listed for a person and no version is guessed', () => {
    const needs = needsOf()
    needs.tools['eslint-packages'].pins.typescript = null
    const result = plan({ rows: withRows(passing(), { [LINT_ROW]: { status: 'fail' } }), needs })
    assert.ok(!result.steps.some(step => step.kind === 'npm'))
    assert.deepEqual(result.forPerson.map(item => item.id), [LINT_ROW])
  })

  test('no login shell and a block to write: the row is not installed under a profile that cannot be written, and is listed', () => {
    const needs = needsOf({ profile: { shell: null, file: null, sourceFrom: null } })
    const rows = withRows(passing(), { 'tool.claude': { status: 'fail' }, [LINT_ROW]: { status: 'fail' } })
    const result = plan({ rows, needs })
    assert.ok(!result.steps.some(step => step.kind === 'npm'))
    assert.ok(result.forPerson.some(item => item.id === LINT_ROW))
  })
})

describe('planSetup: clones and the steps behind them', () => {
  const missing = () => needsOf({ targets: [{ target: 'kettle', manifests: [{ task: 'T1' }, { task: 'T2' }], repo: '/home/r/IdeaProjects/kettle', fromVariable: false, checkout: [{ kind: 'checkout-missing' }], run: [] }] })
  const unbuilt = task => ({ task, target: 'kettle', findings: [{ kind: 'unobserved', argv: ['targets/kettle/snapshot.mjs', 'baseline'] }], materialized: false, oracleCached: false })
  const rowsMissing = () => withRows(passing(), { 'target.kettle': { status: 'fail' } })

  test('steps behind a clone are listed under it, by kind', () => {
    const result = plan({ rows: rowsMissing(), needs: missing(), taskStates: [unbuilt('T1'), unbuilt('T2')], sources: { kettle: '/b/kettle.bundle' } })
    assert.deepEqual(kinds(result.steps), ['clone'])
    assert.equal(result.steps[0].source, '/b/kettle.bundle')
    assert.deepEqual(kinds(result.steps[0].children), ['oracle', 'oracle'])
    assert.deepEqual(result.steps[0].children.map(step => step.task), ['T1', 'T2'])
    assert.deepEqual(result.forPerson, [])
  })

  test('no source given: the target row is listed for a person and its unbuilt tasks are unprepared', () => {
    const result = plan({ rows: rowsMissing(), needs: missing(), taskStates: [unbuilt('T1'), unbuilt('T2')] })
    assert.deepEqual(result.steps, [])
    assert.deepEqual(result.forPerson.map(item => item.id), ['target.kettle'])
    assert.match(result.forPerson[0].fix, /--source kettle=/)
    assert.deepEqual(result.unprepared.map(item => item.task), ['T1', 'T2'])
    assert.deepEqual(result.grades, [])
  })

  test('the variable names a path that does not exist: nothing is cloned, the variable is named', () => {
    const needs = missing()
    needs.targets[0].fromVariable = true
    const result = plan({ rows: rowsMissing(), needs, taskStates: [unbuilt('T1')], sources: { kettle: '/b/kettle.bundle' } })
    assert.ok(!result.steps.some(step => step.kind === 'clone'))
    assert.deepEqual(result.forPerson.map(item => item.id), ['target.kettle'])
    assert.ok(result.forPerson[0].fix.includes('KETTLE_REPO decides where kettle is read from'))
  })

  const incomplete = (fields = { checkout: [{ kind: 'commit-unresolved' }] }) => {
    const needs = missing()
    Object.assign(needs.targets[0], { checkout: [], commitsMissing: [], pinsMoved: false }, fields)
    return needs
  }

  test('an existing checkout that lacks a commit, with a source: a fetch, never a clone, with its tasks under it', () => {
    const result = plan({ rows: rowsMissing(), needs: incomplete(), taskStates: [unbuilt('T1')], sources: { kettle: '/b/kettle.bundle' } })
    assert.deepEqual(kinds(result.steps), ['fetch'])
    assert.equal(result.steps[0].source, '/b/kettle.bundle')
    assert.equal(result.steps[0].dest, '/home/r/IdeaProjects/kettle')
    assert.deepEqual(kinds(result.steps[0].children), ['oracle'])
    assert.deepEqual(result.forPerson, [])
  })

  test('only a task source commit missing is fetched too', () => {
    const result = plan({ rows: rowsMissing(), needs: incomplete({ commitsMissing: ['abc1234'] }), taskStates: [unbuilt('T1')], sources: { kettle: '/b/kettle.bundle' } })
    assert.deepEqual(kinds(result.steps), ['fetch'])
  })

  test('a declared ref on another commit, a variable or no source: no fetch, the row is listed for a person', () => {
    const cases = [
      [incomplete({ commitsMissing: ['abc1234'], pinsMoved: true }), { kettle: '/b/kettle.bundle' }],
      [Object.assign(incomplete(), {}), {}],
      [(() => { const needs = incomplete(); needs.targets[0].fromVariable = true; return needs })(), { kettle: '/b/kettle.bundle' }]
    ]
    for (const [needs, sources] of cases) {
      const result = plan({ rows: rowsMissing(), needs, taskStates: [unbuilt('T1')], sources })
      assert.ok(!result.steps.some(step => step.kind === 'fetch' || step.kind === 'clone'))
      assert.deepEqual(result.forPerson.map(item => item.id), ['target.kettle'])
      assert.deepEqual(result.unprepared.map(item => item.task), ['T1'])
    }
  })

  test('no source: the fix names the hint beside --source', () => {
    const hint = 'set CHRONOMETER_TARGETS_TOKEN'
    for (const needs of [missing(), incomplete()]) {
      const result = plan({ rows: rowsMissing(), needs, taskStates: [unbuilt('T1')], sourceHint: hint })
      assert.match(result.forPerson[0].fix, /set CHRONOMETER_TARGETS_TOKEN, or pass --source kettle=/)
    }
  })

  test('the targets repository step comes ahead of the clones it is the source of', () => {
    const step = { kind: 'targets', label: 'clone the targets repository into /t', command: 'git clone', children: [] }
    const result = plan({ rows: rowsMissing(), needs: missing(), taskStates: [unbuilt('T1')], sources: { kettle: '/t/kettle.bundle' }, targetsRepo: step })
    assert.deepEqual(kinds(result.steps), ['targets', 'clone'])
  })
})

describe('planSetup: the Node', () => {
  const nodeFail = () => withRows(passing(), { 'tool.node': { status: 'fail' } })
  const griddle = (floor = '26.0.0') => needsOf({ node: { floor, setBy: ['griddle'] }, targets: [{ target: 'griddle', manifests: [{ task: 'G1' }], repo: '/r/griddle', fromVariable: false, checkout: [], run: [] }] })
  const griddleRows = rows => [...rows, row('target.griddle'), row('deps.griddle')]
  const gState = { task: 'G1', target: 'griddle', findings: [{ kind: 'deps-missing', argv: ['bin/targets.mjs', 'install', 'griddle', '--task', 'G1'] }], materialized: true, oracleCached: true }

  test('a target that needs Node 26: the floor is installed under ~/opt/node26 after the profile block, whose PATH begins with it', () => {
    const result = plan({ rows: griddleRows(nodeFail()), needs: griddle(), taskStates: [gState] })
    assert.deepEqual(kinds(result.steps.slice(0, 2)), ['profile', 'node'])
    const node = result.steps[1]
    assert.equal(node.version, '26.0.0')
    assert.equal(node.folder, '~/opt/node26')
    assert.ok(result.steps[0].block.includes('export PATH="$HOME/opt/node26/bin:$HOME/.npm-global/bin:'))
    assert.deepEqual(result.nodeMajors, [26])
  })

  test('an older Node in the folder: nothing is downloaded, the row is listed for a person naming the folder', () => {
    const boot = { ...BOOT, newer: [{ major: 26, version: '26.0.0' }] }
    const result = plan({ rows: griddleRows(nodeFail()), needs: griddle('26.2.0'), taskStates: [gState], bootstrapNode: boot })
    assert.ok(!result.steps.some(step => step.kind === 'node'))
    const listed = result.forPerson.find(item => item.id === 'tool.node')
    assert.ok(listed.why.includes('~/opt/node26') && listed.why.includes('26.0.0'))
  })

  test('a folder that meets the floor needs no download, and the block names it', () => {
    const boot = { ...BOOT, newer: [{ major: 26, version: '26.1.0' }] }
    const result = plan({ rows: griddleRows(nodeFail()), needs: griddle(), taskStates: [], bootstrapNode: boot })
    assert.ok(!result.steps.some(step => step.kind === 'node'))
    assert.ok(result.steps[0].block.includes('$HOME/opt/node26/bin:'))
  })

  test('started without the bootstrap: the node row is listed for a person with sh setup.sh as the fix', () => {
    const result = plan({ rows: nodeFail(), bootstrapNode: { version: '22.20.0', installed: false, newer: [] } })
    const listed = result.forPerson.find(item => item.id === 'tool.node')
    assert.match(listed.fix, /sh setup\.sh/)
    assert.ok(!result.steps.some(step => step.kind === 'node'))
  })

  test('a floor above the bootstrap that is not a full x.y.z is listed for a person', () => {
    const result = plan({ rows: griddleRows(nodeFail()), needs: griddle('26'), taskStates: [] })
    assert.ok(result.forPerson.some(item => item.id === 'tool.node' && /guessed/.test(item.why)))
    assert.ok(!result.steps.some(step => step.kind === 'node'))
  })

  test('steps behind the Node: with no node on the login PATH the task steps sit under the profile step and none is listed for a person', () => {
    const needs = griddle('22.13')
    needs.targets[0].run = [{ kind: 'node-unreadable', argv: null }]
    const state = { task: 'G1', target: 'griddle', findings: [{ kind: 'unobserved', argv: ['bin/tasks.mjs', 'oracle', 'G1'] }], materialized: false, oracleCached: false }
    const result = plan({ rows: griddleRows(nodeFail()), needs, taskStates: [state] })
    assert.deepEqual(kinds(result.steps), ['profile'])
    assert.deepEqual(kinds(result.steps[0].children), ['install', 'oracle'])
    assert.deepEqual(result.forPerson, [])
  })
})

describe('planSetup: the profile', () => {
  test('a marker row that fails puts the block first, ahead of every other step', () => {
    const rows = withRows(passing(), { 'env.disposable-marker': { status: 'fail' }, 'tool.claude': { status: 'fail' } })
    const result = plan({ rows })
    assert.deepEqual(kinds(result.steps), ['profile', 'npm'])
    assert.equal(result.steps[0].file, '.zprofile')
    assert.ok(result.block.startsWith(BLOCK_OPEN))
  })

  test('no login shell: no block, and the rows the block would fix are listed for a person', () => {
    const needs = needsOf({ profile: { shell: null, file: null, sourceFrom: null } })
    const rows = withRows(passing(), { 'env.updates-off': { status: 'fail' }, 'tool.claude': { status: 'fail' } })
    const result = plan({ rows, needs })
    assert.deepEqual(result.steps, [])
    assert.deepEqual(result.forPerson.map(item => item.id).sort(), ['env.updates-off', 'tool.claude'])
  })
})

// --- the block and the transform ----------------------------------------------------------------

describe('The profile block and its transform', () => {
  const block = profileBlock({ nodeMajors: [26] })

  test('a second run: one block, and the file is byte-identical after the second write', () => {
    const first = applyBlock('', block)
    const second = applyBlock(first.text, block)
    assert.equal(second.text, first.text)
    assert.equal(second.changed, false)
    assert.equal(first.text.split(BLOCK_OPEN).length - 1, 1)
  })

  test("lines of the person's own stay, unchanged and in place", () => {
    const own = "# my profile\nalias ll='ls -l'\nexport EDITOR=vi\n"
    const done = applyBlock(own, block)
    assert.ok(done.text.startsWith(own))
    const again = applyBlock(`${done.text}alias after=1\n`, profileBlock({ nodeMajors: [26, 28] }))
    assert.ok(again.text.startsWith(own))
    assert.ok(again.text.endsWith('alias after=1\n'))
    assert.ok(again.text.includes('$HOME/opt/node28/bin:$HOME/opt/node26/bin:'))
    assert.equal(again.text.split(BLOCK_OPEN).length - 1, 1)
  })

  test('half a block is refused, whichever marker line is missing', () => {
    const open = applyBlock(`alias a=1\n${BLOCK_OPEN}\nexport X=1\n`, block)
    assert.equal(open.ok, false)
    assert.match(open.problem, /no closing one/)
    const close = applyBlock(`export X=1\n${BLOCK_CLOSE}\n`, block)
    assert.equal(close.ok, false)
    assert.match(close.problem, /no opening one/)
  })

  test('bash: the one line that sources ~/.profile is added once', () => {
    assert.equal(sourcesProfile('export A=1\n'), false)
    const once = withSourceLine('export A=1\n')
    assert.equal(once, 'export A=1\n. ~/.profile\n')
    assert.equal(sourcesProfile(once), true)
    assert.equal(withSourceLine(once), once)
    assert.equal(sourcesProfile('if [ -f ~/.profile ]; then . ~/.profile; fi'), false, 'a conditional is not counted as one line the setup can rely on')
    assert.equal(sourcesProfile('source "$HOME/.profile"\n'), true)
  })

  test('the block is clean for every set of Node folders, the empty set included', () => {
    const forbidden = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_', 'GH_TOKEN', 'GITHUB_TOKEN', 'KETTLE_REPO', 'GRIDDLE_REPO']
    for (const majors of [[], [26], [24, 26], [26, 24], [26, 26], ['26'], [30, 26, 24]]) {
      const text = profileBlock({ nodeMajors: majors })
      for (const word of forbidden) assert.ok(!text.includes(word), `${word} in ${JSON.stringify(majors)}`)
      const path = text.split('\n').find(line => line.startsWith('export PATH='))
      assert.ok(!path.includes('::'), path)
      assert.ok(!path.startsWith('export PATH=":'), path)
      assert.ok(path.endsWith('$HOME/.local/bin:$PATH"'), path)
      assert.deepEqual(text.split('\n').filter(line => line.startsWith('export ')).length, 3)
    }
    assert.ok(profileBlock({ nodeMajors: [24, 26] }).includes('"$HOME/opt/node26/bin:$HOME/opt/node24/bin:$HOME/.npm-global/bin'))
  })
})

describe('The block is written only when it is needed', () => {
  const block = profileBlock()
  const handBuilt = 'export PATH="$HOME/.npm-global/bin:$HOME/opt/node/bin:$HOME/.local/bin:$PATH"\nexport DISABLE_UPDATES=1\nexport CHRONOMETER_DISPOSABLE_RUNNER=1\n'

  test('a runner built by hand: the three settings without the block, and no marker, updates or tool row fails', () => {
    assert.equal(blockNeeded({ rows: passing(), profileText: handBuilt, block }), false)
    assert.deepEqual(plan({ profileText: handBuilt }).steps, [])
  })

  test('a second phase raises the Node floor: the block is written again, with node26 first', () => {
    const old = applyBlock('', block).text
    const rows = withRows(passing(), { 'tool.node': { status: 'fail' } })
    const needs = needsOf({ node: { floor: '26.0.0', setBy: ['griddle'] } })
    assert.equal(blockNeeded({ rows, profileText: old, block: profileBlock({ nodeMajors: [26] }) }), true)
    const result = plan({ rows, needs, profileText: old })
    assert.ok(result.steps[0].block.includes('export PATH="$HOME/opt/node26/bin:'))
  })

  test('the block is already right and tool.claude fails: no write', () => {
    const rows = withRows(passing(), { 'tool.claude': { status: 'fail' } })
    const text = `alias a=1\n${block}\n`
    assert.equal(blockNeeded({ rows, profileText: text, block }), false)
    const result = plan({ rows, profileText: text })
    assert.deepEqual(kinds(result.steps), ['npm'])
  })

  test('a failing marker row with no block in the file is written, and a passing account never is', () => {
    const rows = withRows(passing(), { 'env.disposable-marker': { status: 'fail' } })
    assert.equal(blockNeeded({ rows, profileText: null, block }), true)
    assert.equal(blockNeeded({ rows: passing(), profileText: null, block }), false)
  })
})

// --- the checksum line matcher ------------------------------------------------------------------

describe('checksumFor', () => {
  const file = 'node-v22.20.0-linux-x64.tar.gz'

  test('a matched line, in Node and in uv format', () => {
    assert.deepEqual(checksumFor(`${HASH_B}  other.tar.gz\n${HASH_A}  ${file}\n`, file), { status: 'found', hash: HASH_A })
    assert.deepEqual(checksumFor(`${HASH_A.toUpperCase()} *${file}\n`, file), { status: 'found', hash: HASH_A })
    assert.deepEqual(checksumFor(`${HASH_A}  ./${file}\r\n`, file), { status: 'found', hash: HASH_A })
  })

  test('a missing line: another file, a longer name and an empty list', () => {
    assert.deepEqual(checksumFor(`${HASH_A}  ${file}.sig\n${HASH_B}  x-${file}\n`, file), { status: 'missing' })
    assert.deepEqual(checksumFor('', file), { status: 'missing' })
    assert.deepEqual(checksumFor(`${'z'.repeat(64)}  ${file}\n`, file), { status: 'missing' })
  })

  test('two different hashes for one file are a conflict, the same hash twice is not', () => {
    assert.deepEqual(checksumFor(`${HASH_A}  ${file}\n${HASH_B}  ${file}\n`, file), { status: 'conflict', hashes: [HASH_A, HASH_B] })
    assert.equal(checksumFor(`${HASH_A}  ${file}\n${HASH_A}  ${file}\n`, file).status, 'found')
  })
})

// --- the platform mapping -----------------------------------------------------------------------

describe('platformOf', () => {
  test('maps uname the way the guide does', () => {
    assert.deepEqual(platformOf({ system: 'Darwin', machine: 'arm64' }), { os: 'darwin', cpu: 'arm64', uvOs: 'apple-darwin', uvCpu: 'aarch64' })
    assert.deepEqual(platformOf({ system: 'Linux', machine: 'x86_64' }), { os: 'linux', cpu: 'x64', uvOs: 'unknown-linux-gnu', uvCpu: 'x86_64' })
    assert.deepEqual(platformOf({ system: 'Linux', machine: 'aarch64' }), { os: 'linux', cpu: 'arm64', uvOs: 'unknown-linux-gnu', uvCpu: 'aarch64' })
  })

  test('refuses another system or machine, and builds the archive names from it', () => {
    assert.equal(platformOf({ system: 'SunOS', machine: 'x86_64' }), null)
    assert.equal(platformOf({ system: 'Linux', machine: 'riscv64' }), null)
    const platform = platformOf({ system: 'Linux', machine: 'x86_64' })
    assert.deepEqual(nodeArchive('26.0.0', platform), {
      file: 'node-v26.0.0-linux-x64.tar.gz',
      url: 'https://nodejs.org/dist/v26.0.0/node-v26.0.0-linux-x64.tar.gz',
      listUrl: 'https://nodejs.org/dist/v26.0.0/SHASUMS256.txt',
      listFormat: 'shasums'
    })
    const uv = uvArchive('0.12.24', platform)
    assert.equal(uv.file, 'uv-x86_64-unknown-linux-gnu.tar.gz')
    assert.equal(uv.listUrl, `${uv.url}.sha256`)
  })
})

// --- source parsing (design D26) ----------------------------------------------------------------

describe('parseSource', () => {
  const home = '/home/runner'
  const cwd = '/work/here'
  const present = new Set(['/home/runner/kettle.bundle', '/work/here/kettle.git', '/abs/clone'])
  const options = { home, cwd, exists: path => present.has(path) }

  test('a ~/ path is expanded, a relative path is resolved against the starting folder, an absolute path is kept', () => {
    assert.deepEqual(parseSource('~/kettle.bundle', options), { ok: true, path: '/home/runner/kettle.bundle' })
    assert.deepEqual(parseSource('kettle.git', options), { ok: true, path: '/work/here/kettle.git' })
    assert.deepEqual(parseSource('./kettle.git', options), { ok: true, path: '/work/here/kettle.git' })
    assert.deepEqual(parseSource('  /abs/clone  ', options), { ok: true, path: '/abs/clone' })
  })

  test('a URL and the other forms are refused with the reason, and never become a path', () => {
    for (const value of ['https://host/repo', 'ssh://host/repo', 'ext::sh -c id', '--upload-pack=x', 'git@host:org/repo.git', 'file:///etc/passwd']) {
      const result = parseSource(value, options)
      assert.equal(result.ok, false, value)
      assert.match(result.reason, /bundle file or a folder/, value)
      assert.ok(!result.skip, value)
    }
  })

  test('a path that does not exist is refused, and an empty answer is a skip', () => {
    const missing = parseSource('~/nope.bundle', options)
    assert.equal(missing.ok, false)
    assert.ok(missing.reason.includes('/home/runner/nope.bundle'))
    assert.deepEqual(parseSource('   ', options), { ok: false, skip: true, reason: 'no source given' })
  })

  test('the --source argument splits at the first =', () => {
    assert.deepEqual(parseSourceArg('kettle=/a=b'), { target: 'kettle', value: '/a=b' })
    assert.equal(parseSourceArg('kettle'), null)
    assert.equal(parseSourceArg('=x'), null)
  })
})
