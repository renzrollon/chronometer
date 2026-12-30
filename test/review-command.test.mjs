// The command bin/review.mjs over stored runs (change add-answer-review; spec answer-review): which
// answers it takes, what it refuses before spending, what each call is, what it stores and reuses,
// where it stops, and what it leaves behind.
//
// Everything is a throwaway harness root given by CHRONOMETER_ROOT. Its `kettle` declaration replaces
// the shipped one with a `node-test` target and no install, so kettle's own conventions are read from
// the throwaway snapshot; `fxr` is a target with none. Stored runs are made the way the driver stores
// them. A fake `claude`, first on PATH, answers every call and logs what it was given. TMPDIR is a
// directory of the fixture, so what the command makes there can be seen.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { TMP_PATTERNS } from '../bin/clean.mjs'
import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const COMMAND = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'review.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-review-command-')))
const strays = new Set()
after(() => {
  for (const pid of strays) { try { process.kill(pid, 'SIGKILL') } catch { /* it has ended, as it should */ } }
  rmSync(TMP, { recursive: true, force: true })
})

const PHASE = 'rx'
const STAMP = '2026-01-01T00-00-00-000Z'
const DEFAULT_MODEL = 'claude-fable-5-1'
const BRIEF = 'Keep the stock count. A count of zero is refused.\n'
const CONTRACT = 'The function stock returns a number.\n'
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
  'CLAUDE.md': '# fixture\n\n## Conventions\n\n- CONVENTION-CANARY money is integer pence\n',
  'package.json': `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } })}\n`,
  'src/stock.mjs': 'export const stock = () => 1\n'
}

const checklist = (task, extra = {}) => ({
  schema: 'chronometer.checklist/1',
  task,
  items: [
    { id: 'C1', text: 'A count of zero is refused', basis: { kind: 'request', quote: 'A count of zero is refused.' } },
    { id: 'C2', text: 'stock stays a function', basis: { kind: 'code', path: 'src/stock.mjs', quote: 'export const stock' } }
  ],
  ...extra
})

function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}
const json = value => `${JSON.stringify(value, null, 2)}\n`
const read = file => JSON.parse(readFileSync(file, 'utf8'))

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

// --- the fake claude --------------------------------------------------------------------------------
//
// A call whose prompt or files hold `CLAIM-` (the claim of a first reply) is a second-reader call, any
// other is a review call. `fake/config.json` says what it answers.

const FAKE = `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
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
const all = prompt + Object.values(files).join('');
const kind = all.includes('CLAIM-') ? 'second' : 'review';
const mark = /MARK-[a-z0-9]+/.exec(Object.values(files).join(''))?.[0] ?? null;
const log = path.join(here, 'calls.jsonl');
const tmp = path.dirname(process.cwd());
const dirs = fs.readdirSync(tmp, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
fs.appendFileSync(log, JSON.stringify({ kind, mark, args, prompt, files, pid: process.pid, cwd: process.cwd(), cfg: process.env.CLAUDE_CONFIG_DIR, envKeys: Object.keys(process.env), dirs }) + '\\n');
const number = fs.readFileSync(log, 'utf8').trim().split('\\n').length;
if (config.sleep && (config.sleep.at === number || config.sleep.kind === kind)) {
  const child = spawn('sleep', ['600'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(here, 'sleeping'), JSON.stringify([process.pid, child.pid]));
  await new Promise((r) => setTimeout(r, 600000));
}
const envelope = (extra) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...((config.noCostAt ?? []).includes(number) ? {} : { total_cost_usd: config.cost ?? 0.5 }), ...extra });
if (config.limitAt === number) {
  console.log(envelope({ is_error: true, api_error_status: 429, result: 'Claude AI usage limit reached|1767225600' }));
  process.exit(1);
}
if (config.turns === kind) {
  console.log(envelope({ subtype: 'error_max_turns', is_error: true, num_turns: 99, total_cost_usd: 0.25, result: undefined }));
  process.exit(0);
}
const nonce = config.wrongNonce ? 'WRONG-NONCE' : /"nonce"\\s*:\\s*"([^"]+)"/.exec(prompt)[1];
const fence = '\`\`\`';
let body;
if (kind === 'review') {
  const block = { nonce, items: config.items ?? [{ id: 'C1', verdict: 'unmet' }, { id: 'C2', verdict: 'met' }], problems: config.problems ?? [], summary: 'FIRST-REPLY-CANARY' };
  body = 'PROSE-CANARY\\n' + fence + 'json\\n' + JSON.stringify(block) + '\\n' + fence;
} else {
  body = fence + 'json\\n' + JSON.stringify({ nonce, problems: config.second ?? [] }) + '\\n' + fence;
  for (const [id, text] of Object.entries(config.probes ?? {})) body += '\\n\\nPROBE ' + id + ' ' + nonce + '\\n\`\`\`\`js\\n' + text + '\\n\`\`\`\`';
}
console.log(envelope({ result: body }));
`

/** A problem the first reply lists: it cites C1 and points at the line every answer changed. */
const problem = (n, extra = {}) => ({ claim: `CLAIM-${n} zero is accepted`, item: 'C1', path: 'src/stock.mjs', line: 1, ...extra })
const probeEntry = (id, name = id.toLowerCase()) => ({ id, outcome: 'probe', path: `test/probe-${name}.test.mjs` })

