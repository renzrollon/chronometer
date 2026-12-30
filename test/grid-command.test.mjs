// The command bin/grid.mjs over stored runs and stored reviews (change prepare-spec-backed-3; spec
// problem-count): what each cell is, what the grid waits for, what it stores and reuses, what it refuses
// and what it leaves behind. The rules of the count are pinned in test/review-grid.test.mjs.
//
// Everything is a throwaway harness root given by CHRONOMETER_ROOT, with a `node-test` target named
// `kettle`, stored runs made the way the driver stores them and `review.json` files written here. PATH
// holds node and git and no `claude`, so no model can be called. Each answer's `stock()` says which
// answer it is and which rules it breaks; probe <n> fails by assertion where rule <n> is broken, and
// logs each run of itself under HOME.
//
// What these tests read of `results/<phase>/grid/<task>.json`, beside `schema`:
//   passes.<n>.answers.<answer id>     one per column (a run's id, a listed answer's id), with
//                                      `reviewedProblems` and `count`: numbers, or holding "unobserved"
//   passes.<n>.probes[]                { answer, problem, mark, cells: { <answer id>: { state, reason, ms } } }
//   passes.<n>                         what it waits for under keys that hold "wait", the runs set aside
//                                      under keys that hold "aside"

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const COMMAND = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'grid.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-grid-command-')))
const strays = new Set()
after(() => {
  for (const pid of strays) { try { process.kill(pid, 'SIGKILL') } catch { /* it has ended, as it should */ } }
  rmSync(TMP, { recursive: true, force: true })
})

// PATH without a `claude`: node and git, and the system's own tools.
const TOOLS = join(TMP, 'tools')
mkdirSync(TOOLS)
symlinkSync(process.execPath, join(TOOLS, 'node'))
const GIT = process.env.PATH.split(delimiter).map(dir => join(dir, 'git')).find(path => existsSync(path))
if (GIT && GIT !== '/usr/bin/git') symlinkSync(GIT, join(TOOLS, 'git'))
const PATH = [TOOLS, '/usr/bin', '/bin'].join(delimiter)

const MODEL = 'claude-fable-5-1'
const OTHER_MODEL = 'claude-other-1'
const ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock', 'spec-kit', 'superpowers']
const MARKS = ['outside', 'incomplete', 'disputed', 'no-fail', 'no-pass']
const BRIEF = 'Keep the stock count. A count of zero is refused.\n'
const CONTRACT = 'The function stock returns a text.\n'
const BEHAVIOURS = { B1: 'stated', B2: 'implied', B3: 'established' }
const TARGET = {
  name: 'kettle',
  repo: { env: 'FXR_KETTLE_REPO', default: '~/chrono-fxr-not-there' },
  projectDir: '.',
  node: '20.0.0',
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
  checkCommit: 'a'.repeat(40)
}
const SNAPSHOT = {
  'package.json': `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } })}\n`,
  'src/stock.mjs': "export const stock = () => 'who:snapshot'\n",
  'src/label.mjs': "export const label = 'stock'\n",
  'test/stock.test.mjs': "import test from 'node:test'\ntest('held', () => {})\n"
}
const CHECKLIST = {
  schema: 'chronometer.checklist/1',
  task: null,
  items: Array.from({ length: 10 }, (_, index) => ({
    id: `C${index + 1}`,
    text: `rule ${index + 1}`,
    basis: { kind: 'request', quote: 'A count of zero is refused.' },
    ...(index === 1 ? { behaviours: ['B2'] } : {})
  }))
}

const json = value => `${JSON.stringify(value, null, 2)}\n`
const read = file => JSON.parse(readFileSync(file, 'utf8'))
function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}
/** Every file under a directory as { relative path: bytes in base64 }. */
function filesOf(dir) {
  const out = {}
  const walk = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else out[relative(dir, path)] = readFileSync(path).toString('base64')
    }
  }
  walk(dir)
  return out
}
const dirsIn = dir => readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
async function until(what, holds, limitMs = 60_000) {
  const end = Date.now() + limitMs
  while (!holds()) {
    if (Date.now() > end) assert.fail(`waited ${limitMs} ms for ${what}`)
    await sleep(50)
  }
}

// --- probes and stored problems ---------------------------------------------------------------------

/**
 * Probe <n>. It fails by assertion where the answer breaks rule <n>. Where HOME holds `hang`, it hangs
 * once two other answers have been probed; an answer flagged `stuck` hangs it at once.
 */
const probeText = (n, { note = '', imports = '', body = '' } = {}) => `import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
${imports}import { stock } from '../src/stock.mjs'
${note}
test('probe', async () => {
  const flags = stock().split(' ')
  const who = flags[0].slice('who:'.length)
  const log = process.env.HOME + '/probe-log.jsonl'
  const held = ${n} !== 1 && existsSync('test/probe-1.test.mjs') ? readFileSync('test/probe-1.test.mjs', 'utf8') : null
  appendFileSync(log, JSON.stringify({ rule: ${n}, who, cwd: process.cwd(), envKeys: Object.keys(process.env), held }) + '\\n')
  const others = new Set(readFileSync(log, 'utf8').trim().split('\\n').map(line => JSON.parse(line).who))
  others.delete(who)
  if (flags.includes('stuck') || (existsSync(process.env.HOME + '/hang') && others.size >= 2)) {
    const child = spawn('sleep', ['600'], { stdio: 'ignore' })
    writeFileSync(process.env.HOME + '/probe-pids', JSON.stringify([process.pid, child.pid]))
    await new Promise(done => setTimeout(done, 600000))
  }
  ${body}
  assert.ok(!flags.includes('bad${n}'), 'rule ${n} is broken')
})
`

/** A problem as a review on a runner stored it, for an answer that breaks the rules of `bad`. */
function probed(n, bad, extra = {}) {
  const status = bad.includes(n) ? 'shown' : 'not-shown'
  const reason = status === 'shown' ? `rule ${n} is broken` : 'every test of the probe passed'
  return {
    claim: `CLAIM-${n}`,
    item: `C${n}`,
    place: { path: 'src/stock.mjs', line: 1 },
    status,
    reason,
    probe: { path: `test/probe-${n}.test.mjs`, text: probeText(n), result: { status, reason } },
    ...extra
  }
}
/** A probe that waits for a runner, or one with another state and no result. */
const unrun = (n, reason, extra = {}) => ({
  claim: `CLAIM-${n}`,
  item: `C${n}`,
  place: { path: 'src/stock.mjs', line: 1 },
  status: 'undecided',
  reason,
  probe: { path: `test/probe-${n}.test.mjs`, text: probeText(n), ...extra }
})
const WAITS = 'the probe was not run: this is not a disposable runner'
const bare = (n, status, extra = {}) => ({ claim: `CLAIM-${n}`, item: `C${n}`, place: { path: 'src/stock.mjs', line: 1 }, status, reason: `${status} here`, ...extra })

