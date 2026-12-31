// The command bin/compare.mjs (spec: comparison-run): one test for each scenario, named after it.
//
// Everything is a throwaway harness root under os.tmpdir(): two small phases, the arms' probe
// declarations, their verdicts and a ledger. No test starts a real child, makes a real readiness check
// or asks a real terminal: `spawnStep` records the argv it is given, and the fake driver writes the rows
// a real one would, for the cells that have none.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { otherCommands, parsePsFamily } from '../bin/clean.mjs'
import { main, startStep } from '../bin/compare.mjs'
import { gateOf } from '../lib/compare.mjs'
import { criterion } from '../lib/criterion.mjs'
import { appendRow, cellKey, pendingCells, readRows } from '../lib/ledger.mjs'
import { interleave } from '../lib/phase.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-compare-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const CLI = '1.2.3'
const SHARED = {
  tasks: ['t-1', 't-2'],
  repetitions: 2,
  model: 'claude-test-1',
  cli: CLI,
  permissionMode: 'bypassPermissions',
  authVar: 'TEST_TOKEN',
  workRoot: '/tmp/chrono-compare-work',
  graderRules: 2,
  stepBudgetUsd: 100,
  stepMaxTurns: 2000,
  stepWallClockMinutes: 240,
  gateRepeatLimit: 3
}
const CONTROL = { id: 'small-control', arms: ['openspec', 'interlock'], livingSpecsFor: [], ceilingUsd: 70, ...SHARED }
const PHASE = { id: 'small', arms: ['vibe', 'openspec', 'interlock'], onceFor: ['vibe'], livingSpecsFor: ['openspec', 'interlock'], control: 'small-control', ceilingUsd: 90, ...SHARED }
const ARM_PROBES = { vibe: undefined, openspec: ['project-skill', 'openspec-chain'], interlock: ['plugin-slash', 'interlock-chain'] }

const IN_ORDER = [
  'run.mjs small-control',
  'mutation.mjs small-control',
  'report.mjs small-control',
  'run.mjs small',
  'mutation.mjs small',
  'report.mjs small',
  'summary.mjs small'
]
const OF_CONTROL = IN_ORDER.slice(0, 3)

const PASSED = { status: 'ok', reason: null, criteria: { 'workflow-complete': 'pass' } }
const NOT_COMPLETED = { status: 'ok', reason: null, criteria: { 'workflow-complete': 'fail' } }
const CAPPED = { status: 'capped', reason: 'cap: step 2 reached its budget', criteria: { 'workflow-complete': 'fail' } }

const READY = [criterion('tool.claude', { status: 'pass', detail: 'found' }), criterion('phase.probes', { status: 'pass', detail: '4 verdict(s)' }), criterion('phase.builtin-skills', { status: 'pass', detail: 'recorded' })]
/** The ready rows with some of them failing. */
const failing = (...ids) => READY.map(row => (ids.includes(row.id) ? criterion(row.id, { status: 'fail', detail: `${row.id} is not right`, fix: `put ${row.id} right` }) : row))

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

let roots = 0
function harness({ phase = PHASE, control = CONTROL } = {}) {
  const root = join(TMP, `root-${(roots += 1)}`)
  writeJson(join(root, 'phases', 'small.json'), phase)
  writeJson(join(root, 'phases', 'small-control.json'), control)
  for (const [name, probes] of Object.entries(ARM_PROBES)) {
    writeJson(join(root, 'arms', name, 'arm.json'), { name, ...(probes ? { probes } : {}) })
    for (const id of probes ?? []) writeVerdict(root, id)
  }
  writeJson(join(root, 'probes', 'builtin-skills.json'), { cli: CLI, skills: [] })
  for (const task of phase.tasks) writeJson(join(root, 'tasks', task, 'task.json'), { task })
  return root
}

const writeVerdict = (root, id) => writeJson(join(root, 'probes', id, '20260101T000000Z', 'verdict.json'), { probe: id, answer: 'yes', pass: true, cli: CLI })
const ledgerOf = root => join(root, 'results', 'runs.jsonl')