/** A probe that logs where and how it ran, then does `body`. */
const probeText = (body, { extraImports = '' } = {}) => `import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
${extraImports}import { stock } from '../src/stock.mjs'

test('probe', async () => {
  const dirs = readdirSync(process.env.TMPDIR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  appendFileSync(process.env.HOME + '/probe-log.jsonl', JSON.stringify({ cwd: process.cwd(), envKeys: Object.keys(process.env), dirs }) + '\\n')
  ${body}
})`
/** The answer returns 2 and the snapshot 1: the first probe fails on every answer, the second passes. */
const FAILING = probeText('assert.equal(stock(), 1)')
const PASSING = probeText("assert.equal(typeof stock(), 'number')")
const HANGING = probeText(`if (existsSync(process.env.HOME + '/hang')) {
    const child = spawn('sleep', ['600'], { stdio: 'ignore' })
    writeFileSync(process.env.HOME + '/probe-pids', JSON.stringify([process.pid, child.pid]))
    await new Promise(done => setTimeout(done, 600000))
  }`, { extraImports: "import { spawn } from 'node:child_process'\n" })

const withProbes = { problems: [problem(1), problem(2)], second: [probeEntry('P1'), probeEntry('P2')], probes: { P1: FAILING, P2: PASSING } }
/** A first reply with one problem, and a second reader that cannot test it. */
const oneProblem = { problems: [problem(1)], second: [{ id: 'P1', outcome: 'no-test', reason: 'no test shows two copies of a rule' }] }

// --- the fixture root -------------------------------------------------------------------------------

let made = 0

/**
 * A harness root with `tasks` of the fixture target and one stored scored run per arm of each, in the
 * ledger of phase `rx`, each with its checklist in the default directory.
 */
function scenario({ tasks = ['T5'], arms = ['vibe'], config = {}, target = TARGET, manifest = {} } = {}) {
  made += 1
  const base = join(TMP, `s${made}`)
  const [root, home, tmp, fake] = ['root', 'home', 'tmp', 'fake'].map(name => join(base, name))
  for (const dir of [root, home, tmp, fake]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(fake, 'claude'), FAKE)
  chmodSync(join(fake, 'claude'), 0o755)

  const snapshotDir = join(root, '.cache', target.name, 'snapshots', 'base')
  writeTree(snapshotDir, SNAPSHOT)
  writeTree(root, { [`targets/${target.name}/target.json`]: json(target), [`phases/${PHASE}.json`]: json({ id: PHASE, cli: '9.9.9' }) })

  const rows = []
  let marks = 0
  const s = {
    base, root, home, tmp, snapshotDir, rows,
    addTask(task, { targetName = target.name, extra = {} } = {}) {
      writeTree(root, {
        [`tasks/${task}/task.json`]: json({ task, target: targetName, snapshot: 'base', ...extra }),
        [`tasks/${task}/brief.md`]: BRIEF,
        [`tasks/${task}/contract.md`]: CONTRACT,
        [`.cache/review/checklists/${task}.json`]: json(checklist(task))
      })
    },
    /** Store one run and put its row in the ledger. `row` overrides the row's fields; a field set to undefined is dropped. */
    run(task, arm, { rep = 1, row = {}, files = {}, from = snapshotDir } = {}) {
      marks += 1
      const mark = `MARK-a${marks}`
      const work = join(base, `work-${marks}`)
      const { sha: baseline } = initBaseline({ snapshotDir: from, workDir: work })
      const commit = subject => { git(work, ['add', '-A']); git(work, ['commit', '--quiet', '--allow-empty', '-m', subject]); return git(work, ['rev-parse', 'HEAD']) }
      writeTree(work, { 'tools/scaffold.md': 'added by the scaffold\n' })
      const gradingBase = commit('scaffold')
      writeTree(work, { 'src/stock.mjs': `export const stock = () => 2 // ${mark}\n`, ...files })
      const head = commit('feat: stock')
      const runDir = `runs/${STAMP}/${task}/${arm}/${rep}`
      const dir = join(root, runDir)
      writeTree(dir, {
        'meta.json': json({ task, arm, baseline, gradingBase, head, commits: [] }),
        'diff.patch': git(work, ['diff', gradingBase, head], { trim: false })
      })
      writeBundle({ dir: work, baseline, out: join(dir, 'run.bundle') })
      const entry = { phase: PHASE, runId: `${task}-${arm}-${rep}`, task, arm, rep, status: 'ok', runDir, startedAt: `2026-01-0${rep}T00:00:00Z`, modelUsage: { 'claude-opus-5-5': {} }, ...row }
      rows.push(entry)
      s.writeLedger()
      return { task, arm, rep, id: entry.runId, dir, mark }
    },
    writeLedger: () => writeTree(root, { 'results/runs.jsonl': rows.map(row => `${JSON.stringify(row)}\n`).join('') }),
    config: next => writeFileSync(join(fake, 'config.json'), JSON.stringify(next)),
    env(extra = {}) {
      return { PATH: `${fake}${delimiter}${process.env.PATH}`, HOME: home, TMPDIR: tmp, CHRONOMETER_ROOT: root, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token', ...extra }
    },
    /** Run the command with exactly these arguments after the phase. */
    review(args = [], { env = {}, phase = PHASE } = {}) {
      const done = spawnSync(process.execPath, [COMMAND, phase, ...args], { env: s.env(env), encoding: 'utf8', timeout: 180_000 })
      return { status: done.status, stdout: done.stdout, said: `${done.stdout}${done.stderr}` }
    },
    /** A paid review with a ceiling no test reaches; it must succeed. */
    paid(args = [], options = {}) {
      const done = s.review(['--ceiling-usd', '1000', ...args], options)
      assert.equal(done.status, 0, done.said)
      return done
    },
    start(args, { env = {} } = {}) {
      const child = spawn(process.execPath, [COMMAND, PHASE, ...args], { env: s.env(env), stdio: ['ignore', 'pipe', 'pipe'] })
      strays.add(child.pid)
      const state = { child, said: '' }
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { state.said += chunk })
      state.ended = new Promise(done => child.on('close', (code, signal) => done({ code, signal })))
      return state
    },
    calls() {
      const file = join(fake, 'calls.jsonl')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
    },
    sleeping: () => (existsSync(join(fake, 'sleeping')) ? read(join(fake, 'sleeping')) : null),
    probeRuns() {
      const file = join(home, 'probe-log.jsonl')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
    }
  }
  s.config(config)
  for (const task of tasks) s.addTask(task)
  s.runs = tasks.flatMap(task => arms.map(arm => s.run(task, arm)))
  return s
}