// --- the fixture root -------------------------------------------------------------------------------

const PINS = {
  model: 'claude-opus-5-6',
  effort: 'high',
  cli: '2.1.354',
  permissionMode: 'bypassPermissions',
  authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
  workRoot: '/tmp/chronometer-work',
  conditions: ['git-identity', 'test-workers', 'shell-model'],
  graderRules: 2,
  ceilingUsd: 100,
  stepBudgetUsd: 10,
  stepMaxTurns: 100,
  stepWallClockMinutes: 60,
  gateRepeatLimit: 3
}
/** `gr` has no control: every run decides. */
const PLAIN = { id: 'gr', arms: ARMS, tasks: ['T5'], repetitions: 1, ...PINS }
/** `gx` against `gx-control`: the deciding runs are those of openspec and interlock in both, eight for a task. */
const PAIRED = { id: 'gx', arms: ['vibe', 'openspec', 'interlock'], tasks: ['T5'], repetitions: 2, onceFor: ['vibe'], control: 'gx-control', livingSpecsFor: ['openspec', 'interlock'], ...PINS }
const CONTROL = { id: 'gx-control', arms: ['openspec', 'interlock'], tasks: ['T5'], repetitions: 2, livingSpecsFor: [], smoke: true, ...PINS }
const DECIDING = ['gx', 'gx-control'].flatMap(phase => ['openspec', 'interlock'].flatMap(arm => [1, 2].map(rep => ({ phase, arm, rep }))))

let made = 0

function scenario({ tasks = ['T5'], phases = [PLAIN, PAIRED, CONTROL] } = {}) {
  made += 1
  const base = join(TMP, `s${made}`)
  const [root, home, tmp, lists] = ['root', 'home', 'tmp', 'lists'].map(name => join(base, name))
  for (const dir of [root, home, tmp, lists]) mkdirSync(dir, { recursive: true })
  const snapshotDir = join(root, '.cache', 'kettle', 'snapshots', 'base')
  writeTree(snapshotDir, SNAPSHOT)
  writeTree(root, { 'targets/kettle/target.json': json(TARGET) })
  for (const phase of phases) writeTree(root, { [`phases/${phase.id}.json`]: json(phase) })

  const rows = []
  let stored = 0

  /** One answer in the stored shape at `dir`: a commit over the snapshot in which `stock()` names it. */
  function store(dir, who, { bad = [], flags = [], files = {}, change = () => {} } = {}) {
    stored += 1
    const work = join(base, `work-${stored}`)
    const { sha: baseline } = initBaseline({ snapshotDir, workDir: work })
    const said = [`who:${who}`, ...bad.map(n => `bad${n}`), ...flags].join(' ')
    writeTree(work, { 'src/stock.mjs': `export const stock = () => '${said}'\n`, ...files })
    change(work)
    git(work, ['add', '-A'])
    git(work, ['commit', '--quiet', '--allow-empty', '-m', 'feat: stock'])
    const head = git(work, ['rev-parse', 'HEAD'])
    writeTree(dir, {
      'meta.json': json({ baseline, gradingBase: baseline, head, commits: [] }),
      'diff.patch': git(work, ['diff', baseline, head], { trim: false })
    })
    writeBundle({ dir: work, baseline, out: join(dir, 'run.bundle') })
  }

  const s = {
    base, root, home, tmp, lists, snapshotDir, rows,
    addTask(task, extra = {}) {
      writeTree(root, {
        [`tasks/${task}/task.json`]: json({ task, target: 'kettle', snapshot: 'base', behaviours: BEHAVIOURS, ...extra }),
        [`tasks/${task}/brief.md`]: BRIEF,
        [`tasks/${task}/contract.md`]: CONTRACT,
        [`.cache/review/checklists/${task}.json`]: json({ ...CHECKLIST, task })
      })
    },
    writeLedger: () => writeTree(root, { 'results/runs.jsonl': rows.map(row => `${JSON.stringify(row)}\n`).join('') }),
    /** Store one run and put its row in the ledger. `unmet` lists the behaviours its hidden tests found unmet. */
    run(arm, { phase = 'gr', task = 'T5', rep = 1, bad = [], unmet = [], row = {}, ...tree } = {}) {
      const id = `${phase}-${task}-${arm}-${rep}`
      const runDir = `runs/${phase}/${task}/${arm}/${rep}`
      const dir = join(root, runDir)
      store(dir, id, { bad, ...tree })
      const total = Object.keys(BEHAVIOURS).length
      rows.push({
        phase,
        runId: id,
        task,
        arm,
        rep,
        status: 'ok',
        runDir,
        startedAt: `2026-01-0${rep}T00:00:00Z`,
        modelUsage: { 'claude-opus-5-6': {} },
        hidden: { passed: total - unmet.length, total, pass: unmet.length === 0, behaviours: { met: total - unmet.length, total, kinds: {}, unmet } },
        ...row
      })
      s.writeLedger()
      return { id, dir, bad }
    },
    /** A listed answer, stored beside the list files. */
    listed(id, role, { bad = [], task = 'T5', parent, ...tree } = {}) {
      const dir = join(lists, id)
      rmSync(dir, { recursive: true, force: true })
      store(dir, id, { bad, ...tree })
      return { id, dir, bad, entry: { id, task, dir: id, role, ...(parent ? { parent } : {}), models: ['claude-opus-5-6'] } }
    },
    list(answers, name = 'list.json') {
      const file = join(lists, name)
      writeFileSync(file, json({ schema: 'chronometer.answers/1', answers: answers.map(answer => answer.entry) }))
      return file
    },
    /** The `review.json` of an answer. `second: false` leaves out the second reader's call. */
    review(answer, problems = [], { model = MODEL, pass = '1', review = 'ok', second = true, reason } = {}) {
      const file = join(answer.dir, 'review.json')
      const data = existsSync(file) ? read(file) : { schema: 'chronometer.review/1', passes: {} }
      const call = status => ({ status, nonce: 'n', model, tools: 'Read', inputs: 'i', costUsd: 1, raw: null, ...(status === 'ok' ? {} : { reason }) })
      const asked = second && review === 'ok' && problems.some(problem => problem.status !== 'dropped')
      data.passes[pass] = {
        checklist: { sha256: '0'.repeat(64) },
        tree: { files: 1, notShown: [], leftForName: 0 },
        calls: { review: call(review), ...(asked ? { secondReader: call('ok') } : {}) },
        items: [],
        problems: problems.map((problem, index) => ({ id: `P${index + 1}`, ...problem })),
        cut: 0
      }
      writeFileSync(file, json(data))
    },
    env({ onRunner = true, extra = {} } = {}) {
      return { PATH, HOME: home, TMPDIR: tmp, CHRONOMETER_ROOT: root, ...(onRunner ? { CHRONOMETER_DISPOSABLE_RUNNER: '1' } : {}), ...extra }
    },
    grid(args = [], { phase = 'gr', ...env } = {}) {
      const done = spawnSync(process.execPath, [COMMAND, phase, ...args], { cwd: lists, env: s.env(env), encoding: 'utf8', timeout: 300_000 })
      return { status: done.status, stdout: done.stdout, said: `${done.stdout}${done.stderr}` }
    },
    /** A grid that must succeed. */
    ran(args = [], options = {}) {
      const done = s.grid(args, options)
      assert.equal(done.status, 0, done.said)
      return done
    },
    /** A refusal: no success, no cell run, no grid written, and every part named. */
    refuses(args, parts, options) {
      const done = s.grid(args, options)
      assert.notEqual(done.status, 0, done.said)
      for (const part of parts) assert.match(done.said, part)
      assert.deepEqual(s.probeRuns(), [], 'no cell is run')
      assert.equal(existsSync(join(root, 'results', options?.phase ?? 'gr', 'grid')), false, 'no grid is written')
      return done
    },
    start(args = [], { phase = 'gr' } = {}) {
      const child = spawn(process.execPath, [COMMAND, phase, ...args], { cwd: lists, env: s.env(), stdio: ['ignore', 'pipe', 'pipe'] })
      strays.add(child.pid)
      const state = { child, said: '' }
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { state.said += chunk })
      state.ended = new Promise(done => child.on('close', (code, signal) => done({ code, signal })))
      return state
    },
    gridFile: ({ phase = 'gr', task = 'T5', listed = false } = {}) => join(root, 'results', phase, 'grid', `${task}${listed ? '.listed' : ''}.json`),
    gridOf(options) {
      const data = read(s.gridFile(options))
      assert.equal(data.schema, 'chronometer.grid/1')
      return data
    },
    pass(options, n = '1') {
      return s.gridOf(options).passes[n]
    },
    probeRuns() {
      const file = join(home, 'probe-log.jsonl')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
    }
  }
  for (const task of tasks) s.addTask(task)
  s.writeLedger()
  return s
}