/**
 * Run the command with every effect faked. `readiness` is the rows of each check in turn, the last one
 * repeated; `outcomeOf(phaseId, cellKey)` is what the fake driver records for a cell (null: it ends before
 * it); `exitOf(line)` the exit code of a child, `line` being its script and arguments; `verdictOf(id)` whether
 * the verdict a fake probe writes passes; `running` the harness commands that are running.
 */
async function compare(root, { argv = ['small', '--yes'], readiness = [READY], outcomeOf = () => PASSED, exitOf = () => 0, signalOf = () => null, onStart = () => {}, answer, isTTY = false, running = [], reportRoot = root, verdictOf = () => true } = {}) {
  const seen = { children: [], events: [], ran: [], checks: 0, asked: [], out: '', err: '' }
  const code = await main(argv, {
    env: { CHRONOMETER_ROOT: root },
    reportRoot,
    running: () => running,
    log: text => { seen.out += `${text}\n` },
    warn: text => { seen.err += `${text}\n` },
    isTTY,
    ask: async question => {
      seen.asked.push(question)
      return answer
    },
    readiness: async () => {
      const rows = readiness[Math.min(seen.checks, readiness.length - 1)]
      seen.checks += 1
      seen.events.push('check')
      return { header: ['harness: a test'], notes: [], rows }
    },
    spawnStep: async ([script, ...args]) => {
      const line = [basename(script), ...args].join(' ')
      seen.children.push(line)
      seen.events.push(line)
      onStart(line)
      // A fake probe records what a real one would: a verdict, passing or not, or the built-in skills.
      if (basename(script) === 'probe.mjs' && exitOf(line) === 0) {
        if (args[0] === 'builtin-skills') writeJson(join(root, 'probes', 'builtin-skills.json'), { cli: CLI, skills: [] })
        else writeJson(join(root, 'probes', args[0], '20260102T000000Z', 'verdict.json'), { probe: args[0], answer: verdictOf(args[0]) ? 'yes' : 'no', pass: verdictOf(args[0]), cli: CLI })
      }
      const phase = { 'run.mjs small-control': CONTROL, 'run.mjs small': PHASE }[line]
      if (phase) {
        for (const cell of pendingCells(interleave(phase), readRows(ledgerOf(root)), phase.id)) {
          const outcome = outcomeOf(phase.id, cellKey(cell))
          if (outcome === null) break
          appendRow(ledgerOf(root), { phase: phase.id, ...cell, runId: `${cell.task}-${cell.arm}-${cell.rep}`, ...outcome })
          seen.ran.push(`${phase.id} ${cellKey(cell)}`)
        }
      }
      return { code: exitOf(line), signal: signalOf(line) }
    }
  })
  return { code, ...seen }
}