const fileOf = run => join(run.dir, 'review.json')
const reviewed = run => existsSync(fileOf(run))
const passOf = (run, n = 1) => read(fileOf(run)).passes[String(n)]
const statusesOf = (run, n = 1) => passOf(run, n).problems.map(entry => entry.status)
/** A run as a printed line may name it: by its id or by its cell. */
const named = run => new RegExp(`${run.task}[-/]${run.arm}[-/]${run.rep}(?!\\d)`)
const lineOf = (said, run) => said.split('\n').filter(line => named(run).test(line)).join('\n')
const marksOf = calls => calls.map(call => `${call.kind} ${call.mark}`).sort()

async function until(what, holds, limitMs = 60_000) {
  const end = Date.now() + limitMs
  while (!holds()) {
    if (Date.now() > end) assert.fail(`waited ${limitMs} ms for ${what}`)
    await sleep(50)
  }
}
const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
const dirsIn = dir => readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
const onRunner = { CHRONOMETER_DISPOSABLE_RUNNER: '1' }

/** The command refuses: no success, no call, no record, and every part named. */
function refuses(s, args, parts, options) {
  const done = s.review(args, options)
  assert.notEqual(done.status, 0, done.said)
  assert.equal(s.calls().length, 0, 'a refusal comes before any call')
  for (const run of s.runs) assert.equal(reviewed(run), false, `${run.id} has no record`)
  for (const part of parts) assert.match(done.said, part)
  return done
}

// --- selection --------------------------------------------------------------------------------------