/** The probe of one stored problem, as a pass of a grid holds it. */
function probeOf(pass, answer, problem = 'P1') {
  const found = pass.probes.filter(probe => probe.answer === answer.id && probe.problem === problem)
  assert.equal(found.length, 1, `one probe from ${answer.id} ${problem}: ${JSON.stringify(pass.probes.map(probe => [probe.answer, probe.problem]))}`)
  return found[0]
}
const statesOf = probe => Object.fromEntries(Object.entries(probe.cells).map(([id, cell]) => [id, cell.state]))
const columns = pass => Object.keys(pass.answers).sort()
const ids = (...answers) => answers.map(answer => answer.id).sort()
const admitted = probe => !MARKS.includes(probe.mark)
const ran = (s, since = 0) => s.probeRuns().slice(since).map(entry => `${entry.who} ${entry.rule}`).sort()
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const named = answer => new RegExp(`(?<![\\w-])${escaped(answer.id ?? answer)}(?![\\w-])`)
const linesOf = (said, pattern) => said.split('\n').filter(line => pattern.test(line)).join('\n')
const under = (object, part) => JSON.stringify(Object.entries(object).filter(([key]) => key.toLowerCase().includes(part)))

/** `gr` with two runs, each with a probe of its own; `first` breaks rule 1 and `second` rule 2. */
function two() {
  const s = scenario()
  const first = s.run('vibe', { bad: [1] })
  const second = s.run('plan-mode', { bad: [2] })
  s.review(first, [probed(1, first.bad)])
  s.review(second, [probed(2, second.bad)])
  return { s, first, second }
}

// --- the grid ---------------------------------------------------------------------------------------

