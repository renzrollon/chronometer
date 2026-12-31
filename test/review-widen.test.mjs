// The widened bin/review.mjs (change prepare-spec-backed-3; spec answer-review): `--every-run`, answers
// from a list (`--answers`) and the checklists a phase pins. Titles that start as a scenario does are
// that scenario; `(guard)` marks behaviour that already holds.
//
// The throwaway harness root, the fake `claude` first on PATH and the stored runs are those of
// test/review-command.test.mjs, less what these tests do not use. A listed answer is a directory in the
// stored shape with no ledger row, and its `dir` is relative to the list, which is also the command's
// working directory here.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const COMMAND = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'review.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-review-widen-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const PHASE = 'rx'
const STAMP = '2026-01-01T00-00-00-000Z'
const DEFAULT_MODEL = 'claude-fable-5-1'
const ARMS_MODEL = 'claude-opus-5-5'
const ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock', 'superpowers', 'spec-kit']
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
  'CLAUDE.md': '# fixture\n\n## Conventions\n\n- money is integer pence\n',
  'package.json': `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } })}\n`,
  'src/stock.mjs': 'export const stock = () => 1\n'
}

const ITEMS = [
  { id: 'C1', text: 'A count of zero is refused', basis: { kind: 'request', quote: 'A count of zero is refused.' } },
  { id: 'C2', text: 'stock stays a function', basis: { kind: 'code', path: 'src/stock.mjs', quote: 'export const stock' } }
]
const ADDED_ITEM = { id: 'C3', text: 'The count is kept', basis: { kind: 'request', quote: 'Keep the stock count.' } }

const json = value => `${JSON.stringify(value, null, 2)}\n`
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex')

const checklistText = (task, items = ITEMS) => json({ schema: 'chronometer.checklist/1', task, items })

function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

// --- the fake claude --------------------------------------------------------------------------------
//
// A call whose prompt or files hold `CLAIM-` is a second-reader call, any other is a review call.
// `fake/config.json` says what it answers.

const FAKE = `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const prompt = fs.readFileSync(0, 'utf8');
const files = {};
const walk = (dir, base = '') => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
    else files[rel] = fs.readFileSync(path.join(dir, entry.name), 'utf8');
  }
};
walk(process.cwd());
const kind = (prompt + Object.values(files).join('')).includes('CLAIM-') ? 'second' : 'review';
const mark = /MARK-[a-z0-9]+/.exec(Object.values(files).join(''))?.[0] ?? null;
fs.appendFileSync(path.join(here, 'calls.jsonl'), JSON.stringify({ kind, mark, args, prompt, files }) + '\\n');
const nonce = /"nonce"\\s*:\\s*"([^"]+)"/.exec(prompt)[1];
const fence = '\`\`\`';
let body;
if (kind === 'review') {
  const block = { nonce, items: [{ id: 'C1', verdict: 'unmet' }, { id: 'C2', verdict: 'met' }], problems: config.problems ?? [], summary: 'read' };
  body = fence + 'json\\n' + JSON.stringify(block) + '\\n' + fence;
} else {
  body = fence + 'json\\n' + JSON.stringify({ nonce, problems: config.second ?? [] }) + '\\n' + fence;
  for (const [id, text] of Object.entries(config.probes ?? {})) body += '\\n\\nPROBE ' + id + ' ' + nonce + '\\n\`\`\`\`js\\n' + text + '\\n\`\`\`\`';
}
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.5, result: body }));
`

const problem = n => ({ claim: `CLAIM-${n} zero is accepted`, item: 'C1', path: 'src/stock.mjs', line: 1 })
/** A first reply with one problem, and a second reader that cannot test it: two calls per answer. */
const oneProblem = { problems: [problem(1)], second: [{ id: 'P1', outcome: 'no-test', reason: 'no test shows it' }] }

const probeText = body => `import test from 'node:test'
import assert from 'node:assert/strict'
import { stock } from '../src/stock.mjs'

test('probe', () => {
  ${body}
})`
/** Every answer returns 2 and the snapshot 1: the first probe fails on an answer, the second passes. */
const withProbes = {
  problems: [problem(1), problem(2)],
  second: ['P1', 'P2'].map(id => ({ id, outcome: 'probe', path: `test/probe-${id.toLowerCase()}.test.mjs` })),
  probes: { P1: probeText('assert.equal(stock(), 1)'), P2: probeText("assert.equal(typeof stock(), 'number')") }
}