describe('which answers are reviewed', () => {
  it('Six answers are reviewed apart: a dry run counts six answers and at most twelve calls, sends nothing and writes nothing', () => {
    const arms = ['vibe', 'plan-mode', 'openspec', 'interlock', 'superpowers', 'spec-kit']
    const s = scenario({ arms })
    const before = filesOf(join(s.root, 'runs'))
    // Another harness root: the task id is one this repository has, over a snapshot only this root holds.
    const done = s.review(['--dry-run'])
    assert.equal(done.status, 0, done.said)
    assert.match(done.stdout, /\b6\b[^\n]*answers?|answers?[^\n]*\b6\b/i)
    assert.match(done.stdout, /\b12\b[^\n]*calls?|calls?[^\n]*\b12\b/i)
    for (const run of s.runs) {
      const line = lineOf(done.stdout, run)
      assert.match(line, /\d+ files?|files?:? \d+/i, `${run.id}: the files of its review call`)
      assert.match(line, /\d[\d.,]* ?(bytes|B|KiB)\b|bytes:? \d/i, `${run.id}: the bytes of its review call`)
    }
    assert.equal(s.calls().length, 0)
    assert.deepEqual(filesOf(join(s.root, 'runs')), before)
  })

  it('each answer has a review call and a second-reader call of its own, which hold that answer and no other', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode', 'openspec'], config: { ...oneProblem, problems: [problem(1), problem(2, { item: 'C9' })] } })
    s.paid()
    const calls = s.calls()
    assert.deepEqual(marksOf(calls), s.runs.flatMap(run => [`review ${run.mark}`, `second ${run.mark}`]).sort())
    for (const call of calls) {
      const sent = call.prompt + Object.entries(call.files).map(([name, text]) => `${name}\n${text}`).join('\n')
      assert.equal(new Set(sent.match(/MARK-[a-z0-9]+/g)).size, 1, 'no word of another answer')
      for (const run of s.runs) assert.doesNotMatch(sent, named(run))
      assert.ok(!sent.includes(STAMP), 'no run directory')
      for (const name of ['tree/src/stock.mjs', 'change.diff', 'task-brief.md', 'task-contract.md', 'checklist.json']) assert.ok(name in call.files, name)
      assert.ok(call.prompt.includes('CONVENTION-CANARY'), 'the conventions of the target, from the snapshot')
    }
    for (const call of calls.filter(entry => entry.kind === 'second')) {
      const sent = call.prompt + Object.values(call.files).join('')
      assert.ok(sent.includes('CLAIM-1'))
      assert.doesNotMatch(sent, /CLAIM-2|FIRST-REPLY-CANARY|PROSE-CANARY/, 'it gets the kept problems and nothing else of the first reply')
    }
  })

  it('a run that is set aside is listed with its reason, gets no call and no record, and the others are reviewed', () => {
    const s = scenario({ arms: [] })
    const earlier = s.run('T5', 'vibe', { rep: 1 })
    const later = s.run('T5', 'vibe', { rep: 2 })
    const overlap = s.run('T5', 'plan-mode', { row: { modelUsage: { [DEFAULT_MODEL]: {} } } })
    const unknown = s.run('T5', 'openspec', { row: { modelUsage: undefined } })
    const noDiff = s.run('T5', 'interlock')
    unlinkSync(join(noDiff.dir, 'diff.patch'))
    const capped = s.run('T5', 'spec-kit', { row: { status: 'capped' } })
    const other = s.run('T5', 'pstack', { row: { modelUsage: { 'claude-other-1': {} } } })

    const done = s.paid()
    assert.match(lineOf(done.said, earlier), /superseded/)
    assert.match(lineOf(done.said, overlap), /judge-overlap/)
    assert.match(lineOf(done.said, unknown), /model-usage-unobserved/)
    assert.match(lineOf(done.said, noDiff), /diff-unobserved/)
    assert.match(lineOf(done.said, capped), /capped|not ok|unscored/)
    assert.deepEqual(marksOf(s.calls()), [`review ${later.mark}`, `review ${other.mark}`].sort())
    for (const run of [earlier, overlap, unknown, noDiff, capped]) assert.equal(reviewed(run), false, run.id)
    for (const run of [later, other]) assert.equal(reviewed(run), true, run.id)

    // The overlap is with the review model, whichever it is: a dry run lists the same way.
    const dry = s.review(['--dry-run', '--review-model', 'claude-other-1'])
    assert.equal(dry.status, 0, dry.said)
    assert.match(lineOf(dry.said, other), /judge-overlap/)
    assert.doesNotMatch(lineOf(dry.said, overlap), /judge-overlap/)
  })

  it('Nothing is left to review: every run set aside, or no row of the phase, exits non-zero before any call', () => {
    const s = scenario({ arms: [] })
    const capped = s.run('T5', 'vibe', { row: { status: 'capped' } })
    s.runs = [capped]
    refuses(s, ['--ceiling-usd', '10'], [/capped|not ok|unscored/, /no answer/i])
    refuses(s, ['--dry-run'], [/no answer/i])
    s.rows.length = 0
    s.rows.push({ phase: 'another', runId: 'x', task: 'T5', arm: 'vibe', rep: 1, status: 'ok' })
    s.writeLedger()
    refuses(s, ['--ceiling-usd', '10'], [/no answer|no rows?/i])
  })

  it('--tasks and --arms narrow the review; a name the phase does not hold and a bad --pass refuse it', () => {
    const s = scenario({ tasks: ['T5', 'T6'], arms: ['vibe', 'plan-mode'] })
    refuses(s, ['--ceiling-usd', '10', '--arms', 'vibe,no-such-arm'], [/no-such-arm/])
    refuses(s, ['--ceiling-usd', '10', '--tasks', 'T9'], [/T9/])
    for (const pass of ['0', '1.5', 'two']) refuses(s, ['--ceiling-usd', '10', '--pass', pass], [/pass/])

    s.paid(['--tasks', 'T5', '--arms', 'plan-mode'])
    assert.deepEqual(s.runs.filter(reviewed).map(run => run.id), ['T5-plan-mode-1'])
    s.paid(['--tasks', 'T5'])
    assert.deepEqual(s.runs.filter(reviewed).map(run => run.task), ['T5', 'T5'])
  })

  it('A target that gives no conventions: its run is listed with the target\'s name and every other answer is reviewed', () => {
    const s = scenario()
    writeTree(s.root, { 'targets/fxr/target.json': json({ ...TARGET, name: 'fxr', repo: { env: 'FXR_REPO', default: '~/chrono-fxr-not-there' } }) })
    writeTree(join(s.root, '.cache', 'fxr', 'snapshots', 'base'), SNAPSHOT)
    s.addTask('X1', { targetName: 'fxr' })
    const bare = s.run('X1', 'vibe', { from: join(s.root, '.cache', 'fxr', 'snapshots', 'base') })
    const done = s.paid()
    assert.match(lineOf(done.said, bare), /fxr/)
    assert.equal(reviewed(bare), false)
    assert.deepEqual(marksOf(s.calls()), [`review ${s.runs[0].mark}`])
  })
})

// --- refusals ---------------------------------------------------------------------------------------