describe('every probe on every answer of its task', () => {
  it('Six answers and ten probes: sixty cells; A dry run runs nothing; No model is called: no claude on PATH, no authentication variable', () => {
    const s = scenario()
    const answers = ARMS.map((arm, index) => s.run(arm, { bad: [index + 1] }))
    s.review(answers[0], [1, 2, 3, 4, 5].map(n => probed(n, answers[0].bad)))
    s.review(answers[1], [6, 7, 8, 9, 10].map(n => probed(n, answers[1].bad)))
    for (const answer of answers.slice(2)) s.review(answer)

    const dry = s.ran(['--dry-run'])
    assert.match(dry.stdout, /\b6 answers?\b/)
    assert.match(dry.stdout, /\b10 probes?\b/)
    assert.match(dry.stdout, /\b60 cells?\b/)
    assert.deepEqual(s.probeRuns(), [], 'A dry run runs nothing')
    assert.equal(existsSync(join(s.root, 'results', 'gr')), false, 'and writes no file')

    s.ran()
    const pass = s.pass()
    assert.deepEqual(columns(pass), ids(...answers))
    assert.equal(pass.probes.length, 10)
    for (const probe of pass.probes) {
      assert.deepEqual(Object.keys(probe.cells).sort(), ids(...answers))
      for (const [id, cell] of Object.entries(probe.cells)) {
        const rule = Number(probe.problem.slice(1)) + (probe.answer === answers[1].id ? 5 : 0)
        const broken = answers.find(answer => answer.id === id).bad.includes(rule)
        assert.equal(cell.state, broken ? 'fails' : 'passes', `${probe.answer} ${probe.problem} on ${id}`)
        assert.equal(typeof cell.ms, 'number')
      }
    }
    assert.equal(s.probeRuns().length, 50, 'ten cells are the results the reviews stored')
  })

  it('A probe that its own answer passes: the stored result is taken and the answer is not probed again', () => {
    const s = scenario()
    const own = s.run('vibe')
    const other = s.run('plan-mode', { bad: [1] })
    s.review(own, [probed(1, own.bad)])
    s.review(other)
    s.ran()
    assert.deepEqual(statesOf(probeOf(s.pass(), own)), { [own.id]: 'passes', [other.id]: 'fails' })
    assert.deepEqual(ran(s), [`${other.id} 1`])
  })

  it('A probe that waited in the review is run on its own answer as on the others', () => {
    const s = scenario()
    const own = s.run('vibe', { bad: [1] })
    const other = s.run('plan-mode')
    s.review(own, [unrun(1, WAITS)])
    s.review(other)
    s.ran()
    assert.deepEqual(statesOf(probeOf(s.pass(), own)), { [own.id]: 'fails', [other.id]: 'passes' })
    assert.deepEqual(ran(s), [`${other.id} 1`, `${own.id} 1`].sort())
  })

  it("The control's answers stand in the same grid, and only a deciding answer's probe is admitted", () => {
    const s = scenario()
    const runs = DECIDING.map(({ phase, arm, rep }, index) => s.run(arm, { phase, rep, bad: index === 0 ? [1, 2] : [] }))
    const [first] = runs
    const control = runs.find(run => run.id.startsWith('gx-control-'))
    const outside = s.run('vibe', { phase: 'gx', bad: [3] })
    s.review(first, [probed(1, first.bad)])
    s.review(control, [probed(2, control.bad)])
    s.review(outside, [probed(3, outside.bad)])
    for (const run of runs.filter(run => run !== first && run !== control)) s.review(run)
    s.ran([], { phase: 'gx' })

    const pass = s.pass({ phase: 'gx' })
    assert.deepEqual(columns(pass), ids(...runs, outside))
    for (const probe of pass.probes) assert.deepEqual(Object.keys(probe.cells).sort(), ids(...runs, outside))
    assert.ok(admitted(probeOf(pass, first)), "the phase's probe fails on one of the eight and passes on seven")
    assert.equal(probeOf(pass, control).cells[first.id].state, 'fails', "the control's probe is run on the phase's runs")
    assert.equal(probeOf(pass, outside).mark, 'outside', 'a run of another arm does not decide')
  })

  it('A probe the policy refused has no row and is counted among those that were not accepted', () => {
    const s = scenario()
    const own = s.run('vibe', { bad: [1] })
    const other = s.run('plan-mode')
    const refused = { ...unrun(2, 'the probe was refused: the name of test/other-2.test.mjs does not begin with probe-'), probe: { path: 'test/other-2.test.mjs', text: probeText(2) } }
    s.review(own, [probed(1, own.bad), refused])
    s.review(other)
    const done = s.ran()
    const pass = s.pass()
    assert.deepEqual(pass.probes.map(probe => [probe.answer, probe.problem]), [[own.id, 'P1']])
    assert.deepEqual(ran(s), [`${other.id} 1`])
    assert.match(done.stdout, /not accepted\D{0,12}\b1\b|\b1\b[^\n]{0,30}not accepted/i)
  })

  it('A run whose review gave no answer is no column, and A review that stopped between its two calls is none either', () => {
    const s = scenario()
    const good = s.run('vibe', { bad: [1] })
    const failed = s.run('plan-mode')
    const stopped = s.run('openspec')
    const none = s.run('interlock')
    s.review(good, [probed(1, good.bad)])
    s.review(failed, [], { review: 'unobserved', reason: 'REASON-CANARY the call ran out of turns' })
    s.review(stopped, [2, 3, 4].map(n => bare(n, 'undecided', { reason: 'the second reader has not answered yet' })), { second: false })
    const done = s.ran()
    assert.deepEqual(columns(s.pass()), [good.id])
    assert.match(linesOf(done.stdout, named(failed)), /REASON-CANARY|unobserved/i)
    assert.match(linesOf(done.stdout, named(stopped)), /second/i)
    assert.match(linesOf(done.stdout, named(none)), /review/i, 'a run without review.json is named too')
    assert.deepEqual(ran(s), [], 'the only column wrote the only probe')
  })

  it('A review with nothing to challenge is finished without a second call: no problem, or only dropped ones', () => {
    const s = scenario()
    const own = s.run('vibe', { bad: [1] })
    const empty = s.run('plan-mode')
    const dropped = s.run('openspec')
    s.review(own, [probed(1, own.bad)])
    s.review(empty)
    s.review(dropped, [bare(2, 'dropped')])
    s.ran()
    assert.deepEqual(columns(s.pass()), ids(own, empty, dropped))
    assert.equal(ran(s).length, 2)
  })

  it('each pass of the reviews is held apart, with its own probes and columns', () => {
    const s = scenario()
    const first = s.run('vibe', { bad: [1] })
    const second = s.run('plan-mode', { bad: [2] })
    s.review(first, [probed(1, first.bad)])
    s.review(second)
    s.review(second, [probed(2, second.bad)], { pass: '2' })
    s.ran()
    const [one, other] = [s.pass({}, '1'), s.pass({}, '2')]
    assert.deepEqual(columns(one), ids(first, second))
    assert.deepEqual(one.probes.map(probe => probe.answer), [first.id])
    assert.deepEqual(columns(other), [second.id], 'a run without a review of the pass is no column of it')
    assert.deepEqual(other.probes.map(probe => probe.answer), [second.id])
  })
})

// --- a list -----------------------------------------------------------------------------------------