describe('One command runs a comparison and its control', () => {
  it('The steps run in order', async () => {
    const result = await compare(harness())
    assert.deepEqual(result.children, IN_ORDER)
    assert.deepEqual(result.events, ['check', ...IN_ORDER])
    assert.equal(result.code, 0)
    assert.match(result.out, /\[pass\] tool\.claude[\s\S]*pass 3, fail 0, unobserved 0, n\/a 0/)
  })

  it('A phase without a control', async () => {
    const { control, ...alone } = PHASE
    const result = await compare(harness({ phase: alone }))
    assert.equal(result.code, 2)
    assert.deepEqual(result.events, [])
    assert.match(result.err, /phase small names no control/)
  })

  it('A phase or a control that is not valid', async () => {
    for (const [files, says] of [
      [{ phase: { ...PHASE, ceilingUsd: null } }, /phase small is refused[\s\S]*ceilingUsd is null/],
      [{ control: { ...CONTROL, ceilingUsd: null } }, /phase small-control is refused[\s\S]*ceilingUsd is null/],
      [{ control: { ...CONTROL, repetitions: 1 } }, /control "small-control": repetitions is 1 there and 2 here/]
    ]) {
      const result = await compare(harness(files))
      assert.equal(result.code, 2)
      assert.deepEqual(result.events, [])
      assert.match(result.err, says)
    }
  })

  it('The plan is printed and nothing runs', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'interlock-chain'), { recursive: true })
    const result = await compare(root, { argv: ['small', '--dry-run'] })
    assert.equal(result.code, 0)
    assert.deepEqual(result.events, [])
    assert.deepEqual(result.asked, [])
    assert.match(result.out, /control small-control: 8 runs, ceiling \$70/)
    assert.match(result.out, /comparison small: 10 runs, ceiling \$90/)
    const commands = [...result.out.matchAll(/node bin\/(\S+\.mjs [^\n(]*)/g)].map(found => found[1].trim())
    assert.deepEqual(commands, ['setup.mjs small', 'probe.mjs interlock-chain --phase small --max-budget-usd 10 --max-turns 200 --timeout-minutes 45', ...IN_ORDER])
  })

  it('A phase file outside the phases folder is passed on by its path', async () => {
    const root = harness()
    const elsewhere = join(root, 'elsewhere')
    writeJson(join(elsewhere, 'mine.json'), PHASE)
    writeJson(join(elsewhere, 'small-control.json'), CONTROL)
    const result = await compare(root, { argv: [join(elsewhere, 'mine.json'), '--dry-run'] })
    assert.equal(result.code, 0)
    assert.ok(result.out.includes(`node bin/run.mjs ${join(elsewhere, 'small-control.json')}\n`))
    assert.ok(result.out.includes(`node bin/run.mjs ${join(elsewhere, 'mine.json')}\n`))
  })

  it('A command line it cannot use', async () => {
    for (const argv of [[], ['small', '--force'], ['small', 'other'], ['no-such-phase']]) {
      const result = await compare(harness(), { argv })
      assert.equal(result.code, 2)
      assert.deepEqual(result.events, [])
    }
  })
})

describe('What the command refuses before it starts anything', () => {
  it('A task that is not in the catalog', async () => {
    const root = harness()
    rmSync(join(root, 'tasks', 't-2'), { recursive: true })
    const result = await compare(root)
    assert.equal(result.code, 2)
    assert.deepEqual(result.events, [])
    assert.match(result.err, /tasks\/t-2\/ is not in the catalog/)
  })

  it('A root that the report does not read', async () => {
    const result = await compare(harness(), { reportRoot: join(TMP, 'elsewhere') })
    assert.equal(result.code, 2)
    assert.deepEqual(result.events, [])
    assert.match(result.err, /CHRONOMETER_ROOT/)
  })

  it('Another harness command is running', async () => {
    const result = await compare(harness(), { running: [{ command: 'bin/run.mjs', args: 'node bin/run.mjs small-control' }] })
    assert.equal(result.code, 2)
    assert.deepEqual(result.events, [])
    assert.match(result.err, /Another harness command is running: bin\/run\.mjs/)
  })

  it('A second start of the command', async () => {
    const result = await compare(harness(), { running: [{ pid: 20, command: 'bin/compare.mjs', args: 'node bin/compare.mjs small --yes' }] })
    assert.equal(result.code, 2)
    assert.deepEqual(result.events, [])
    assert.match(result.err, /Another harness command is running: bin\/compare\.mjs/)
  })

  it('Processes that cannot be listed are said, and do not stop it', async () => {
    const result = await compare(harness(), { running: null })
    assert.equal(result.code, 0)
    assert.match(result.err, /could not be told/)
  })
})