describe('what refuses the command before it spends', () => {
  it('A task without a checklist: it is named with the path looked for, in a dry run too', () => {
    const s = scenario({ tasks: ['T5', 'T6'] })
    const file = join(s.root, '.cache', 'review', 'checklists', 'T6.json')
    rmSync(file)
    refuses(s, ['--ceiling-usd', '10'], [/\bT6\b/, /checklists\/T6\.json/])
    refuses(s, ['--dry-run'], [/\bT6\b/, /checklists\/T6\.json/])

    // Another directory is looked in when it is named, and only there.
    const elsewhere = join(s.base, 'lists')
    writeTree(elsewhere, { 'T5.json': json(checklist('T5')), 'T6.json': json(checklist('T6')) })
    s.paid(['--checklists', elsewhere])
    assert.equal(s.runs.filter(reviewed).length, 2)
  })

  it('A behaviour the task does not declare is refused; declared behaviour ids stay with the harness', () => {
    const behaviours = { B5: 'kind', B6: 'kind' }
    const s = scenario({ arms: [] })
    s.addTask('T5', { extra: { behaviours } })
    s.runs = [s.run('T5', 'vibe')]
    const list = checklist('T5')
    const file = join(s.root, '.cache', 'review', 'checklists', 'T5.json')
    list.items[0].behaviours = ['B14']
    writeFileSync(file, json(list))
    refuses(s, ['--ceiling-usd', '10'], [/\bC1\b/, /B14/])

    list.items[0].behaviours = ['B5', 'B6']
    writeFileSync(file, json(list))
    s.config(oneProblem)
    s.paid()
    assert.equal(s.calls().length, 2)
    for (const call of s.calls()) {
      const copy = JSON.parse(call.files['checklist.json'])
      assert.deepEqual(copy.items.map(entry => [entry.id, entry.text, entry.basis]), list.items.map(entry => [entry.id, entry.text, entry.basis]))
      assert.ok(copy.items.every(entry => !('behaviours' in entry)))
      assert.doesNotMatch(call.prompt + Object.values(call.files).join(''), /\bB[56]\b/)
    }
  })

  it('No ceiling, no call: a paid run needs a positive --ceiling-usd', () => {
    const s = scenario()
    for (const args of [[], ['--ceiling-usd', '0'], ['--ceiling-usd', '-1'], ['--ceiling-usd', 'ten']]) refuses(s, args, [/--ceiling-usd/])
  })

  it('A snapshot that is not built is refused, naming the task and the command that builds it', () => {
    const s = scenario({ tasks: ['T5', 'T6'] })
    writeTree(s.root, { 'tasks/T6/task.json': json({ task: 'T6', target: 'kettle', snapshot: 'never-built' }) })
    for (const args of [['--ceiling-usd', '10'], ['--dry-run']]) refuses(s, args, [/\bT6\b/, /node bin\/tasks\.mjs oracle T6/])
  })

  it('A run that cannot be rebuilt is refused, naming the run and the file, before any other answer is paid for', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode'] })
    const broken = s.runs[1]
    rmSync(join(broken.dir, 'run.bundle'))
    for (const args of [['--ceiling-usd', '10'], ['--dry-run']]) refuses(s, args, [named(broken), /run\.bundle/])
  })

  it('A dependency entry that is not installed refuses only where probes can run', () => {
    const s = scenario({ target: { ...TARGET, install: { argv: ['true'], inputs: ['package.json'], dir: 'node_modules' } } })
    for (const args of [['--ceiling-usd', '10'], ['--dry-run']]) refuses(s, args, [/\bT5\b/, /node bin\/targets\.mjs install kettle/], { env: onRunner })
    const off = s.review(['--dry-run'])
    assert.equal(off.status, 0, off.said)
  })

  it('A file that cannot be used is not overwritten: neither run is reviewed and both are named', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode', 'openspec'] })
    const [other, broken] = s.runs
    writeFileSync(fileOf(other), '{"schema":"chronometer.review/9","passes":{}}\n')
    writeFileSync(fileOf(broken), '{"schema":')
    const before = [other, broken].map(run => readFileSync(fileOf(run), 'utf8'))
    const done = s.review(['--ceiling-usd', '10'])
    assert.deepEqual([other, broken].map(run => readFileSync(fileOf(run), 'utf8')), before)
    assert.deepEqual(s.calls().filter(call => [other.mark, broken.mark].includes(call.mark)), [])
    for (const run of [other, broken]) assert.match(done.said, named(run))
  })

  it('--help prints the arguments and reads no phase', () => {
    const done = spawnSync(process.execPath, [COMMAND, '--help'], { env: { PATH: process.env.PATH, HOME: TMP, CHRONOMETER_ROOT: join(TMP, 'no-root') }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    for (const name of ['--tasks', '--arms', '--pass', '--checklists', '--review-model', '--auth-var', '--ceiling-usd', '--timeout-minutes', '--probe-timeout-minutes', '--dry-run', '--force', '--rerun-probes']) {
      assert.ok(done.stdout.includes(name), name)
    }
  })
})

// --- calls ------------------------------------------------------------------------------------------