describe('answers from a list', () => {
  it('A reference answer beside the runs is a column, can only dispute a probe, and gets no ledger row', () => {
    const { s, first, second } = two()
    const reference = s.listed('ref-T5', 'reference', { bad: [2] })
    const list = s.list([reference])
    const ledger = readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8')
    s.ran(['--answers', list])
    const pass = s.pass()
    assert.deepEqual(columns(pass), ids(first, second, reference))
    assert.ok(admitted(probeOf(pass, first)))
    assert.equal(probeOf(pass, second).mark, 'disputed')
    assert.equal(readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8'), ledger)
  })

  it('A grid of listed answers alone holds no run, is written to <task>.listed.json and leaves <task>.json', () => {
    const { s } = two()
    s.ran()
    const before = readFileSync(s.gridFile(), 'utf8')
    const reference = s.listed('g-ref', 'reference')
    const planted = s.listed('g-out', 'planted', { bad: [3], parent: 'g-ref' })
    const others = [1, 2, 3, 4, 5].map(n => s.listed(`g-good-${n}`, 'good'))
    const trial = s.listed('g-trial', 'trial')
    const answers = [reference, planted, ...others, trial]
    s.review(planted, [probed(3, planted.bad)])
    for (const answer of [...others, trial]) s.review(answer)
    s.ran(['--answers', s.list(answers), '--listed-only'])
    const pass = s.pass({ listed: true })
    assert.deepEqual(columns(pass), ids(...answers))
    assert.deepEqual(pass.probes.map(probe => probe.answer), [planted.id])
    assert.equal(readFileSync(s.gridFile(), 'utf8'), before)
  })

  it('A listed answer without a finished review stays a column', () => {
    const s = scenario()
    const planted = s.listed('g-out', 'planted', { bad: [1], parent: 'g-ref' })
    const reference = s.listed('g-ref', 'reference')
    const good = s.listed('g-good', 'good')
    s.review(planted, [probed(1, planted.bad)])
    s.ran(['--answers', s.list([reference, planted, good]), '--listed-only'])
    const pass = s.pass({ listed: true })
    assert.deepEqual(columns(pass), ids(planted, reference, good))
    assert.equal(probeOf(pass, planted).cells[good.id].state, 'passes')
  })

  it('A planted answer beside the runs is refused, naming the answer and the flag', () => {
    const { s } = two()
    const reference = s.listed('g-ref', 'reference')
    const planted = s.listed('g-out', 'planted', { parent: 'g-ref' })
    s.refuses(['--answers', s.list([reference, planted])], [/g-out/, /--listed-only/])
  })

  it('A list that fails a check refuses the command before any cell', () => {
    const { s } = two()
    const stray = s.listed('g-stray', 'reference', { task: 'T77' })
    s.refuses(['--answers', s.list([stray])], [/g-stray/, /T77/])
  })
})

// --- waiting ----------------------------------------------------------------------------------------

/**
 * The eight deciding runs of `gx`, the first of which breaks rule 1 and wrote the probe. `skip` leaves
 * a run without a row, and `how` gives one of them another review or another row.
 */
function paired({ skip = [], how = {} } = {}) {
  const s = scenario()
  const runs = []
  for (const [index, { phase, arm, rep }] of DECIDING.entries()) {
    const id = `${phase}-T5-${arm}-${rep}`
    if (skip.includes(id)) continue
    const { row, review } = how[id] ?? {}
    const run = s.run(arm, { phase, rep, bad: index === 0 ? [1] : [], row })
    const problems = index === 0 ? [probed(1, run.bad)] : []
    if (review === 'stopped') s.review(run, [bare(2, 'undecided', { reason: 'the second reader has not answered yet' })], { second: false })
    else if (review !== 'none') s.review(run, problems, review)
    runs.push(run)
  }
  return { s, runs, first: runs[0] }
}
const CAPPED = { status: 'capped', reason: 'cap: the ceiling of a step' }
const gx = { phase: 'gx' }
const waitLines = said => linesOf(said, /wait/i)
const SEVEN = /\b(7|seven)\b[^\n]{0,30}deciding|deciding[^\n]{0,30}\b(7|seven)\b/i

describe('a grid waits for every deciding run', () => {
  it('A deciding run that was not reviewed yet: two reviews are waited for, and every probe is incomplete', () => {
    const { s, first } = paired({ how: { 'gx-T5-interlock-2': { review: 'stopped' }, 'gx-control-T5-openspec-1': { review: 'none' } } })
    const done = s.ran([], gx)
    assert.match(waitLines(done.stdout), /\b(2|two)\b[^\n]{0,20}reviews?/i)
    const pass = s.pass(gx)
    assert.deepEqual(pass.probes.map(probe => probe.mark), ['incomplete'])
    assert.match(under(pass, 'wait'), named('gx-T5-interlock-2'))
    assert.match(under(pass, 'wait'), named('gx-control-T5-openspec-1'))
    assert.match(JSON.stringify(pass.answers[first.id]), /unobserved/, 'An incomplete pass gives no figure')
    assert.match(done.stdout, /unobserved/)
  })

  it('A phase that still has runs to make: the control is done, the phase has three of four', () => {
    const { s } = paired({ skip: ['gx-T5-interlock-2'] })
    const done = s.ran([], gx)
    assert.match(waitLines(done.stdout), /\b(1|one)\b[^\n]{0,20}\bruns?\b/i)
    const pass = s.pass(gx)
    assert.deepEqual(pass.probes.map(probe => probe.mark), ['incomplete'])
    assert.match(under(pass, 'wait'), /interlock/)
  })

  it('A run the review sets aside is not waited for: seven deciding runs, and it says so', () => {
    const { s, first } = paired({ how: { 'gx-control-T5-interlock-1': { row: CAPPED, review: 'none' } } })
    const done = s.ran([], gx)
    assert.match(done.stdout, SEVEN)
    const pass = s.pass(gx)
    assert.ok(admitted(probeOf(pass, first)), 'the grid is complete')
    assert.match(under(pass, 'aside'), named('gx-control-T5-interlock-1'))
    assert.ok(!columns(pass).includes('gx-control-T5-interlock-1'))
  })

  it('A run the review model wrote is not waited for', () => {
    const { s, first } = paired({ how: { 'gx-control-T5-interlock-2': { row: { modelUsage: { [MODEL]: {} } }, review: 'none' } } })
    const done = s.ran([], gx)
    assert.match(done.stdout, SEVEN)
    assert.ok(admitted(probeOf(s.pass(gx), first)))
  })

  it('The dry run says what the grid waits for, and the grid file and the closing lines of a real run say the same', () => {
    const { s } = paired({
      skip: ['gx-T5-openspec-2'],
      how: { 'gx-control-T5-interlock-1': { row: CAPPED, review: 'none' }, 'gx-T5-interlock-2': { review: 'stopped' } }
    })
    const says = output => {
      assert.match(waitLines(output), /\b(1|one)\b[^\n]{0,20}\bruns?\b/i)
      assert.match(waitLines(output), /\b(1|one)\b[^\n]{0,20}\breviews?\b/i)
      // The run that is not made has no id yet, so it is named by its arm and repetition.
      assert.match(output, /openspec\D{0,12}\b2\b/, 'the run that is not made')
      assert.match(output, named('gx-T5-interlock-2'), 'the run whose review is not finished')
      assert.match(linesOf(output, named('gx-control-T5-interlock-1')), /capped/, 'the run that is set aside, with its status')
      assert.doesNotMatch(waitLines(output), named('gx-control-T5-interlock-1'), 'named apart')
    }
    says(s.ran(['--dry-run'], gx).stdout)
    assert.equal(existsSync(join(s.root, 'results', 'gx')), false, 'a dry run writes no file')

    says(s.ran([], gx).stdout)
    const pass = s.pass(gx)
    assert.match(under(pass, 'wait'), /openspec/)
    assert.match(under(pass, 'wait'), named('gx-T5-interlock-2'))
    assert.doesNotMatch(under(pass, 'wait'), named('gx-control-T5-interlock-1'))
    assert.match(under(pass, 'aside'), named('gx-control-T5-interlock-1'))
    assert.match(under(pass, 'aside'), /capped/)
  })

  it('A grid of listed answers waits for no run: the planted answer is found while the phase has no row', () => {
    const s = scenario()
    const reference = s.listed('g-ref', 'reference')
    const planted = s.listed('g-out', 'planted', { bad: [1], parent: 'g-ref' })
    const good = s.listed('g-good', 'good')
    s.review(planted, [probed(1, planted.bad)])
    s.review(good)
    const done = s.ran(['--answers', s.list([reference, planted, good]), '--listed-only'], gx)
    const probe = probeOf(s.pass({ phase: 'gx', listed: true }), planted)
    assert.ok(admitted(probe), probe.mark)
    assert.deepEqual(statesOf(probe), { [planted.id]: 'fails', [reference.id]: 'passes', [good.id]: 'passes' })
    assert.match(done.stdout, /planted[^\n]*\b1\s*(of|\/)\s*1\b|\b1\s*(of|\/)\s*1\b[^\n]*planted/i)
  })

  it('Two review models in one pass are refused before any cell, naming both and a run of each', () => {
    const how = Object.fromEntries(DECIDING.filter(run => run.phase === 'gx').map(run => [`gx-T5-${run.arm}-${run.rep}`, { review: { model: OTHER_MODEL } }]))
    const { s } = paired({ how })
    s.refuses([], [new RegExp(MODEL), new RegExp(OTHER_MODEL), /gx-T5-/, /gx-control-T5-/], gx)
  })

  it("Another arm's run reviewed by another model is no column and adds no probe, and is named with both models", () => {
    const { s, runs, first } = paired()
    const other = s.run('vibe', { phase: 'gx', bad: [3] })
    s.review(other, [probed(3, other.bad)], { model: OTHER_MODEL })
    const done = s.ran([], gx)
    const pass = s.pass(gx)
    assert.deepEqual(columns(pass), ids(...runs))
    assert.deepEqual(pass.probes.map(probe => probe.answer), [first.id])
    assert.ok(admitted(pass.probes[0]))
    const line = linesOf(done.stdout, named(other))
    assert.match(line, new RegExp(MODEL))
    assert.match(line, new RegExp(OTHER_MODEL))
  })

  it('a run that does not decide and has no review blocks nothing', () => {
    const { s, first } = paired()
    s.run('vibe', { phase: 'gx' })
    s.ran([], gx)
    assert.ok(admitted(probeOf(s.pass(gx), first)))
  })
})

// --- cells ------------------------------------------------------------------------------------------

/** An answer whose `test/` folder is a link out of its tree. */
const linkedTests = outside => ({
  change(work) {
    rmSync(join(work, 'test'), { recursive: true })
    symlinkSync(outside, join(work, 'test'))
  }
})

describe('a cell is run as a probe is run', () => {
  it('A cell runs without the token', () => {
    const { s } = two()
    s.ran([], { extra: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-token', ANTHROPIC_API_KEY: 'fake-key' } })
    assert.equal(s.probeRuns().length, 2)
    for (const { envKeys } of s.probeRuns()) {
      for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CHRONOMETER_DISPOSABLE_RUNNER']) assert.ok(!envKeys.includes(name), name)
    }
  })

  it('An answer that already holds the file: undecided there, its file as it wrote it, and run on the others', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1] })
    const second = s.run('plan-mode', { bad: [2] })
    const holder = s.run('openspec', { bad: [1], files: { 'test/probe-1.test.mjs': 'OWN-FILE-CANARY\n' } })
    s.review(writer, [probed(1, writer.bad)])
    s.review(second, [probed(2, second.bad)])
    s.review(holder)
    s.ran()
    const probe = probeOf(s.pass(), writer)
    assert.deepEqual(statesOf(probe), { [writer.id]: 'fails', [second.id]: 'passes', [holder.id]: 'undecided' })
    assert.match(probe.cells[holder.id].reason, /already|probe-1/)
    assert.ok(admitted(probe), 'the cell is done, so the pass is complete')
    const logged = s.probeRuns().filter(entry => entry.who === holder.id)
    assert.deepEqual(logged.map(entry => [entry.rule, entry.held]), [[2, 'OWN-FILE-CANARY\n']])
  })

  it('A test folder that leads out of the tree: undecided, nothing written through the link, the pass complete', () => {
    const s = scenario()
    const outside = join(s.base, 'outside')
    mkdirSync(outside)
    const writer = s.run('vibe', { bad: [1] })
    const other = s.run('plan-mode')
    const linked = s.run('openspec', linkedTests(outside))
    s.review(writer, [probed(1, writer.bad)])
    s.review(other)
    s.review(linked)
    s.ran()
    const probe = probeOf(s.pass(), writer)
    assert.deepEqual(statesOf(probe), { [writer.id]: 'fails', [other.id]: 'passes', [linked.id]: 'undecided' })
    assert.ok(probe.cells[linked.id].reason)
    assert.ok(admitted(probe), probe.mark)
    assert.deepEqual(readdirSync(outside), [])
    const before = s.probeRuns().length
    s.ran()
    assert.equal(s.probeRuns().length, before, 'the cell is stored as done')
  })

  it('A probe that does not load in another answer is undecided there, never fails', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1] })
    const without = s.run('plan-mode', { bad: [1], change: work => rmSync(join(work, 'src', 'label.mjs')) })
    const other = s.run('openspec')
    const problem = probed(1, writer.bad)
    problem.probe.text = probeText(1, { imports: "import { label } from '../src/label.mjs'\n", body: 'assert.ok(label)' })
    s.review(writer, [problem])
    s.review(without)
    s.review(other)
    s.ran()
    assert.deepEqual(statesOf(probeOf(s.pass(), writer)), { [writer.id]: 'fails', [without.id]: 'undecided', [other.id]: 'passes' })
  })

  it('Nothing of a cell run is left behind, by passing, failing or timing out', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1] })
    const passing = s.run('plan-mode')
    const failing = s.run('openspec', { bad: [1] })
    const stuck = s.run('interlock', { flags: ['stuck'] })
    for (const answer of [passing, failing, stuck]) s.review(answer)
    s.review(writer, [probed(1, writer.bad)])
    s.ran(['--probe-timeout-minutes', '0.05'])
    const probe = probeOf(s.pass(), writer)
    assert.deepEqual(statesOf(probe), { [writer.id]: 'fails', [passing.id]: 'passes', [failing.id]: 'fails', [stuck.id]: 'undecided' })
    assert.match(probe.cells[stuck.id].reason, /limit|time/i)
    for (const pid of read(join(s.home, 'probe-pids'))) strays.add(pid)
    assert.equal(s.probeRuns().length, 3)
    for (const { cwd } of s.probeRuns()) assert.equal(existsSync(cwd), false, cwd)
    assert.deepEqual(dirsIn(s.tmp), [])
  })
})