describe('otherCommands leaves out the command and what it was started from', () => {
  const ME = 501
  const table = [
    { pid: 1, ppid: 0, uid: 0, args: '/sbin/launchd' },
    { pid: 5, ppid: 1, uid: ME, args: "ssh: sh -c 'node bin/doctor.mjs small && node bin/compare.mjs small --yes'" },
    { pid: 10, ppid: 5, uid: ME, args: 'caffeinate -i node bin/compare.mjs small --yes' },
    { pid: 11, ppid: 10, uid: ME, args: 'node bin/compare.mjs small --yes' }
  ]
  const others = extra => otherCommands({ pid: 11, uid: ME, listProcesses: () => [...table, ...extra] })

  it('its own line, its wrapper and the shell that names another command are not counted', () => {
    assert.deepEqual(others([]), [])
  })

  it('a second start and a driver of this user are counted, another user is not', () => {
    const found = others([
      { pid: 20, ppid: 1, uid: ME, args: 'node bin/compare.mjs small --yes' },
      { pid: 21, ppid: 20, uid: ME, args: 'node /repo/bin/run.mjs small-control' },
      { pid: 30, ppid: 1, uid: ME + 1, args: 'node bin/run.mjs small' },
      { pid: 31, ppid: 1, uid: ME, args: 'node bin/report.mjs small' }
    ])
    assert.deepEqual(found.map(entry => [entry.pid, entry.command]), [[20, 'bin/compare.mjs'], [21, 'bin/run.mjs']])
  })

  it('processes that cannot be listed give null', () => {
    assert.equal(otherCommands({ pid: 11, uid: ME, listProcesses: () => null, procRoot: join(TMP, 'no-proc') }), null)
  })

  it('reads pid, parent and user from a line of ps', () => {
    assert.deepEqual(parsePsFamily('  11    10   501 node bin/compare.mjs small --yes\n\n'), [{ pid: 11, ppid: 10, uid: 501, args: 'node bin/compare.mjs small --yes' }])
  })
})

describe('The command asks once before it spends', () => {
  it('The operator says yes', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'interlock-chain'), { recursive: true })
    const result = await compare(root, { argv: ['small'], isTTY: true, answer: 'yes' })
    assert.equal(result.code, 0)
    assert.equal(result.asked.length, 1)
    assert.match(result.out, /8 runs, ceiling \$70[\s\S]*10 runs, ceiling \$90[\s\S]*interlock-chain: each step under \$10, 200 turns, 45 minutes/)
    assert.deepEqual(result.children, IN_ORDER)
  })

  it('The operator says no', async () => {
    for (const answer of ['no', '', 'y', 'yes please']) {
      const result = await compare(harness(), { argv: ['small'], isTTY: true, answer })
      assert.equal(result.code, 2)
      assert.deepEqual(result.children, [])
    }
  })

  it('No terminal and no --yes', async () => {
    const result = await compare(harness(), { argv: ['small'], isTTY: false })
    assert.equal(result.code, 2)
    assert.deepEqual(result.children, [])
    assert.deepEqual(result.asked, [])
    assert.match(result.err, /--yes/)
  })
})