describe('what a call may do and how it may end', () => {
  it('The only tool is Read, for both calls, on the judge\'s default model; --review-model names another', () => {
    const s = scenario({ config: oneProblem })
    s.paid()
    s.paid(['--review-model', 'claude-other-1'])
    const calls = s.calls()
    assert.deepEqual(calls.map(call => call.kind), ['review', 'second', 'review', 'second'], 'another model asks again')
    for (const [index, { args, envKeys }] of calls.entries()) {
      const after = flag => args[args.indexOf(flag) + 1]
      assert.equal(after('--tools'), 'Read')
      assert.ok(args[args.indexOf('--tools') + 2].startsWith('--'), 'no second tool')
      assert.equal(after('--permission-mode'), 'dontAsk')
      assert.equal(after('--model'), index < 2 ? DEFAULT_MODEL : 'claude-other-1')
      assert.ok(args.includes('-p') && args.includes('--strict-mcp-config'))
      assert.ok(!args.some(arg => /allowed-?tools|dangerously|--plugin-dir|--add-dir/i.test(arg)))
      assert.ok(envKeys.includes('CLAUDE_CONFIG_DIR'))
    }
  })

  it('A call that runs out of turns is unobserved with its cost and is not repeated', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode'], config: { turns: 'review' } })
    s.review(['--ceiling-usd', '10'])
    assert.equal(s.calls().length, 2)
    for (const run of s.runs) {
      const { review, secondReader } = passOf(run).calls
      assert.equal(review.status, 'unobserved')
      assert.match(review.reason, /turns?/)
      assert.equal(review.costUsd, 0.25)
      assert.equal(secondReader, undefined)
    }
    s.config({})
    s.paid()
    assert.equal(s.calls().length, 4, 'the next run asks again')
    for (const run of s.runs) assert.equal(passOf(run).calls.review.status, 'ok')
  })

  it('Nothing to disprove: a reply with no problem gets no second call', () => {
    const s = scenario({ config: { items: [{ id: 'C1', verdict: 'met' }, { id: 'C2', verdict: 'met' }] } })
    s.paid()
    assert.deepEqual(s.calls().map(call => call.kind), ['review'])
    const pass = passOf(s.runs[0])
    assert.deepEqual(pass.problems, [])
    assert.deepEqual(pass.items.map(item => [item.id, item.verdict]), [['C1', 'met'], ['C2', 'met']])
  })

  it('The second call gives nothing: at its time limit the problems are undecided and the review record is kept', () => {
    const s = scenario({ config: { problems: [problem(1), problem(2)], sleep: { kind: 'second' } } })
    s.review(['--ceiling-usd', '10', '--timeout-minutes', '0.1'])
    const { calls, problems } = passOf(s.runs[0])
    assert.equal(calls.review.status, 'ok')
    assert.equal(calls.secondReader.status, 'unobserved')
    assert.deepEqual(problems.map(entry => entry.status), ['undecided', 'undecided'])
    for (const entry of problems) assert.match(entry.reason, /limit|time/i)
    assert.equal(s.calls().length, 2, 'it is not asked again in the same run')
    for (const pid of s.sleeping()) strays.add(pid)
  })
})

// --- storing and reuse ------------------------------------------------------------------------------