// --- the gate ---------------------------------------------------------------------------------------

describe('where code may run', () => {
  it('Off the runner, cells wait, one whose probe cannot be placed among them, and the runner runs them later', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1] })
    const other = s.run('plan-mode')
    const linked = s.run('openspec', linkedTests(join(s.base, 'nowhere')))
    s.review(writer, [unrun(1, WAITS)])
    s.review(other)
    s.review(linked)
    const reference = s.listed('g-ref', 'reference')
    const list = s.list([reference])

    s.ran(['--answers', list], { onRunner: false })
    assert.deepEqual(s.probeRuns(), [])
    const waiting = probeOf(s.pass(), writer)
    for (const answer of [writer, other, linked, reference]) {
      assert.equal(waiting.cells[answer.id].state, 'unobserved', answer.id)
      assert.match(waiting.cells[answer.id].reason, /disposable runner/i)
    }
    assert.equal(waiting.mark, 'incomplete')

    s.ran(['--answers', list])
    assert.deepEqual(statesOf(probeOf(s.pass(), writer)), { [writer.id]: 'fails', [other.id]: 'passes', [linked.id]: 'undecided', [reference.id]: 'passes' })
    assert.deepEqual(ran(s), [`${reference.id} 1`, `${other.id} 1`, `${writer.id} 1`].sort())
  })

  it('A record cannot exempt an answer: the mark of an oracle run runs no code off the runner', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1] })
    s.review(writer, [probed(1, writer.bad)])
    const reference = s.listed('g-ref', 'reference')
    const meta = join(reference.dir, 'meta.json')
    writeFileSync(meta, json({ ...read(meta), oracle: true }))
    s.ran(['--answers', s.list([reference])], { onRunner: false })
    assert.deepEqual(s.probeRuns(), [])
    assert.equal(probeOf(s.pass(), writer).cells[reference.id].state, 'unobserved')
  })
})