describe('The command prepares a runner that is not ready', () => {
  it('A ready runner', async () => {
    const result = await compare(harness())
    assert.equal(result.checks, 1)
    assert.equal(result.children[0], 'run.mjs small-control')
    assert.ok(!result.children.some(line => /^(setup|probe)\.mjs/.test(line)))
  })

  it('A runner without its tools', async () => {
    const result = await compare(harness(), { readiness: [failing('tool.claude', 'phase.probes'), READY] })
    assert.deepEqual(result.events, ['check', 'setup.mjs small', 'check', ...IN_ORDER])
    assert.equal(result.code, 0)
  })

  it('The profile is not in effect yet', async () => {
    const result = await compare(harness(), { readiness: [failing('tool.claude')] })
    assert.equal(result.code, 1)
    assert.deepEqual(result.events, ['check', 'setup.mjs small', 'check'])
    assert.match(result.err, /tool\.claude: put tool\.claude right/)
    assert.match(result.err, /new login window[\s\S]*run the same command again: node bin\/compare\.mjs small/)
  })

  it('A setup that fails stops the command', async () => {
    const result = await compare(harness(), { readiness: [failing('tool.claude')], exitOf: line => (line.startsWith('setup.mjs') ? 1 : 0) })
    assert.equal(result.code, 1)
    assert.deepEqual(result.events, ['check', 'setup.mjs small'])
    assert.match(result.err, /the setup failed: node bin\/setup\.mjs small exited 1/)
  })

  it('A probe without a verdict', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'interlock-chain'), { recursive: true })
    const result = await compare(root, { readiness: [failing('phase.probes'), READY] })
    assert.deepEqual(result.events, ['check', 'probe.mjs interlock-chain --phase small --max-budget-usd 10 --max-turns 200 --timeout-minutes 45', 'check', ...IN_ORDER])
    assert.equal(result.code, 0)
  })

  it('The built-in skills are recorded before the probes that need them', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'builtin-skills.json'))
    rmSync(join(root, 'probes', 'project-skill'), { recursive: true })
    const result = await compare(root, { readiness: [failing('tool.claude'), failing('phase.probes', 'phase.builtin-skills'), READY] })
    assert.deepEqual(result.events, ['check', 'setup.mjs small', 'check', 'probe.mjs builtin-skills --phase small --max-budget-usd 1 --max-turns 2', 'probe.mjs project-skill --phase small', 'check', ...IN_ORDER])
  })

  it('A probe that did not pass starts no run', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'interlock-chain'), { recursive: true })
    const result = await compare(root, { readiness: [failing('phase.probes')], verdictOf: () => false })
    assert.equal(result.code, 1)
    assert.equal(result.children.length, 1)
    assert.match(result.err, /The probe interlock-chain ran and its verdict does not pass/)
  })

  it('A probe that did not pass starts no further probe', async () => {
    const root = harness()
    for (const id of ['project-skill', 'openspec-chain', 'interlock-chain']) rmSync(join(root, 'probes', id), { recursive: true })
    const result = await compare(root, { readiness: [failing('phase.probes')], verdictOf: id => id !== 'project-skill' })
    assert.equal(result.code, 1)
    assert.deepEqual(result.children, ['probe.mjs project-skill --phase small'])
    assert.equal(result.checks, 1, 'the readiness check cannot pass, so it is not made again')
  })

  it('The caps of the probes are given as what bounds one step', async () => {
    const root = harness()
    rmSync(join(root, 'probes', 'interlock-chain'), { recursive: true })
    const result = await compare(root, { argv: ['small', '--dry-run'] })
    assert.match(result.out, /No ceiling covers a probe, and a chain has several steps/)
    assert.match(result.out, /interlock-chain: each step under \$10, 200 turns, 45 minutes/)
  })
})

describe('The control is read before the comparison is paid for', () => {
  it('Both workflows work without the specs', async () => {
    const result = await compare(harness())
    assert.equal(result.code, 0)
    assert.ok(result.children.includes('run.mjs small'))
    assert.match(result.out, /openspec: passes, 4 of 4[\s\S]*interlock: passes, 4 of 4/)
  })

  it('One run of an arm did not finish', async () => {
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (phase === 'small-control' && cell === 't-1/interlock/2' ? CAPPED : PASSED) })
    assert.equal(result.code, 0)
    assert.deepEqual(result.children, IN_ORDER)
    assert.match(result.out, /interlock: passes, 3 of 4[^\n]*\n\s*did not pass: t-1-interlock-2: capped \(cap: step 2 reached its budget\)/)
  })

  it('A workflow that cannot work without the specs', async () => {
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (phase === 'small-control' && cell.startsWith('t-2/openspec/') ? NOT_COMPLETED : PASSED) })
    assert.equal(result.code, 3)
    assert.deepEqual(result.children, OF_CONTROL)
    assert.match(result.err, /openspec: DOES NOT PASS, 2 of 4[^\n]*none on t-2/)
    assert.match(result.err, /t-2-openspec-1: ok \(workflow-complete fail\)[\s\S]*t-2-openspec-2: ok \(workflow-complete fail\)/)
    assert.match(result.err, /plan has to be changed before more is paid for/)
  })

  it('Two runs of an arm on two tasks did not finish', async () => {
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (phase === 'small-control' && /^t-[12]\/openspec\/1$/.test(cell) ? CAPPED : PASSED) })
    assert.equal(result.code, 3)
    assert.deepEqual(result.children, OF_CONTROL)
  })

  it('The control stopped at its ceiling', async () => {
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (cell === 't-2/interlock/2' ? null : PASSED) })
    assert.equal(result.code, 3)
    assert.deepEqual(result.children, OF_CONTROL)
    const missing = interleave(CONTROL).length - result.ran.length
    assert.ok(missing > 0)
    assert.ok(result.err.includes(`${missing} of the 8 planned runs of the control`), result.err)
    assert.match(result.err, /The control is not complete/)
    assert.doesNotMatch(result.err, /plan has to be changed/)
  })

  it('A control that stopped early and holds a workflow that cannot pass is a matter for the plan', async () => {
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (cell === 't-2/interlock/2' ? null : cell.startsWith('t-1/openspec/') ? NOT_COMPLETED : PASSED) })
    assert.equal(result.code, 3)
    assert.match(result.err, /plan has to be changed before more is paid for/)
  })
})