// --- the fixture root -------------------------------------------------------------------------------

let made = 0

/**
 * A harness root with a phase of `tasks`, one stored scored run per arm of each in its ledger, and each
 * task's checklist in the default directory.
 */
function scenario({ tasks = ['T5'], arms = ['vibe'], config = {} } = {}) {
  made += 1
  const base = join(TMP, `s${made}`)
  const [root, home, tmp, fake] = ['root', 'home', 'tmp', 'fake'].map(name => join(base, name))
  for (const dir of [root, home, tmp, fake]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(fake, 'claude'), FAKE)
  chmodSync(join(fake, 'claude'), 0o755)

  const snapshotDir = join(root, '.cache', TARGET.name, 'snapshots', 'base')
  const lists = join(root, '.cache', 'review', 'answers')
  writeTree(snapshotDir, SNAPSHOT)
  writeTree(root, { [`targets/${TARGET.name}/target.json`]: json(TARGET) })
  mkdirSync(lists, { recursive: true })

  const rows = []
  let marks = 0

  /** Write one answer of the fixture target into `dir`, in the stored shape, and give its mark. */
  function store(dir, meta) {
    marks += 1
    const mark = `MARK-a${marks}`
    const work = join(base, `work-${marks}`)
    const { sha: baseline } = initBaseline({ snapshotDir, workDir: work })
    writeTree(work, { 'src/stock.mjs': `export const stock = () => 2 // ${mark}\n` })
    git(work, ['add', '-A'])
    git(work, ['commit', '--quiet', '-m', 'feat: stock'])
    const head = git(work, ['rev-parse', 'HEAD'])
    writeTree(dir, {
      'meta.json': json({ ...meta, baseline, gradingBase: baseline, head, commits: [] }),
      'diff.patch': git(work, ['diff', baseline, head], { trim: false })
    })
    writeBundle({ dir: work, baseline, out: join(dir, 'run.bundle') })
    return mark
  }

  const s = {
    base, root, rows,
    phaseFile: join(root, 'phases', `${PHASE}.json`),
    checklistFile: task => join(root, '.cache', 'review', 'checklists', `${task}.json`),
    /** A whole phase that would pass the driver, with `extra` keys over it. */
    phase(extra = {}) {
      writeTree(root, {
        [`phases/${PHASE}.json`]: json({
          id: PHASE, arms: ARMS, tasks, repetitions: 2, model: ARMS_MODEL, cli: '9.9.9', permissionMode: 'bypassPermissions',
          authVar: 'CLAUDE_CODE_OAUTH_TOKEN', workRoot: join(base, 'runs-work'), ceilingUsd: 100, stepBudgetUsd: 10,
          stepMaxTurns: 100, stepWallClockMinutes: 10, gateRepeatLimit: 3, ...extra
        })
      })
    },
    addTask(task) {
      writeTree(root, {
        [`tasks/${task}/task.json`]: json({ task, target: TARGET.name, snapshot: 'base' }),
        [`tasks/${task}/brief.md`]: 'Keep the stock count. A count of zero is refused.\n',
        [`tasks/${task}/contract.md`]: 'The function stock returns a number.\n',
        [`.cache/review/checklists/${task}.json`]: checklistText(task)
      })
    },
    /** Store one run and put its row in the ledger. `row` overrides the row's fields; a field set to undefined is dropped. */
    run(task, arm, { rep = 1, row = {} } = {}) {
      const runDir = `runs/${STAMP}/${task}/${arm}/${rep}`
      const dir = join(root, runDir)
      const mark = store(dir, { task, arm })
      const entry = { phase: PHASE, runId: `${task}-${arm}-${rep}`, task, arm, rep, status: 'ok', runDir, startedAt: `2026-01-0${rep}T00:00:00Z`, modelUsage: { [ARMS_MODEL]: {} }, ...row }
      rows.push(entry)
      s.writeLedger()
      return { id: entry.runId, dir, mark }
    },
    writeLedger: () => writeTree(root, { 'results/runs.jsonl': rows.map(row => `${JSON.stringify(row)}\n`).join('') }),
    /** Store one listed answer. `entry` overrides its fields in the list; a field set to undefined is left out. */
    listed(id, role, entry = {}) {
      const full = { id, task: 'T5', dir: id, role, models: [ARMS_MODEL], ...entry }
      const dir = join(lists, id)
      const mark = store(dir, { task: full.task })
      return { id, dir, mark, entry: full }
    },
    /** Write a list of these answers and give the arguments that name it. */
    list(...answers) {
      const file = join(lists, 'answers.json')
      writeFileSync(file, json({ schema: 'chronometer.answers/1', answers: answers.map(answer => answer.entry) }))
      return ['--answers', file]
    },
    /** Run the command with exactly these arguments after the phase. */
    review(args = [], { env = {} } = {}) {
      const done = spawnSync(process.execPath, [COMMAND, PHASE, ...args], {
        cwd: lists,
        env: { PATH: `${fake}${delimiter}${process.env.PATH}`, HOME: home, TMPDIR: tmp, CHRONOMETER_ROOT: root, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token', ...env },
        encoding: 'utf8',
        timeout: 180_000
      })
      return { status: done.status, stdout: done.stdout, said: `${done.stdout}${done.stderr}` }
    },
    /** A paid review with a ceiling no test reaches; it must succeed. */
    paid(args = [], options = {}) {
      const done = s.review(['--ceiling-usd', '1000', ...args], options)
      assert.equal(done.status, 0, done.said)
      return done
    },
    calls() {
      const file = join(fake, 'calls.jsonl')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
    }
  }
  s.phase()
  writeFileSync(join(fake, 'config.json'), JSON.stringify(config))
  for (const task of tasks) s.addTask(task)
  s.writeLedger()
  s.runs = tasks.flatMap(task => arms.map(arm => s.run(task, arm)))
  return s
}

/** A scenario whose ledger holds no row of the phase, only one of another. */
function withoutRows(options = {}) {
  const s = scenario({ ...options, arms: [] })
  s.rows.push({ phase: 'another', runId: 'x', task: 'T5', arm: 'vibe', rep: 1, status: 'ok' })
  s.writeLedger()
  return s
}

const fileOf = answer => join(answer.dir, 'review.json')
const reviewed = answer => existsSync(fileOf(answer))
const passOf = answer => read(fileOf(answer)).passes['1']
/** The printed lines that name an answer by its id. */
const lineOf = (said, answer) => {
  const name = new RegExp(`(?<![\\w-])${answer.id}(?![\\w-])`)
  return said.split('\n').filter(line => name.test(line)).join('\n')
}
const marksOf = calls => calls.map(call => `${call.kind} ${call.mark}`).sort()
const reviewsOf = answers => answers.map(answer => `review ${answer.mark}`).sort()
const bothCallsOf = answers => answers.flatMap(answer => [`review ${answer.mark}`, `second ${answer.mark}`]).sort()
const sentOf = call => [call.args.join(' '), call.prompt, ...Object.entries(call.files).flat()].join('\n')

/** The command refuses: no success, no call, no record of any of `answers`, and every part named. */
function refuses(s, args, parts, answers = s.runs) {
  const done = s.review(args)
  assert.notEqual(done.status, 0, done.said)
  assert.equal(s.calls().length, 0, 'a refusal comes before any call')
  for (const answer of answers) assert.equal(reviewed(answer), false, `${answer.id} has no record`)
  for (const part of parts) assert.match(done.said, part)
  return done
}

/** Both ways of running the command refuse alike. */
function refusesPaidAndDry(s, args, parts, answers) {
  for (const spend of [['--ceiling-usd', '10'], ['--dry-run']]) refuses(s, [...spend, ...args], parts, answers)
}

// --- every run --------------------------------------------------------------------------------------

describe('every run', () => {
  it('Both runs of an arm are reviewed: each has calls of its own and neither is superseded', () => {
    const s = scenario({ arms: [], config: oneProblem })
    const both = [s.run('T5', 'vibe', { rep: 1 }), s.run('T5', 'vibe', { rep: 2 })]
    const done = s.paid(['--every-run'])
    assert.doesNotMatch(done.said, /superseded/)
    assert.deepEqual(marksOf(s.calls()), bothCallsOf(both))
    for (const call of s.calls()) assert.equal(new Set(sentOf(call).match(/MARK-[a-z0-9]+/g)).size, 1)
    for (const run of both) assert.equal(passOf(run).calls.secondReader.status, 'ok', run.id)
  })

  it('A capped run stays out under the flag', () => {
    const s = scenario({ arms: [] })
    const scored = s.run('T5', 'vibe', { rep: 1 })
    const capped = s.run('T5', 'vibe', { rep: 2, row: { status: 'capped' } })
    s.paid(['--every-run'])
    assert.deepEqual(marksOf(s.calls()), reviewsOf([scored]))
    assert.equal(reviewed(capped), false)
  })

  it('the flag lifts no other rule: the review model, unknown models and a missing diff still set a run aside', () => {
    const s = scenario({ arms: [] })
    const kept = s.run('T5', 'vibe', { rep: 1 })
    const overlap = s.run('T5', 'vibe', { rep: 2, row: { modelUsage: { [DEFAULT_MODEL]: {} } } })
    const unknown = s.run('T5', 'plan-mode', { row: { modelUsage: undefined } })
    const noDiff = s.run('T5', 'openspec')
    unlinkSync(join(noDiff.dir, 'diff.patch'))
    const done = s.paid(['--every-run'])
    assert.match(lineOf(done.said, overlap), /judge-overlap/)
    assert.match(lineOf(done.said, unknown), /model-usage-unobserved/)
    assert.match(lineOf(done.said, noDiff), /diff-unobserved/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf([kept]))
  })

  it('(guard) Six answers are reviewed apart', () => {
    const s = scenario({ arms: ARMS })
    const dry = s.review(['--dry-run'])
    assert.equal(dry.status, 0, dry.said)
    assert.match(dry.stdout, /\b6 answers\b/)
    assert.match(dry.stdout, /\b12 calls\b/)
    assert.equal(s.calls().length, 0)
    s.paid()
    assert.deepEqual(marksOf(s.calls()), reviewsOf(s.runs))
    for (const call of s.calls()) assert.equal(new Set(sentOf(call).match(/MARK-[a-z0-9]+/g)).size, 1)
  })

  it('(guard) An earlier run of the same arm is set aside', () => {
    const s = scenario({ arms: [] })
    const earlier = s.run('T5', 'vibe', { rep: 1 })
    const later = s.run('T5', 'vibe', { rep: 2 })
    const done = s.paid()
    assert.match(lineOf(done.said, earlier), /superseded/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf([later]))
    assert.equal(reviewed(earlier), false)
  })

  it('(guard) A run on the review model is left out', () => {
    const s = scenario({ arms: ['vibe'] })
    const overlap = s.run('T5', 'plan-mode', { row: { modelUsage: { [ARMS_MODEL]: {}, [DEFAULT_MODEL]: {} } } })
    const done = s.paid()
    assert.match(lineOf(done.said, overlap), /judge-overlap/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf(s.runs))
    assert.equal(reviewed(overlap), false)
  })

  it('(guard) A run whose models are not known is left out', () => {
    const s = scenario({ arms: ['vibe'] })
    const unknown = s.run('T5', 'plan-mode', { row: { modelUsage: undefined } })
    const done = s.paid()
    assert.match(lineOf(done.said, unknown), /model-usage-unobserved/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf(s.runs))
    assert.equal(reviewed(unknown), false)
  })

  it('(guard) A capped run is not reviewed', () => {
    const s = scenario({ arms: ['vibe'] })
    const capped = s.run('T5', 'plan-mode', { row: { status: 'capped' } })
    s.paid()
    assert.deepEqual(marksOf(s.calls()), reviewsOf(s.runs))
    assert.equal(reviewed(capped), false)
  })

  it('(guard) Nothing is left to review', () => {
    const s = scenario({ arms: [] })
    const capped = s.run('T5', 'vibe', { row: { status: 'capped' } })
    refusesPaidAndDry(s, [], [/capped/, /no answer is left to review/], [capped])
    refusesPaidAndDry(withoutRows(), [], [/no answer is left to review/])
  })
})

// --- a list -----------------------------------------------------------------------------------------

describe('answers from a list', () => {
  it('A listed answer is reviewed like a run: calls, tree, probes and review.json of its own', () => {
    const s = scenario({ config: withProbes })
    const reference = s.listed('g5-ref', 'reference', { models: undefined })
    const planted = s.listed('g5-out-B7', 'planted', { parent: reference.id })
    const args = s.list(reference, planted)
    const ledger = readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8')
    const onRunner = { env: { CHRONOMETER_DISPOSABLE_RUNNER: '1' } }
    s.paid(args, onRunner)

    assert.deepEqual(marksOf(s.calls()), bothCallsOf([...s.runs, planted]))
    for (const call of s.calls()) {
      for (const name of ['tree/src/stock.mjs', 'change.diff', 'task-brief.md', 'task-contract.md', 'checklist.json']) assert.ok(name in call.files, name)
    }
    assert.deepEqual(passOf(planted).problems.map(entry => entry.status), ['shown', 'not-shown'])
    assert.equal(reviewed(reference), false)
    assert.equal(readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8'), ledger, 'a listed answer gets no row')

    s.paid(args, onRunner)
    assert.equal(s.calls().length, 4, 'what is stored for a listed answer is not asked again')
  })

  it('A phase with a list and no rows: the four good and planted answers are reviewed', () => {
    const s = withoutRows()
    const reference = s.listed('g5-ref', 'reference', { models: undefined })
    const answers = [
      s.listed('g5-good-one', 'good'),
      s.listed('g5-good-two', 'good'),
      s.listed('g5-out-B7', 'planted', { parent: reference.id }),
      s.listed('g5-out-B9', 'planted', { parent: reference.id })
    ]
    const args = s.list(reference, ...answers)

    const dry = s.review(['--dry-run', ...args])
    assert.equal(dry.status, 0, dry.said)
    assert.match(dry.stdout, /\b4 answers\b/)
    assert.match(dry.stdout, /\b8 calls\b/)
    assert.equal(s.calls().length, 0)

    s.paid(args)
    assert.deepEqual(marksOf(s.calls()), reviewsOf(answers))
    for (const answer of answers) assert.equal(passOf(answer).calls.review.status, 'ok', answer.id)
  })

  it('A reference answer is not reviewed: it is listed with the reason, and the two good answers are reviewed', () => {
    const s = withoutRows()
    const reference = s.listed('g5-base', 'reference', { models: undefined })
    const good = [s.listed('g5-good-one', 'good'), s.listed('g5-good-two', 'good')]
    const done = s.paid(s.list(reference, ...good))
    assert.match(lineOf(done.said, reference), /\breference\b/)
    assert.doesNotMatch(lineOf(done.said, reference), /model-usage-unobserved/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf(good))
    assert.equal(reviewed(reference), false)
  })

  it('a list of a reference answer alone leaves no answer to review, and nothing is spent', () => {
    const s = withoutRows()
    const reference = s.listed('g5-base', 'reference', { models: undefined })
    refusesPaidAndDry(s, s.list(reference), [/g5-base[^\n]*\breference\b/, /no answer is left to review/], [reference])
  })

  it('The role of a listed answer reaches no call, and neither does its id or its parent\'s', () => {
    const s = withoutRows({ config: oneProblem })
    const reference = s.listed('g10-par-Q4', 'reference', { models: undefined })
    const planted = s.listed('g10-out-B7', 'planted', { parent: reference.id })
    s.paid(s.list(reference, planted))
    assert.deepEqual(marksOf(s.calls()), bothCallsOf([planted]))
    for (const call of s.calls()) assert.doesNotMatch(sentOf(call), /g10-out-B7|g10-par-Q4|planted/i)
  })

  it('A listed answer written on the review model is set aside, whichever model that is', () => {
    const s = withoutRows()
    const onDefault = s.listed('g5-one', 'good', { models: [ARMS_MODEL, DEFAULT_MODEL] })
    const onOther = s.listed('g5-two', 'good', { models: ['claude-other-1'] })
    const args = s.list(onDefault, onOther)

    const done = s.paid(args)
    assert.match(lineOf(done.said, onDefault), /judge-overlap/)
    assert.deepEqual(marksOf(s.calls()), reviewsOf([onOther]))
    assert.equal(reviewed(onDefault), false)

    const other = s.review(['--dry-run', '--review-model', 'claude-other-1', ...args])
    assert.equal(other.status, 0, other.said)
    assert.match(lineOf(other.said, onOther), /judge-overlap/)
    assert.doesNotMatch(lineOf(other.said, onDefault), /judge-overlap/)
  })

  it('A listed answer whose models are not known is set aside, with an empty list of models or none', () => {
    const s = withoutRows()
    const known = s.listed('g5-known', 'good')
    const empty = s.listed('g5-empty', 'good', { models: [] })
    const absent = s.listed('g5-absent', 'good', { models: undefined })
    const done = s.paid(s.list(known, empty, absent))
    for (const answer of [empty, absent]) {
      assert.match(lineOf(done.said, answer), /model-usage-unobserved/)
      assert.equal(reviewed(answer), false, answer.id)
    }
    assert.deepEqual(marksOf(s.calls()), reviewsOf([known]))
  })

  it('A list that fails its checks spends nothing: a task the phase does not hold, though the harness has it', () => {
    const s = scenario()
    s.addTask('T6')
    const good = s.listed('g5-good-one', 'good')
    const stray = s.listed('g6-stray', 'good', { task: 'T6' })
    refusesPaidAndDry(s, s.list(good, stray), [/g6-stray/, /\bT6\b/], [...s.runs, good, stray])
  })
})

// --- the pinned checklist ---------------------------------------------------------------------------

describe('a phase\'s pinned checklist', () => {
  /** Both hashes, or enough of each to tell it from the other. */
  const hashes = (...values) => values.map(value => new RegExp(value.slice(0, 12)))

  it('A checklist that changed after it was pinned refuses the review, from the default folder or a named one', () => {
    const s = scenario()
    const file = s.checklistFile('T5')
    const pinned = sha256(file)
    s.phase({ reviewChecklists: { T5: pinned } })

    writeFileSync(file, checklistText('T5', [...ITEMS, ADDED_ITEM]))
    refusesPaidAndDry(s, [], [/\bT5\b/, ...hashes(pinned, sha256(file))])

    const elsewhere = join(s.base, 'lists')
    writeTree(elsewhere, { 'T5.json': readFileSync(file, 'utf8') })
    writeFileSync(file, checklistText('T5'))
    refusesPaidAndDry(s, ['--checklists', elsewhere], [/\bT5\b/, ...hashes(pinned, sha256(join(elsewhere, 'T5.json')))])

    s.paid()
    assert.equal(passOf(s.runs[0]).checklist.sha256, pinned, 'the pinned file is the one used')
  })

  it('A checklist that changed after it was pinned refuses the review of a listed answer too', () => {
    const s = withoutRows()
    const good = s.listed('g5-good-one', 'good')
    const file = s.checklistFile('T5')
    const pinned = sha256(file)
    s.phase({ reviewChecklists: { T5: pinned } })
    writeFileSync(file, checklistText('T5', [...ITEMS, ADDED_ITEM]))
    refusesPaidAndDry(s, s.list(good), [/\bT5\b/, ...hashes(pinned, sha256(file))], [good])
  })

  it('A task the pin leaves out is refused by name, and only when it is reviewed', () => {
    const s = scenario({ tasks: ['T5', 'T6'] })
    s.phase({ reviewChecklists: { T5: sha256(s.checklistFile('T5')) } })
    refusesPaidAndDry(s, [], [/\bT6\b/])

    s.paid(['--tasks', 'T5'])
    assert.deepEqual(s.runs.map(reviewed), [true, false])
  })

  it('(guard) A phase without the key is reviewed as before', () => {
    const s = scenario()
    writeFileSync(s.checklistFile('T5'), checklistText('T5', [...ITEMS, ADDED_ITEM]))
    s.paid()
    assert.equal(passOf(s.runs[0]).checklist.sha256, sha256(s.checklistFile('T5')))
  })
})