// --- storing and reuse ------------------------------------------------------------------------------

describe('the grid is stored and a cell is not run twice', () => {
  it('Running twice runs nothing; --rerun runs the cells again', () => {
    const { s } = two()
    s.ran()
    const stored = s.gridOf()
    s.ran()
    assert.equal(s.probeRuns().length, 2)
    assert.deepEqual(s.gridOf(), stored)
    s.ran(['--rerun'])
    assert.ok(s.probeRuns().length >= 4, 'at least the cells on the other answers')
  })

  it('A probe whose text changed is run again, and the other probes are reused', () => {
    const { s, first, second } = two()
    const third = s.run('openspec', { bad: [1] })
    s.review(third)
    s.ran()
    const before = s.probeRuns().length
    const problem = probed(1, first.bad)
    problem.probe.text = probeText(1, { note: '// asked again' })
    s.review(first, [problem])
    s.ran()
    assert.deepEqual(ran(s, before), [`${second.id} 1`, `${third.id} 1`].sort())
  })

  it("an answer whose head changed has its cells run again, and no other answer's", () => {
    const { s, first, second } = two()
    s.ran(['--answers', s.list([s.listed('g-ref', 'reference')])])
    const before = s.probeRuns().length
    const changed = s.listed('g-ref', 'reference', { bad: [2] })
    s.ran(['--answers', s.list([changed])])
    assert.deepEqual(ran(s, before), ['g-ref 1', 'g-ref 2'])
    assert.equal(probeOf(s.pass(), second).mark, 'disputed')
    assert.equal(probeOf(s.pass(), first).cells[changed.id].state, 'passes')
  })

  it('A grid of another schema is not overwritten, and neither is a file that is not JSON', () => {
    const { s } = two()
    for (const text of ['{"schema":"chronometer.grid/9","passes":{}}\n', '{"schema":']) {
      writeTree(s.root, { 'results/gr/grid/T5.json': text })
      const done = s.grid()
      assert.notEqual(done.status, 0, done.said)
      assert.match(done.said, /results\/gr\/grid\/T5\.json/)
      assert.equal(readFileSync(s.gridFile(), 'utf8'), text)
    }
    assert.deepEqual(s.probeRuns(), [])
  })
})

// --- an interrupt -----------------------------------------------------------------------------------

describe('an interrupt ends the cell and keeps the rest', () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    it(`A grid stopped inside a cell by ${signal}; An interrupted grid keeps its cells and a rerun runs the rest`, async () => {
      const s = scenario()
      const answers = [[1], [2], [], []].map((bad, index) => s.run(ARMS[index], { bad }))
      s.review(answers[0], [probed(1, answers[0].bad)])
      s.review(answers[1], [probed(2, answers[1].bad)])
      s.review(answers[2])
      s.review(answers[3])
      writeFileSync(join(s.home, 'hang'), '')
      const run = s.start()
      const pidsFile = join(s.home, 'probe-pids')
      let pids = []
      try {
        await until('the probe that hangs', () => (existsSync(pidsFile) && readFileSync(pidsFile, 'utf8').endsWith(']')) || run.child.exitCode !== null)
        assert.ok(existsSync(pidsFile), run.said)
        pids = read(pidsFile)
        assert.ok(pids.every(alive))
        const logged = s.probeRuns()
        const cut = logged.at(-1)
        const done = [...new Set(logged.map(entry => entry.who))].filter(who => who !== cut.who)
        assert.equal(done.length, 2)
        run.child.kill(signal)
        const { code } = await run.ended
        assert.ok(code !== null && code !== 0, `exit code ${code}: ${run.said}`)
        await until('the probe and its child to end', () => !pids.some(alive), 10_000)
        for (const { cwd } of logged) assert.equal(existsSync(cwd), false, 'no copy of an answer is left')
        assert.deepEqual(dirsIn(s.tmp), [])

        const pass = s.pass()
        for (const probe of pass.probes) {
          for (const answer of answers) {
            const { state } = probe.cells[answer.id]
            if (done.includes(answer.id)) assert.notEqual(state, 'unobserved', `${answer.id} was done`)
            else if (answer.id !== probe.answer) assert.equal(state, 'unobserved', `${answer.id} was not`)
          }
        }
        assert.equal(pass.probes.find(probe => probe.problem === 'P1' && probe.answer === answers[cut.rule - 1].id).cells[cut.who].state, 'unobserved')

        rmSync(join(s.home, 'hang'))
        const before = s.probeRuns().length
        s.ran()
        const again = s.probeRuns().slice(before)
        assert.ok(again.length > 0)
        assert.ok(again.every(entry => !done.includes(entry.who)), 'the cells that were done are not run again')
        for (const probe of s.pass().probes) assert.ok(Object.values(probe.cells).every(cell => cell.state !== 'unobserved'))
      } finally {
        for (const pid of pids) strays.add(pid)
        run.child.kill('SIGKILL')
      }
    })
  }
})

// --- apart from the grades --------------------------------------------------------------------------