describe('what is stored, and what is asked again', () => {
  it('one record per answer: checklist hash, both calls, verdicts and every problem', () => {
    const s = scenario({ config: { ...oneProblem, cost: 0.75 } })
    s.paid()
    const file = read(fileOf(s.runs[0]))
    assert.equal(file.schema, 'chronometer.review/1')
    assert.deepEqual(Object.keys(file.passes), ['1'])
    const pass = file.passes['1']
    assert.match(pass.checklist.sha256, /^[0-9a-f]{64}$/)
    for (const [name, call] of [['review', pass.calls.review], ['secondReader', pass.calls.secondReader]]) {
      assert.equal(call.status, 'ok', name)
      assert.equal(call.model, DEFAULT_MODEL, name)
      assert.equal(call.costUsd, 0.75, name)
      assert.ok(call.raw.includes(call.nonce), name)
    }
    assert.notEqual(pass.calls.review.nonce, pass.calls.secondReader.nonce)
    assert.deepEqual(pass.items.map(item => [item.id, item.verdict]), [['C1', 'unmet'], ['C2', 'met']])
    const [only] = pass.problems
    assert.deepEqual([only.id, only.claim, only.item, only.status, only.reason], ['P1', 'CLAIM-1 zero is accepted', 'C1', 'read-only', 'no test shows two copies of a rule'])
    assert.deepEqual(only.place, { path: 'src/stock.mjs', line: 1 })
  })

  it('A reply without the nonce is kept raw as unobserved, and A stored reply that can be read now is not paid for again', () => {
    const s = scenario({ config: { ...oneProblem, wrongNonce: true } })
    s.review(['--ceiling-usd', '10'])
    const stored = read(fileOf(s.runs[0]))
    const call = stored.passes['1'].calls.review
    assert.equal(call.status, 'unobserved')
    assert.ok(call.raw.includes('CLAIM-1'))
    assert.deepEqual(stored.passes['1'].problems ?? [], [])

    // What a parser of an earlier time could not read: the block carries the call's own nonce.
    call.raw = call.raw.replaceAll('WRONG-NONCE', call.nonce)
    writeFileSync(fileOf(s.runs[0]), json(stored))
    s.config(oneProblem)
    s.paid()
    assert.deepEqual(s.calls().map(entry => entry.kind), ['review', 'second'], 'no second review call')
    const pass = passOf(s.runs[0])
    assert.equal(pass.calls.review.status, 'ok')
    assert.deepEqual(statusesOf(s.runs[0]), ['read-only'])
  })

  it('Running twice costs nothing, --force asks again, and A second pass is stored beside the first', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode'], config: oneProblem })
    s.paid()
    const first = s.runs.map(run => read(fileOf(run)))
    s.paid()
    assert.equal(s.calls().length, 4)
    assert.deepEqual(s.runs.map(run => read(fileOf(run))), first)

    s.paid(['--pass', '2'])
    assert.equal(s.calls().length, 8, 'a second pass makes calls of its own')
    for (const [index, run] of s.runs.entries()) {
      const { passes } = read(fileOf(run))
      assert.deepEqual(Object.keys(passes).sort(), ['1', '2'])
      assert.deepEqual(passes['1'], first[index].passes['1'])
    }

    s.paid(['--force'])
    assert.equal(s.calls().length, 12)
    for (const [index, run] of s.runs.entries()) assert.notEqual(passOf(run).calls.review.nonce, first[index].passes['1'].calls.review.nonce)
  })

  it('The hash follows the file: a changed checklist, a behaviour id included, asks again for that task only', () => {
    const s = scenario({ tasks: ['T5', 'T6'], arms: ['vibe'] })
    for (const task of ['T5', 'T6']) writeTree(s.root, { [`tasks/${task}/task.json`]: json({ task, target: 'kettle', snapshot: 'base', behaviours: { B5: 'kind', B6: 'kind' } }) })
    s.paid()
    const hashes = s.runs.map(run => passOf(run).checklist.sha256)
    const list = checklist('T6')
    list.items[0].behaviours = ['B6']
    writeTree(s.root, { '.cache/review/checklists/T6.json': json(list) })
    s.paid()
    assert.deepEqual(s.calls().slice(2).map(call => call.mark), [s.runs[1].mark])
    assert.equal(passOf(s.runs[0]).checklist.sha256, hashes[0])
    assert.notEqual(passOf(s.runs[1]).checklist.sha256, hashes[1])
  })

  it('An interrupted batch keeps what it paid for: each record is on disk when its call returns', async () => {
    const s = scenario({ arms: ['vibe', 'plan-mode', 'openspec', 'interlock'], config: { ...oneProblem, sleep: { at: 7 } } })
    const run = s.start(['--ceiling-usd', '1000'])
    try {
      await until('the seventh call', () => s.sleeping() !== null || run.child.exitCode !== null)
      assert.ok(s.sleeping(), run.said)
      // Killed outright: nothing the command would do on its way out can write a record now.
      run.child.kill('SIGKILL')
      await until('the command to end', () => run.child.signalCode !== null)
      const done = new Set(s.calls().slice(0, 6).map(call => call.mark))
      assert.equal(done.size, 3)
      for (const answer of s.runs) assert.equal(reviewed(answer), done.has(answer.mark), answer.id)
      for (const answer of s.runs.filter(reviewed)) assert.deepEqual(statusesOf(answer), ['read-only'])
    } finally {
      for (const pid of s.sleeping() ?? []) strays.add(pid)
      run.child.kill('SIGKILL')
    }
  })

  it('Off the runner, probes wait; On the runner, stored probes run without a call; --rerun-probes runs them again', () => {
    const s = scenario({ config: withProbes })
    const [answer] = s.runs
    s.paid()
    assert.equal(s.probeRuns().length, 0, 'no code of the answer runs')
    for (const [index, entry] of passOf(answer).problems.entries()) {
      assert.equal(entry.status, 'undecided')
      assert.match(entry.reason, /not (been )?run/)
      assert.equal(entry.probe.path, `test/probe-p${index + 1}.test.mjs`)
      assert.equal(entry.probe.text.trimEnd(), [FAILING, PASSING][index])
    }

    s.paid([], { env: onRunner })
    assert.equal(s.calls().length, 2, 'no model call')
    assert.equal(s.probeRuns().length, 2)
    assert.deepEqual(statusesOf(answer), ['shown', 'not-shown'])
    for (const entry of passOf(answer).problems) assert.ok(entry.probe.result, 'the result is stored')
    const stored = read(fileOf(answer))

    s.paid([], { env: onRunner })
    assert.equal(s.probeRuns().length, 2, 'a probe that has run is not run again')
    assert.deepEqual(read(fileOf(answer)), stored)

    s.paid(['--rerun-probes'], { env: onRunner })
    assert.equal(s.probeRuns().length, 4)
    assert.equal(s.calls().length, 2)
    assert.deepEqual(statusesOf(answer), ['shown', 'not-shown'])
  })

  it('on the runner the probes run after the replies, without the authentication variable', () => {
    const s = scenario({ config: withProbes })
    s.paid(['--auth-var', 'FXR_TOKEN'], { env: { ...onRunner, FXR_TOKEN: 'fake-token-2' } })
    assert.ok(s.calls().every(call => call.envKeys.includes('FXR_TOKEN')))
    assert.deepEqual(statusesOf(s.runs[0]), ['shown', 'not-shown'])
    for (const probe of s.probeRuns()) {
      for (const name of ['FXR_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) assert.ok(!probe.envKeys.includes(name), name)
    }
  })
})

// --- stopping ---------------------------------------------------------------------------------------

describe('where a batch stops', () => {
  it('The ceiling is reached: three calls of 4 pass 10, the fourth is not made, and what is stored is said', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode', 'openspec'], config: { ...oneProblem, cost: 4 } })
    const done = s.review(['--ceiling-usd', '10'])
    assert.notEqual(done.status, 0, done.said)
    assert.equal(s.calls().length, 3)
    assert.match(done.said, /\b(3|three) calls?\b/i)
    assert.match(done.said, /(?<![\d.])12(?![\d])/)
    const stored = s.runs.filter(reviewed)
    assert.equal(stored.length, 2, 'the answer whose second call was not made keeps its first reply')
    for (const run of stored) assert.match(done.said, named(run))
  })

  it('a ceiling that is met exactly stops the batch, and a call with no cost counts as 0 and is said', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode', 'openspec'], config: { ...oneProblem, cost: 4, noCostAt: [1] } })
    const done = s.review(['--ceiling-usd', '8'])
    assert.notEqual(done.status, 0, done.said)
    assert.equal(s.calls().length, 3)
    assert.match(done.said, /unobserved/)
  })

  it('A usage limit stops the batch, and a later run asks from that call on', () => {
    const s = scenario({ arms: ['vibe', 'plan-mode'], config: { ...oneProblem, limitAt: 2 } })
    const done = s.review(['--ceiling-usd', '1000'])
    assert.notEqual(done.status, 0, done.said)
    assert.match(done.said, /usage limit/i)
    assert.equal(s.calls().length, 2)
    const [first] = s.calls()
    const answered = s.runs.find(run => run.mark === first.mark)
    assert.equal(passOf(answered).calls.review.status, 'ok')
    for (const run of s.runs) assert.equal(reviewed(run), run === answered)

    s.config(oneProblem)
    s.paid()
    const later = marksOf(s.calls().slice(2))
    const other = s.runs.find(run => run !== answered)
    assert.deepEqual(later, [`review ${other.mark}`, `second ${answered.mark}`, `second ${other.mark}`].sort())
  })

  it('An interrupt during a call ends its processes, keeps what is stored, removes the copies and exits 130', async () => {
    const s = scenario({ arms: ['vibe', 'plan-mode'], config: { ...oneProblem, sleep: { at: 3 } } })
    const run = s.start(['--ceiling-usd', '1000'])
    try {
      await until('the review call of the second answer', () => s.sleeping() !== null || run.child.exitCode !== null)
      const pids = s.sleeping()
      assert.ok(pids, run.said)
      assert.ok(pids.every(alive))
      run.child.kill('SIGINT')
      assert.deepEqual(await run.ended, { code: 130, signal: null }, run.said)
      await until('the call and its child to end', () => !pids.some(alive), 10_000)
      const [answered, , cut] = s.calls()
      const stored = s.runs.find(answer => answer.mark === answered.mark)
      assert.equal(reviewed(stored), true)
      assert.deepEqual(statusesOf(stored), ['read-only'])
      assert.equal(reviewed(s.runs.find(answer => answer.mark === cut.mark)), false)
      assert.equal(s.calls().length, 3, 'no call after the interrupt')
      assert.deepEqual(dirsIn(s.tmp), [], 'no directory of the review is left')
      assert.match(run.said, /unobserved/)
      assert.match(run.said, named(stored))
    } finally {
      for (const pid of s.sleeping() ?? []) strays.add(pid)
      run.child.kill('SIGKILL')
    }
  })

  it('An interrupt during a probe ends it, keeps both replies, exits 143, and the next run runs that probe without a call', async () => {
    const s = scenario({ config: { problems: [problem(1)], second: [probeEntry('P1')], probes: { P1: HANGING } } })
    const [answer] = s.runs
    writeFileSync(join(s.home, 'hang'), '')
    const run = s.start(['--ceiling-usd', '1000'], { env: onRunner })
    const pidsFile = join(s.home, 'probe-pids')
    let pids = []
    try {
      await until('the probe', () => (existsSync(pidsFile) && readFileSync(pidsFile, 'utf8').endsWith(']')) || run.child.exitCode !== null)
      assert.ok(existsSync(pidsFile), run.said)
      pids = read(pidsFile)
      assert.ok(pids.every(alive))
      const [{ cwd }] = s.probeRuns()
      run.child.kill('SIGTERM')
      assert.deepEqual(await run.ended, { code: 143, signal: null }, run.said)
      await until('the probe and its child to end', () => !pids.some(alive), 10_000)
      assert.equal(existsSync(cwd), false, 'the probe copy is gone')
      assert.deepEqual(dirsIn(s.tmp), [])
      const pass = passOf(answer)
      assert.deepEqual([pass.calls.review.status, pass.calls.secondReader.status], ['ok', 'ok'])
      assert.equal(pass.problems[0].probe.result ?? null, null, 'nothing is stored for the probe that was cut short')

      rmSync(join(s.home, 'hang'))
      s.paid([], { env: onRunner })
      assert.equal(s.calls().length, 2)
      assert.deepEqual(statusesOf(answer), ['not-shown'])
    } finally {
      for (const pid of pids) strays.add(pid)
      run.child.kill('SIGKILL')
    }
  })
})