describe('gateOf reads the planned runs of the control and nothing else', () => {
  const rowOf = (phase, cell, outcome = PASSED) => ({ phase, ...cell, runId: `${cell.task}-${cell.arm}-${cell.rep}`, ...outcome })
  const all = (phase, outcomeOf = () => PASSED) => interleave(phase).map(cell => rowOf(phase.id, cell, outcomeOf(cellKey(cell))))

  it('rows of another phase change nothing', () => {
    const foreign = all({ ...CONTROL, id: 'another' }, () => CAPPED)
    assert.equal(gateOf({ control: CONTROL, rows: [...foreign, ...all(CONTROL)] }).ok, true)
    assert.equal(gateOf({ control: CONTROL, rows: [...all(PHASE), ...foreign] }).missing, 8)
  })

  it('a repetition that the control does not plan changes nothing', () => {
    const extra = rowOf(CONTROL.id, { task: 't-1', arm: 'openspec', rep: 3 }, CAPPED)
    const gate = gateOf({ control: CONTROL, rows: [...all(CONTROL), extra] })
    assert.deepEqual([gate.ok, gate.planned, gate.missing], [true, 8, 0])
  })

  it('with one repetition, one run that does not pass stops its arm', () => {
    const once = { ...CONTROL, repetitions: 1 }
    const gate = gateOf({ control: once, rows: all(once, cell => (cell === 't-2/interlock/1' ? CAPPED : PASSED)) })
    assert.equal(gate.ok, false)
    assert.deepEqual(gate.arms.map(arm => [arm.arm, arm.ok, arm.tasksWithout]), [['openspec', true, []], ['interlock', false, ['t-2']]])
  })

  it('an arm whose only failures are runs without a row could still pass', () => {
    const gate = gateOf({ control: CONTROL, rows: all(CONTROL).filter(row => row.task === 't-1') })
    assert.deepEqual(gate.arms.map(arm => [arm.ok, arm.couldPass]), [[false, true], [false, true]])
  })
})

describe('A control that can no longer pass', () => {
  const failed = { status: 'harness_failure', reason: 'spawn: exited 1 without a result event', criteria: {} }
  const rowsOf = (root, arm, task) => { for (const rep of [1, 2]) appendRow(ledgerOf(root), { phase: CONTROL.id, task, arm, rep, runId: `${task}-${arm}-${rep}`, ...failed }) }

  it('is not paid for to its end', async () => {
    const root = harness()
    const [arm] = CONTROL.arms
    rowsOf(root, arm, CONTROL.tasks[0])
    const result = await compare(root)
    assert.equal(result.code, 3)
    assert.deepEqual(result.events, [], 'neither a check nor a child')
    assert.match(result.err, new RegExp(`${arm}: DOES NOT PASS[\\s\\S]*The plan has to be changed before more is paid for`))
  })

  it('one lost run an arm does not stop it before the control is complete', async () => {
    const root = harness()
    const [arm] = CONTROL.arms
    appendRow(ledgerOf(root), { phase: CONTROL.id, task: CONTROL.tasks[0], arm, rep: 1, runId: `${CONTROL.tasks[0]}-${arm}-1`, ...failed })
    const result = await compare(root)
    assert.equal(result.code, 0)
    assert.match(result.out, /1 of the \d+ runs of small-control and small is not scored/)
  })
})