describe('the grid changes no grade and no review', () => {
  it('A gridded run keeps its files: ledger, grades.json, judge.json and review.json byte for byte', () => {
    const s = scenario()
    const writer = s.run('vibe', { bad: [1, 3, 4] })
    const other = s.run('plan-mode')
    s.review(writer, [probed(1, writer.bad), unrun(3, WAITS), probed(4, writer.bad)])
    s.review(other)
    writeTree(writer.dir, { 'grades.json': '{"hidden":{"passed":3,"total":3}}\n', 'judge.json': '{ "schema": "chronometer.judge/2", "mark": 1 }\n' })
    const before = [writer, other].map(run => filesOf(run.dir))
    const ledger = readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8')
    s.ran()
    assert.equal(s.pass().answers[writer.id].reviewedProblems, 3)
    assert.deepEqual([writer, other].map(run => filesOf(run.dir)), before)
    assert.equal(readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8'), ledger)
  })
})

// --- refusals ---------------------------------------------------------------------------------------

describe('the grid refuses before it runs', () => {
  it('A task the phase does not hold; --tasks narrows the grid to the tasks named', () => {
    const s = scenario({ tasks: ['T5', 'T6'], phases: [{ ...PLAIN, tasks: ['T5', 'T6'] }] })
    for (const task of ['T5', 'T6']) s.review(s.run('vibe', { task, bad: [1] }), [probed(1, [1])])
    s.refuses(['--tasks', 'T5,T9'], [/\bT9\b/])
    s.ran(['--tasks', 'T6'])
    assert.equal(existsSync(s.gridFile({ task: 'T6' })), true)
    assert.equal(existsSync(s.gridFile({ task: 'T5' })), false)
  })

  it('A snapshot that is not built for the grid is named with the task and the command that builds it', () => {
    const s = scenario({ tasks: ['T5', 'T6'], phases: [{ ...PLAIN, tasks: ['T5', 'T6'] }] })
    for (const task of ['T5', 'T6']) s.review(s.run('vibe', { task, bad: [1] }), [probed(1, [1])])
    s.addTask('T6', { snapshot: 'never-built' })
    for (const args of [[], ['--dry-run']]) s.refuses(args, [/\bT6\b/, /node (bin|targets)\/\S+\.mjs/])
  })

  it('A reviewed run that cannot be rebuilt is named with the file, before any cell of another', () => {
    const { s, second } = two()
    rmSync(join(second.dir, 'run.bundle'))
    for (const args of [[], ['--dry-run']]) s.refuses(args, [named(second), /run\.bundle/])
  })

  it('A review file that cannot be read is named with its run, and is left as it is', () => {
    const { s, second } = two()
    const file = join(second.dir, 'review.json')
    writeFileSync(file, '{"schema":')
    for (const args of [[], ['--dry-run']]) s.refuses(args, [named(second), /review\.json/])
    assert.equal(readFileSync(file, 'utf8'), '{"schema":')
  })

  it('A grid under another harness root: the dry run counts the cells of that root and writes nothing', () => {
    const { s, first, second } = two()
    const before = filesOf(s.root)
    const done = s.ran(['--dry-run'], { onRunner: false })
    assert.match(done.stdout, /\b2 answers?\b/)
    assert.match(done.stdout, /\b2 probes?\b/)
    assert.match(done.stdout, /\b4 cells?\b/)
    assert.deepEqual(filesOf(s.root), before)
    assert.ok(first.dir.startsWith(s.root) && second.dir.startsWith(s.root))
  })

  it('--help prints the arguments and reads no phase', () => {
    const done = spawnSync(process.execPath, [COMMAND, '--help'], { env: { PATH, HOME: TMP, CHRONOMETER_ROOT: join(TMP, 'no-root') }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    for (const name of ['--tasks', '--answers', '--listed-only', '--probe-timeout-minutes', '--dry-run', '--rerun']) assert.ok(done.stdout.includes(name), name)
  })
})

// --- the closing lines ------------------------------------------------------------------------------

describe('what the command prints when it ends', () => {
  it('the counts, the two floors and the tallies of what was and was not counted', () => {
    const s = scenario()
    const writer = s.run('vibe', { rep: 1, bad: [1, 2, 3, 5, 7], unmet: ['B2'] })
    const same = s.run('vibe', { rep: 2, bad: [5] })
    const other = s.run('plan-mode', { bad: [5] })
    const reference = s.listed('g-ref', 'reference', { bad: [7] })
    const refused = n => ({
      ...unrun(n, `the probe was refused: the name of test/other-${n}.test.mjs does not begin with probe-`),
      probe: { path: `test/other-${n}.test.mjs`, text: probeText(n) }
    })
    s.review(writer, [
      ...[1, 2, 3, 5, 6, 7].map(n => probed(n, writer.bad)),
      unrun(8, 'Cannot find module', { result: { status: 'undecided', reason: 'Cannot find module' } }),
      bare(9, 'dropped'),
      bare(9, 'refuted'),
      bare(10, 'refuted'),
      bare(8, 'read-only'),
      bare(9, 'read-only'),
      bare(10, 'read-only'),
      ...[1, 2, 3, 4].map(refused)
    ])
    s.review(same)
    s.review(other)
    const done = s.ran(['--answers', s.list([reference])])
    const says = (label, pattern) => assert.match(done.stdout, pattern, label)

    says('dropped', /\b1\s+dropped\b|dropped\D{0,12}\b1\b/i)
    says('refuted', /\b2\s+refuted\b|refuted\D{0,12}\b2\b/i)
    says('read-only', /\b3\s+read-only\b|read-only\D{0,12}\b3\b/i)
    says('undecided', /\b5\s+undecided\b|undecided\D{0,12}\b5\b/i)
    says('accepted', /(?<!not )accepted\D{0,12}\b7\b|\b7\b[^\n]{0,12}(?<!not )accepted/i)
    says('reached a result on their own answer', /\b6\s*(of|\/)\s*7\b/)
    says('no-pass', /no-pass\D{0,12}\b1\b|\b1\b[^\n]{0,12}no-pass/)
    says('no-fail', /no-fail\D{0,12}\b2\b|\b2\b[^\n]{0,12}no-fail/)
    says('disputed', /disputed\D{0,12}\b1\b|\b1\b[^\n]{0,12}disputed/)
    says('found by both', /found by both[^\n]*\b1\s*(of|\/)\s*1\b|\b1\s*(of|\/)\s*1\b[^\n]*found by both/i)
    says('the second floor', /floor[^\n]*\b2(\.0+)?\b/i)
    says('the first floor has no pair', /reviewed twice/i)
    const counts = linesOf(done.stdout, named(writer)).replaceAll(writer.id, '')
    assert.match(counts, /\b3\b/, "the writer's count: two reviewed problems and one unmet behaviour")

    const pass = s.pass()
    assert.equal(pass.answers[writer.id].reviewedProblems, 2)
    assert.equal(pass.answers[writer.id].count, 3)
    assert.equal(pass.answers[same.id].reviewedProblems, 0)
    assert.equal(pass.answers[same.id].count, 0)
  })
})