// --- scratch and grades -----------------------------------------------------------------------------

describe('what a review leaves alone', () => {
  it('The directories of a call and of a probe match the cleanup\'s patterns, and none is left', () => {
    const s = scenario({ config: withProbes })
    s.paid([], { env: onRunner })
    const listed = TMP_PATTERNS.map(pattern => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`))
    const calls = s.calls()
    const probes = s.probeRuns()
    assert.deepEqual([calls.length, probes.length], [2, 2])
    const under = path => relative(s.tmp, path).split('/')[0]
    const seen = new Set([...calls, ...probes].flatMap(entry => entry.dirs))
    for (const call of calls) for (const dir of [call.cwd, call.cfg]) seen.add(under(dir))
    for (const probe of probes) seen.add(under(probe.cwd))
    for (const name of seen) assert.ok(listed.some(pattern => pattern.test(name)), `${name} matches no pattern the cleanup lists`)
    assert.ok(seen.has('chronometer-review'), 'the probe copies lie in the review\'s own folder')
    for (const probe of probes) assert.equal(existsSync(probe.cwd), false)
    assert.deepEqual(dirsIn(s.tmp), [])
  })

  it('A reviewed run keeps its row: the ledger, grades.json and judge.json are byte for byte what they were', () => {
    const s = scenario({ config: withProbes })
    const [answer] = s.runs
    writeTree(answer.dir, { 'grades.json': '{"hidden":{"passed":3,"total":3}}\n', 'judge.json': '{ "schema": "chronometer.judge/2", "mark": 1 }\n' })
    const before = filesOf(answer.dir)
    const ledger = readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8')
    s.paid([], { env: onRunner })
    const now = filesOf(answer.dir)
    delete now['review.json']
    assert.deepEqual(now, before, 'review.json is the only file a review adds, and it changes none')
    assert.equal(readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8'), ledger)
  })
})