describe('The network is away when the command starts again', () => {
  const NET = id => criterion(id, { status: 'fail', detail: `${id} is not reached`, fix: `open ${id}` })

  it('neither the setup nor a run is started, and the code is that of a wait', async () => {
    const result = await compare(harness(), { readiness: [[...READY, NET('net.api'), NET('net.github')]] })
    assert.equal(result.code, 75)
    assert.deepEqual(result.children, [])
    assert.match(result.err, /no connection[\s\S]*net\.api, net\.github[\s\S]*run the same command again: node bin\/compare\.mjs small/)
  })

  it('beside a row that the setup can mend, the setup runs', async () => {
    const result = await compare(harness(), { readiness: [[...failing('tool.claude'), NET('net.api')], READY] })
    assert.equal(result.code, 0)
    assert.equal(result.children[0], 'setup.mjs small')
  })
})

describe('A step that fails stops the command, and the command can be run again', () => {
  it('The driver meets a usage limit', async () => {
    const result = await compare(harness(), { exitOf: line => (line === 'run.mjs small' ? 75 : 0) })
    assert.equal(result.code, 75)
    assert.deepEqual(result.children, IN_ORDER.slice(0, 4))
    assert.match(result.err, /the runs of the comparison small failed[\s\S]*When it has passed, run the same command again: node bin\/compare\.mjs small/)
  })

  it('The driver meets a server error or cannot connect', async () => {
    // The driver's exit code is the same, so what the command says has to be true of each of them.
    const result = await compare(harness(), { exitOf: line => (line === 'run.mjs small-control' ? 75 : 0) })
    assert.equal(result.code, 75)
    assert.deepEqual(result.children, IN_ORDER.slice(0, 1))
    assert.match(result.err, /This is a usage limit, a server error of the API, no connection to it, or an arm's setup that failed before it spent anything/)
  })

  it('The API refuses the token', async () => {
    const result = await compare(harness(), { exitOf: line => (line === 'run.mjs small' ? 1 : 0) })
    assert.equal(result.code, 1)
    assert.deepEqual(result.children, IN_ORDER.slice(0, 4))
    assert.match(result.err, /When what it says is put right, run the same command again: node bin\/compare\.mjs small/)
    assert.doesNotMatch(result.err, /When it has passed/)
  })

  it('Both phases are complete and some runs are not scored', async () => {
    const failed = { status: 'harness_failure', reason: 'subtype: success with is_error at step 1 (api_error_status 400)', criteria: {} }
    const result = await compare(harness(), {
      outcomeOf: (phase, cell) => (phase === 'small-control' && cell === 't-1/interlock/2' ? CAPPED : phase === 'small' && cell === 't-2/vibe/1' ? failed : phase === 'small' && cell === 't-1/openspec/1' ? NOT_COMPLETED : PASSED)
    })
    assert.equal(result.code, 0)
    assert.deepEqual(result.children, IN_ORDER)
    assert.ok(
      result.out.endsWith(
        [
          '2 of the 18 runs of small-control and small are not scored:',
          '  small-control t-1-interlock-2: capped (cap: step 2 reached its budget)',
          '  small t-2-vibe-1: harness_failure (subtype: success with is_error at step 1 (api_error_status 400))',
          ''
        ].join('\n')
      ),
      result.out
    )
  })

  it('Both phases are complete and every run is scored', async () => {
    const result = await compare(harness())
    assert.equal(result.code, 0)
    assert.ok(result.out.endsWith('\nAll of the 18 runs of small-control and small are scored.\n'), result.out)
  })

  it('75 from another step is a failed step', async () => {
    const result = await compare(harness(), { exitOf: line => (line === 'report.mjs small' ? 75 : 0) })
    assert.equal(result.code, 1)
  })

  it('The second start after an interruption', async () => {
    const root = harness()
    const half = interleave(PHASE).slice(0, 5).map(cellKey)
    const first = await compare(root, { outcomeOf: (phase, cell) => (phase === 'small' && !half.includes(cell) ? null : PASSED), exitOf: line => (line === 'run.mjs small' ? 1 : 0) })
    assert.equal(first.code, 1)
    const before = readFileSync(ledgerOf(root), 'utf8')

    const second = await compare(root)
    assert.equal(second.code, 0)
    assert.deepEqual(second.children, IN_ORDER)
    assert.match(second.out, /openspec: passes, 4 of 4[\s\S]*interlock: passes, 4 of 4/)
    assert.deepEqual(second.ran, interleave(PHASE).slice(5).map(cell => `small ${cellKey(cell)}`))
    assert.ok(readFileSync(ledgerOf(root), 'utf8').startsWith(before))
  })

  it('The comparison stopped at its ceiling', async () => {
    const made = interleave(PHASE).slice(0, 7).map(cellKey)
    const result = await compare(harness(), { outcomeOf: (phase, cell) => (phase === 'small' && !made.includes(cell) ? null : PASSED) })
    assert.equal(result.code, 1)
    assert.deepEqual(result.children, IN_ORDER)
    assert.match(result.err, new RegExp(`${interleave(PHASE).length - 7} of the ${interleave(PHASE).length} planned runs of small have no row`))
  })

  it('A run whose planted faults could not be measured', async () => {
    const result = await compare(harness(), { exitOf: line => (line === 'mutation.mjs small-control' ? 1 : 0) })
    assert.equal(result.code, 1)
    assert.deepEqual(result.children, IN_ORDER.slice(0, 2))
    assert.match(result.err, /the planted faults of the control small-control failed: node bin\/mutation\.mjs small-control exited 1/)
  })

  it('The command writes no ledger row and keeps no state of its own', async () => {
    const root = harness()
    const result = await compare(root, { outcomeOf: () => null })
    assert.equal(result.code, 3)
    assert.ok(!existsSync(join(root, 'results')))
  })

  it('An interrupt ends the command with the code of the child', async () => {
    const result = await compare(harness(), { exitOf: line => (line === 'run.mjs small' ? 130 : 0), signalOf: line => (line === 'run.mjs small' ? 'SIGINT' : null) })
    assert.equal(result.code, 130)
    assert.deepEqual(result.children, IN_ORDER.slice(0, 4))
  })
})

describe('startStep passes an interrupt on to the child', () => {
  /** `startStep` over a child that records its signals and ends with `code` when the test says so. */
  function started() {
    const signals = new EventEmitter()
    const child = Object.assign(new EventEmitter(), { got: [], kill: name => child.got.push(name) })
    const env = { A: '1' }
    const calls = []
    const done = startStep(['bin/run.mjs', 'small'], { env, signals, spawn: (...args) => { calls.push(args); return child } })
    return { signals, child, calls, env, done }
  }

  it('gives the child the terminal and the environment, and its exit code back', async () => {
    const { signals, child, calls, env, done } = started()
    assert.deepEqual(calls, [[process.execPath, ['bin/run.mjs', 'small'], { stdio: 'inherit', env }]])
    child.emit('exit', 75, null)
    assert.deepEqual(await done, { code: 75, signal: null })
    assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM') + signals.listenerCount('SIGHUP'), 0)
  })

  it('sends an interrupt, a termination and a lost terminal on, whatever the terminal did', async () => {
    for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
      const { signals, child, done } = started()
      signals.emit(name)
      assert.deepEqual(child.got, [name])
      child.emit('exit', code, null)
      assert.deepEqual(await done, { code, signal: name })
    }
  })

  it('never reports an interrupted child as done', async () => {
    for (const exit of [[0, null], [null, 'SIGTERM']]) {
      const { signals, child, done } = started()
      signals.emit('SIGTERM')
      child.emit('exit', ...exit)
      assert.deepEqual(await done, { code: 143, signal: 'SIGTERM' })
    }
  })
})
