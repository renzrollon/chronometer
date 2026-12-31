// Task 1.7: pins bin/summary.mjs and bin/clean.mjs (specs: results-summary, runner-lifecycle;
// design D11, D12, D20, D21).
//
// Nothing here touches the real ledger, the real temporary directory or a kettle checkout. Every
// test builds a throwaway harness root (CHRONOMETER_ROOT), a throwaway TMPDIR and a throwaway work
// root, all under the caller's TMPDIR. The summary is spawned as a child, as an operator runs it.
// The cleanup runs in this process with `ps` injected, because a deleting run reads the host's real
// process list, and a real `bin/run.mjs` on the host would make the result depend on the machine.
// The one test that spawns the cleanup spawns a dry run, which never reads the process list.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { main as cleanMain, sizeOf } from '../bin/clean.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const SUMMARY = join(REPO, 'bin', 'summary.mjs')
const CLEAN = join(REPO, 'bin', 'clean.mjs')
const JUDGE_SCHEMA = 'chronometer.judge/1'

const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'chrono-summary-clean-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

let counter = 0
const fresh = label => {
  counter += 1
  const dir = join(scratch, `${label}-${counter}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

const put = (path, text = 'x\n') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

// --- summary ----------------------------------------------------------------------------------

/** Environment of a spawned command: the throwaway root, a fixture HOME, and the caller's TMPDIR. */
function childEnv(root, home) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    CHRONOMETER_ROOT: root,
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  }
}

function runSummary(fixture, args, cwd = fixture.root) {
  return spawnSync(process.execPath, [SUMMARY, ...args], { env: childEnv(fixture.root, fixture.home), cwd, encoding: 'utf8', timeout: 60_000 })
}

const row = (task, arm, overrides = {}) => ({
  schema: 'chronometer.run/1',
  phase: 'sum-phase',
  task,
  arm,
  rep: 1,
  runId: `${task}-${arm}-1`,
  runDir: `runs/s1/${task}/${arm}/1`,
  status: 'ok',
  reason: null,
  ...overrides,
})

function writeLedger(root, lines) {
  put(join(root, 'results', 'runs.jsonl'), lines.map(line => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') + '\n')
}

function writeJudge(root, dir, body) {
  put(join(root, dir, 'judge.json'), JSON.stringify({ schema: JUDGE_SCHEMA, ...body }, null, 2) + '\n')
}

/** One scored run, one run with every figure absent, one capped, one judge-overlap, and a row of another phase. */
function summaryFixture() {
  const root = fresh('summary-root')
  const home = fresh('summary-home')
  const scored = row('T1', 'plan-mode', {
    hidden: { passed: 9, total: 9 },
    criteria: { 'hidden-fail-to-pass': 'pass', scope: 'pass', 'commit-subjects': 'fail' },
    cost: { usd: 4.12, status: 'observed', reason: 'list price' },
    wallMs: 18 * 60_000,
    steps: [{ permissionMode: 'plan' }, { permissionMode: 'bypassPermissions' }],
    gateHits: 2,
    permissionDenials: 1,
  })
  const bare = row('T2', 'vibe', {
    hidden: { reason: 'the hidden tests did not run' },
    criteria: {},
    cost: { usd: null, status: 'unobserved', reason: 'no usage was recorded' },
    wallMs: null,
    wall: { status: 'unobserved', reason: 'no step ran' },
    steps: [],
    gateHits: null,
    permissionDenials: null,
  })
  const capped = row('T3', 'plan-mode', { status: 'capped', reason: 'cap: step budget', cost: { usd: 10, status: 'observed' }, wallMs: 5 * 60_000, steps: [{ permissionMode: 'plan' }], gateHits: 0, permissionDenials: 0 })
  const overlap = row('T4', 'vibe', { hidden: { passed: 1, total: 2 }, criteria: { scope: 'pass' }, cost: { usd: 1, status: 'observed' }, wallMs: 60_000, steps: [{ permissionMode: 'plan' }], gateHits: 0, permissionDenials: 0 })
  const other = row('T9', 'plan-mode', { phase: 'other-phase' })
  writeLedger(root, [scored, bare, capped, overlap, other])
  writeJudge(root, scored.runDir, {
    absolute: { status: 'ok', scores: { correctness: 4, readability: 3 }, verdict: 'merge' },
    friction: { status: 'ok', events: [{ kind: 'backtrack', detail: 'reverted the first edit' }, { kind: 'stall', detail: 'asked a question' }] },
  })
  writeJudge(root, overlap.runDir, { excluded: { reason: 'judge-overlap' }, absolute: null, friction: null })
  return { root, home }
}

describe('bin/summary.mjs', () => {
  const fixture = summaryFixture()
  const result = runSummary(fixture, ['sum-phase'])
  const lines = result.stdout.split('\n')
  const block = id => {
    const start = lines.findIndex(line => line.startsWith(`${id}:`))
    assert.notEqual(start, -1, `no run line for ${id} in:\n${result.stdout}`)
    const end = lines.findIndex((line, index) => index > start && !line.startsWith(' '))
    return lines.slice(start, end === -1 ? undefined : end)
  }

  test('prints in ledger order and only the asked phase', () => {
    assert.equal(result.status, 0, result.stderr)
    const order = ['T1-plan-mode-1:', 'T2-vibe-1:', 'T3-plan-mode-1:', 'T4-vibe-1:'].map(prefix => lines.findIndex(line => line.startsWith(prefix)))
    assert.deepEqual(order, [...order].sort((x, y) => x - y))
    assert.ok(order.every(index => index >= 0), result.stdout)
    assert.ok(!result.stdout.includes('T9-plan-mode-1'), 'a row of another phase was printed')
  })

  test('a scored run prints its outcome, process and judge lines', () => {
    const [head, outcome, processLine, , judge, ...friction] = block('T1-plan-mode-1')
    assert.match(head, /^T1-plan-mode-1: ok$/)
    assert.match(outcome, /hidden tests 9\/9/)
    assert.match(outcome, /hidden-fail-to-pass=pass/)
    assert.match(outcome, /scope=pass/)
    assert.match(outcome, /commit-subjects=fail/)
    assert.match(processLine, /\$4\.12/)
    assert.match(processLine, /18 min/)
    assert.match(processLine, /plan -> bypassPermissions/)
    assert.match(processLine, /gate resumes 2/)
    assert.match(processLine, /permission denials 1/)
    assert.match(judge, /correctness 4/)
    assert.match(judge, /readability 3/)
    assert.match(judge, /verdict merge/)
    assert.equal(friction.length, 2)
    assert.match(friction[0], /friction backtrack: reverted the first edit/)
    assert.match(friction[1], /friction stall: asked a question/)
  })

  test('an absent value reads unobserved with the row reason, never null or undefined', () => {
    const [head, outcome, processLine, quality, judge] = block('T2-vibe-1')
    assert.match(quality, /^ {2}quality: not measured \(the row was graded before the measures existed/)
    assert.match(head, /^T2-vibe-1: ok$/)
    assert.match(outcome, /hidden tests unobserved \(the hidden tests did not run\)/)
    assert.match(processLine, /cost unobserved \(no usage was recorded\)/)
    assert.match(processLine, /wall unobserved \(no step ran\)/)
    assert.match(processLine, /gate resumes unobserved/)
    assert.match(processLine, /permission denials unobserved/)
    assert.match(judge, /not judged \(ok\)/)
    assert.ok(!/\bnull\b/.test(result.stdout), `the output contains null:\n${result.stdout}`)
    assert.ok(!/\bundefined\b/.test(result.stdout), `the output contains undefined:\n${result.stdout}`)
  })

  test('a capped run with no judge file reads not judged (capped), and keeps its reason', () => {
    const [head, , , , judge] = block('T3-plan-mode-1')
    assert.match(head, /^T3-plan-mode-1: capped \(cap: step budget\)$/)
    assert.match(judge, /not judged \(capped\)/)
  })

  test('a judge-overlap exclusion reads score unobserved and names it', () => {
    const judge = block('T4-vibe-1')[4]
    assert.match(judge, /score unobserved/)
    assert.match(judge, /judge-overlap/)
  })

  test('an unobserved judge answer prints the judge reason', () => {
    const local = summaryFixture()
    const dir = 'runs/s1/T1/plan-mode/1'
    writeJudge(local.root, dir, { absolute: { status: 'unobserved', reason: 'the judge reply held no scores' }, friction: { status: 'unobserved', reason: 'no friction answer' } })
    const run = runSummary(local, ['sum-phase'])
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /judge: score unobserved \(the judge reply held no scores\)/)
    assert.match(run.stdout, /friction unobserved \(no friction answer\)/)
  })

  test('a judge.json that exists but cannot be used reads score unobserved, never not judged', () => {
    const local = summaryFixture()
    put(join(local.root, 'runs/s1/T3/plan-mode/1', 'judge.json'), '{"schema":"chronometer.judge/1","absolute":')
    put(join(local.root, 'runs/s1/T2/vibe/1', 'judge.json'), JSON.stringify({ schema: 'chronometer.judge/0', absolute: { status: 'ok', scores: { correctness: 5 } } }))
    const run = runSummary(local, ['sum-phase'])
    assert.equal(run.status, 0, run.stderr)
    const judgeOf = id => {
      const lines = run.stdout.split('\n')
      const start = lines.findIndex(line => line.startsWith(`${id}:`))
      assert.notEqual(start, -1, run.stdout)
      return lines.slice(start + 1).find(line => line.startsWith('  judge:'))
    }
    assert.match(judgeOf('T3-plan-mode-1'), /^ {2}judge: score unobserved \(judge\.json unreadable: not JSON, .+\)$/)
    assert.match(judgeOf('T2-vibe-1'), /^ {2}judge: score unobserved \(judge\.json unreadable: schema chronometer\.judge\/0, expected chronometer\.judge\/1 or chronometer\.judge\/2\)$/)
    assert.ok(!run.stdout.includes('not judged (capped)'), 'a corrupt judge.json read as not judged')
    assert.ok(!run.stdout.includes('correctness 5'), 'an old-schema judge.json was read')
    assert.match(judgeOf('T1-plan-mode-1'), /verdict merge/)
  })

  // --- measure-code-quality, task 4.4 ------------------------------------------------------------

  const PHASE = 'sum-phase'
  const summaryOf = (local, id) => {
    const run = runSummary(local, [PHASE])
    assert.equal(run.status, 0, run.stderr)
    assert.ok(!/\bnull\b|\bundefined\b/.test(run.stdout), `null or undefined in:\n${run.stdout}`)
    const all = run.stdout.split('\n')
    const start = all.findIndex(line => line.startsWith(`${id}:`))
    assert.notEqual(start, -1, run.stdout)
    const end = all.findIndex((line, index) => index > start && !line.startsWith(' '))
    return all.slice(start, end === -1 ? undefined : end)
  }
  const J2 = 'chronometer.judge/2'
  const writeJudge2 = (local, dir, body) => put(join(local.root, dir, 'judge.json'), JSON.stringify({ schema: J2, ...body }, null, 2))
  const reasonOk = (text, file, line, mark = 'anchored', side = 'head') => ({
    order: 'forward',
    status: 'ok',
    text,
    file,
    line,
    cut: false,
    mark,
    ...(mark === 'anchored' ? { place: { path: file, line, side } } : {})
  })

  test('a measurement in a stored row reads measured on the outcome line', () => {
    const local = summaryFixture()
    writeLedger(local.root, [row('T1', 'plan-mode', { criteria: { complexity: 'pass', artifacts: 'pass', scope: 'pass', duplication: 'unobserved' } })])
    const lines = summaryOf(local, 'T1-plan-mode-1')
    assert.match(lines[1], /complexity=measured/)
    assert.match(lines[1], /artifacts=measured/)
    assert.match(lines[1], /scope=pass/)
    assert.match(lines[1], /duplication=unobserved/)
  })

  test('a measured run prints its quality line', () => {
    const local = summaryFixture()
    const quality = {
      'change-complexity': { status: 'pass', addedCodeLines: 84, touchedFunctions: 6, cyclomatic: { largest: 7 }, cognitive: { largest: 9 }, erosion: 0, absent: {} },
      'change-duplication': { status: 'pass', addedLines: 100, clonedAddedLines: 12, share: 0.12, absent: {} }
    }
    writeLedger(local.root, [row('T1', 'plan-mode', { quality })])
    const line = summaryOf(local, 'T1-plan-mode-1').find(l => l.startsWith('  quality:'))
    assert.equal(line, '  quality: added code lines 84, touched functions 6, largest cyclomatic 7, largest cognitive 9, erosion 0, cloned share 0.12')
  })

  test('a run that touched no function shows erosion as absent with its reason', () => {
    const local = summaryFixture()
    const quality = {
      'change-complexity': {
        status: 'pass',
        addedCodeLines: 3,
        touchedFunctions: 0,
        cyclomatic: { largest: null },
        cognitive: { largest: null },
        erosion: null,
        absent: { erosion: 'no touched function', 'cyclomatic.largest': 'no touched function', 'cognitive.largest': 'no touched function' }
      },
      'change-duplication': { status: 'pass', addedLines: 3, clonedAddedLines: 0, share: 0, absent: {} }
    }
    writeLedger(local.root, [row('T1', 'plan-mode', { quality })])
    const line = summaryOf(local, 'T1-plan-mode-1').find(l => l.startsWith('  quality:'))
    assert.match(line, /touched functions 0/)
    assert.match(line, /erosion unobserved \(no touched function\)/)
    assert.doesNotMatch(line, /erosion (0|null)/)
  })

  test('a stored run without measures reads not measured and says it was graded before', () => {
    const local = summaryFixture()
    const line = summaryOf(local, 'T1-plan-mode-1').find(l => l.startsWith('  quality:'))
    assert.match(line, /^ {2}quality: not measured \(.*graded before the measures existed/)
  })

  test('a stored run with a regrade beside it reads the regrade', () => {
    const local = summaryFixture()
    put(
      join(local.root, 'runs/s1/T1/plan-mode/1', 'grades.json'),
      JSON.stringify({ criteria: [{ id: 'change-complexity', status: 'pass', addedCodeLines: 5, touchedFunctions: 1, cyclomatic: { largest: 2 }, cognitive: { largest: 1 }, erosion: 0, absent: {} }] })
    )
    const line = summaryOf(local, 'T1-plan-mode-1').find(l => l.startsWith('  quality:'))
    assert.match(line, /added code lines 5/)
    assert.match(line, /cloned share unobserved/)
  })

  test('a run that was not graded reads not measured with the row reason', () => {
    const local = summaryFixture()
    const reason = 'not graded: the harness failed before capture'
    writeLedger(local.root, [
      row('T1', 'plan-mode', { status: 'harness_failure', quality: { 'change-complexity': { status: 'unobserved', reason }, 'change-duplication': { status: 'unobserved', reason } } })
    ])
    const line = summaryOf(local, 'T1-plan-mode-1').find(l => l.startsWith('  quality:'))
    assert.equal(line, `  quality: not measured (${reason})`)
  })

  test('a schema 2 file prints reasons after the scores, with the place of each', () => {
    const local = summaryFixture()
    writeJudge2(local, 'runs/s1/T1/plan-mode/1', {
      runId: 'T1-plan-mode-1',
      absolute: { status: 'ok', scores: { correctness: 4, design: 3 }, verdict: 'merge' },
      groups: [
        {
          order: 'forward',
          runs: ['T2-vibe-1', 'T1-plan-mode-1'],
          labels: ['A', 'B'],
          status: 'ok',
          scores: {},
          reasons: { design: { A: reasonOk('other run reason', 'src/other.mjs', 1), B: reasonOk('restock validates, logs and formats in one function', 'src/inventory.mjs', 88) } },
          unmet: { A: [{ quote: 'other claim', why: 'x', mark: 'quoted' }], B: [] }
        }
      ]
    })
    const lines = summaryOf(local, 'T1-plan-mode-1')
    const at = lines.findIndex(l => l.startsWith('  judge:'))
    assert.match(lines[at], /design 3/)
    assert.match(lines[at], /verdict merge/)
    assert.match(lines[at + 1], /^ {2}reason design forward: restock validates, logs and formats in one function \(src\/inventory\.mjs:88\)$/)
  })

  test('a reason on a removed line shows removed', () => {
    const local = summaryFixture()
    writeJudge2(local, 'runs/s1/T1/plan-mode/1', {
      absolute: { status: 'ok', scores: { design: 2 }, verdict: 'merge' },
      groups: [{ order: 'reverse', runs: ['T1-plan-mode-1', 'T2-vibe-1'], labels: ['A', 'B'], status: 'ok', reasons: { design: { A: { ...reasonOk('dropped the guard', 'src/inventory.mjs', 40, 'anchored', 'base'), order: 'reverse' } } }, unmet: {} }]
    })
    assert.ok(summaryOf(local, 'T1-plan-mode-1').some(l => l.includes('src/inventory.mjs:40 (removed)')))
  })

  test('another run of the group has its reasons and claims left out', () => {
    const local = summaryFixture()
    const entry = {
      order: 'forward',
      runs: ['T1-plan-mode-1', 'T2-vibe-1'],
      labels: ['A', 'B'],
      status: 'ok',
      reasons: { design: { A: reasonOk('mine', 'a.mjs', 1), B: reasonOk('theirs', 'b.mjs', 2) } },
      unmet: { A: [{ quote: 'my claim', why: 'missing', mark: 'quoted' }], B: [{ quote: 'their claim', why: 'missing', mark: 'quoted' }] }
    }
    writeJudge2(local, 'runs/s1/T1/plan-mode/1', { absolute: { status: 'ok', scores: { design: 3 }, verdict: 'merge' }, groups: [entry] })
    writeJudge2(local, 'runs/s1/T2/vibe/1', { absolute: { status: 'ok', scores: { design: 3 }, verdict: 'merge' }, groups: [entry] })
    const mine = summaryOf(local, 'T1-plan-mode-1').join('\n')
    assert.match(mine, /mine/)
    assert.match(mine, /my claim/)
    assert.doesNotMatch(mine, /theirs|their claim/)
    const theirs = summaryOf(local, 'T2-vibe-1').join('\n')
    assert.match(theirs, /theirs/)
    assert.doesNotMatch(theirs, /\bmine\b|my claim/)
  })

  test('an unmet claim is labelled information only and carries unquoted', () => {
    const local = summaryFixture()
    writeJudge2(local, 'runs/s1/T1/plan-mode/1', {
      absolute: { status: 'ok', scores: { design: 3 }, verdict: 'merge', reasons: {}, unmet: [{ quote: 'must log every restock', why: 'no log call', mark: 'unquoted' }] }
    })
    const claim = summaryOf(local, 'T1-plan-mode-1').find(l => l.includes('unmet requirement'))
    assert.match(claim, /information only/)
    assert.match(claim, /"must log every restock"/)
    assert.match(claim, /no log call/)
    assert.match(claim, /\[unquoted\]/)
  })

  test('unanchored and no-line reasons say so', () => {
    const local = summaryFixture()
    writeJudge2(local, 'runs/s1/T1/plan-mode/1', {
      absolute: {
        status: 'ok',
        scores: { design: 3 },
        verdict: 'merge',
        reasons: { design: { ...reasonOk('floats', 'x.mjs', 9, 'unanchored'), order: 'absolute' }, readability: { ...reasonOk('missing test', null, null, 'no line'), order: 'absolute' }, tests: { order: 'absolute', status: 'absent', reason: 'the block held none' } }
      }
    })
    const text = summaryOf(local, 'T1-plan-mode-1').join('\n')
    assert.match(text, /reason design absolute: floats \(unanchored\)/)
    assert.match(text, /reason readability absolute: missing test \(no line given\)/)
    assert.match(text, /reason tests absolute: none given \(the block held none\)/)
  })

  test('a file of schema 1 shows its scores and no reason line', () => {
    const local = summaryFixture()
    const lines = summaryOf(local, 'T1-plan-mode-1')
    assert.ok(lines.some(l => /judge: correctness 4, readability 3; verdict merge/.test(l)))
    assert.ok(!lines.some(l => l.includes('reason ') || l.includes('unmet requirement')))
  })

  test('a file of an unknown schema is unreadable and prints no reasons', () => {
    const local = summaryFixture()
    put(join(local.root, 'runs/s1/T1/plan-mode/1', 'judge.json'), JSON.stringify({ schema: 'chronometer.judge/3', absolute: { status: 'ok', scores: { design: 5 } } }))
    const lines = summaryOf(local, 'T1-plan-mode-1')
    assert.ok(lines.some(l => /judge: score unobserved \(judge\.json unreadable: schema chronometer\.judge\/3/.test(l)))
    assert.ok(!lines.join('\n').includes('design 5'))
  })

  test('prints the same lines from another working directory', () => {
    const elsewhere = runSummary(fixture, ['sum-phase'], fresh('summary-cwd'))
    const home = runSummary(fixture, ['sum-phase'], homedir())
    assert.equal(elsewhere.status, 0, elsewhere.stderr)
    assert.equal(elsewhere.stdout, result.stdout)
    assert.equal(home.stdout, result.stdout)
  })

  test('accepts a phase file path as well as a phase id', () => {
    const path = join(fixture.root, 'phases', 'sum-phase.json')
    put(path, JSON.stringify({ id: 'sum-phase' }))
    const run = runSummary(fixture, [path])
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout, result.stdout)
  })

  test('a relative phase path resolves against the working directory, not the harness root', () => {
    const local = summaryFixture()
    put(join(local.root, 'phases', 'sum-phase.json'), JSON.stringify({ id: 'sum-phase' }))
    const here = runSummary(local, [join('phases', 'sum-phase.json')], local.root)
    assert.equal(here.status, 0, here.stderr)
    const elsewhere = runSummary(local, [join('phases', 'sum-phase.json')], fresh('summary-cwd'))
    assert.equal(elsewhere.status, 1)
    assert.match(elsewhere.stderr, /phases[\\/]sum-phase\.json/)
    assert.equal(elsewhere.stdout, '')
  })

  test('an unknown phase exits 1 and names the ledger and the phase', () => {
    const run = runSummary(fixture, ['no-such-phase'])
    assert.equal(run.status, 1)
    assert.match(run.stderr, /results[\\/]runs\.jsonl/)
    assert.match(run.stderr, /no-such-phase/)
    assert.equal(run.stdout, '')
  })

  test('a missing ledger exits 1 and names the ledger and the phase', () => {
    const empty = { root: fresh('summary-empty'), home: fresh('summary-home') }
    const run = runSummary(empty, ['sum-phase'])
    assert.equal(run.status, 1)
    assert.match(run.stderr, /results[\\/]runs\.jsonl/)
    assert.match(run.stderr, /sum-phase/)
  })

  test('a torn ledger line exits 1 and names the file and the line number', () => {
    const torn = { root: fresh('summary-torn'), home: fresh('summary-home') }
    writeLedger(torn.root, [row('T1', 'plan-mode'), '{"phase":"sum-phase","task":', row('T2', 'vibe')])
    const run = runSummary(torn, ['sum-phase'])
    assert.equal(run.status, 1)
    assert.match(run.stderr, /runs\.jsonl:2\b/)
  })

  test('writes nothing: the ledger and the run directories are byte-identical afterwards', () => {
    const snapshot = root => {
      const files = []
      const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name)
          if (entry.isDirectory()) walk(path)
          else files.push(`${path}\n${readFileSync(path, 'utf8')}`)
        }
      }
      walk(root)
      return files.sort()
    }
    const before = snapshot(fixture.root)
    runSummary(fixture, ['sum-phase'])
    runSummary(fixture, ['no-such-phase'])
    assert.deepEqual(snapshot(fixture.root), before)
  })

  test('a command line it cannot use exits 2 with the usage line', () => {
    const run = runSummary(fixture, [])
    assert.equal(run.status, 2)
    assert.match(run.stderr, /usage: node bin\/summary\.mjs/)
  })
})

// --- cleanup ----------------------------------------------------------------------------------

/**
 * A throwaway machine: a harness root with state and two phases, a TMPDIR, two work roots, a fake
 * kettle checkout, and the things the cleanup must leave alone.
 */
function cleanFixture() {
  const base = fresh('clean')
  const dirs = {
    base,
    root: join(base, 'harness'),
    tmp: join(base, 'tmp'),
    workA: join(base, 'work-a'),
    workB: join(base, 'work-b'),
    kettle: join(base, 'kettle'),
  }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })

  // The fake kettle checkout; a work-abc link points at it, and it must survive that link's removal.
  put(join(dirs.kettle, 'README.md'), 'kettle source, never to be touched\n')
  put(join(dirs.kettle, 'src', 'index.mjs'), 'export const kettle = 1\n')

  // The marks of a chronometer checkout, which --state requires, and harness state, and a phase
  // file that must survive even --state.
  put(join(dirs.root, 'package.json'), JSON.stringify({ name: 'chronometer', private: true }))
  put(join(dirs.root, 'bin', 'clean.mjs'), '// stands in for the real command\n')
  put(join(dirs.root, 'results', 'runs.jsonl'), '{"phase":"a"}\n')
  put(join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'judge.json'), '{}\n')
  put(join(dirs.root, '.cache', 'kettle', 'T1', 'hidden', 'x.test.mjs'), 'hidden\n')
  put(join(dirs.root, 'probes', 'phase-0', 'out.json'), '{}\n')
  put(join(dirs.root, 'probes', 'builtin-skills.json'), '{}\n')
  put(join(dirs.root, 'probes', 'README.md'), 'kept\n')
  const phase = workRoot => JSON.stringify({ id: 'x', workRoot })
  put(join(dirs.root, 'phases', 'a.json'), phase(dirs.workA))
  put(join(dirs.root, 'phases', 'b.json'), phase(dirs.workB))
  put(join(dirs.root, 'phases', 'c.json'), phase(dirs.workA)) // the same work root again

  // Work root A: leftovers of every kind, a link into the kettle checkout, and a stranger.
  put(join(dirs.workA, 'work-1', 'file.txt'), 'a run\n')
  put(join(dirs.workA, 'work-1.arm', 'file.txt'), 'an arm copy\n')
  put(join(dirs.workA, 'chrono-materialized-1', 'file.txt'), 'm\n')
  put(join(dirs.workA, 'chrono-oracle-1', 'file.txt'), 'o\n')
  put(join(dirs.workA, 'doctor-1', 'file.txt'), 'd\n')
  symlinkSync(dirs.kettle, join(dirs.workA, 'work-abc'))
  put(join(dirs.workA, 'my-notes', 'todo.txt'), 'keep me\n')
  // Work root B holds nothing but a leftover; the root itself matches no pattern and stays.
  put(join(dirs.workB, 'work-2', 'file.txt'), 'another run\n')
  // The system temporary directory.
  put(join(dirs.tmp, 'chrono-cfg-1', 'settings.json'), '{}\n')
  put(join(dirs.tmp, 'chrono-judge-1', 'x'), 'j\n')
  put(join(dirs.tmp, 'chrono-oracle-2', 'x'), 'o\n')
  put(join(dirs.tmp, 'chrono-report-1', 'report.json'), '{}\n')
  put(join(dirs.tmp, 'chrono-jscpd-1', 'report', 'jscpd-report.json'), '{}\n')
  put(join(dirs.tmp, 'chronometer-grade', 'g', 'x'), 'g\n')
  put(join(dirs.tmp, 'chronometer-probes', 'p'), 'p\n')
  put(join(dirs.tmp, 'chronometer-mutation', 'work-1', 'tree-1', 'src', 'a.mjs'), 'a planted fault\n')
  put(join(dirs.tmp, 'chronometer-review', 'work-1', 'tree', 'src', 'a.mjs'), 'a blind copy\n')
  put(join(dirs.tmp, 'my-notes', 'todo.txt'), 'keep me too\n')
  return dirs
}

/** Run the cleanup in this process against a fixture; `os.tmpdir()` reads TMPDIR on every call. */
function clean(dirs, args, { listProcesses = () => [], procRoot = join(dirs.base, 'no-proc'), pass = {}, uid } = {}) {
  const out = []
  const err = []
  const saved = process.env.TMPDIR
  process.env.TMPDIR = dirs.tmp
  try {
    const code = cleanMain(args, {
      env: { CHRONOMETER_ROOT: dirs.root, KETTLE_REPO: dirs.kettle, HOME: dirs.base, ...pass },
      log: line => out.push(line),
      warn: line => err.push(line),
      listProcesses,
      procRoot,
      ...(uid === undefined ? {} : { uid }),
    })
    return { code, out: out.join('\n'), err: err.join('\n') }
  } finally {
    if (saved === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = saved
  }
}

const exists = path => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const ME = process.getuid?.() ?? 0

describe('bin/clean.mjs', () => {
  test('a dry run lists every leftover with a size and deletes nothing', () => {
    const dirs = cleanFixture()
    const before = JSON.stringify(readdirSync(dirs.workA).sort())
    const result = clean(dirs, [], { listProcesses: () => assert.fail('a dry run must not read the process list') })
    assert.equal(result.code, 0, result.err)
    for (const path of [join(dirs.workA, 'work-1'), join(dirs.workA, 'work-1.arm'), join(dirs.workA, 'work-abc'), join(dirs.workA, 'chrono-materialized-1'), join(dirs.workA, 'chrono-oracle-1'), join(dirs.workA, 'doctor-1'), join(dirs.workB, 'work-2'), join(dirs.tmp, 'chrono-cfg-1'), join(dirs.tmp, 'chrono-jscpd-1'), join(dirs.tmp, 'chronometer-grade'), join(dirs.tmp, 'chronometer-probes'), join(dirs.tmp, 'chronometer-mutation')]) {
      assert.match(result.out, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${path} is not listed`)
      assert.ok(exists(path), `${path} was deleted by a dry run`)
    }
    assert.match(result.out, /nothing was deleted/)
    assert.match(result.out, /\d+(\.\d)? (B|KiB)\s+\S/)
    assert.ok(!result.out.includes('my-notes'), 'an unmatched name was listed')
    assert.equal(JSON.stringify(readdirSync(dirs.workA).sort()), before)
  })

  test('a dry run spawned as a child deletes nothing, with the process list never read', () => {
    const dirs = cleanFixture()
    const child = spawnSync(process.execPath, [CLEAN], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dirs.base, CHRONOMETER_ROOT: dirs.root, KETTLE_REPO: dirs.kettle, TMPDIR: dirs.tmp },
      cwd: dirs.base,
      encoding: 'utf8',
      timeout: 60_000,
    })
    assert.equal(child.status, 0, child.stderr)
    assert.match(child.stdout, /nothing was deleted/)
    assert.ok(exists(join(dirs.tmp, 'chrono-cfg-1')))
    assert.ok(exists(join(dirs.workA, 'work-1')))
  })

  test('--yes without --state removes the leftovers and keeps results, runs, .cache, probes and strangers', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--yes'])
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    assert.match(result.out, /size not measured \(--yes\)/)
    assert.ok(!/\d (B|KiB|MiB)\s/.test(result.out), `--yes measured a size:\n${result.out}`)
    for (const gone of ['work-1', 'work-1.arm', 'work-abc', 'chrono-materialized-1', 'chrono-oracle-1', 'doctor-1']) assert.ok(!exists(join(dirs.workA, gone)), `${gone} survived`)
    for (const gone of ['chrono-cfg-1', 'chrono-judge-1', 'chrono-oracle-2', 'chrono-report-1', 'chrono-jscpd-1', 'chronometer-grade', 'chronometer-probes', 'chronometer-mutation']) assert.ok(!exists(join(dirs.tmp, gone)), `${gone} survived`)
    assert.ok(exists(join(dirs.workA, 'my-notes', 'todo.txt')), 'my-notes in the work root was removed')
    assert.ok(exists(join(dirs.tmp, 'my-notes', 'todo.txt')), 'my-notes in TMPDIR was removed')
    for (const kept of ['results/runs.jsonl', 'runs/s1/T1/arm/1/judge.json', '.cache/kettle/T1/hidden/x.test.mjs', 'probes/phase-0/out.json', 'probes/builtin-skills.json', 'probes/README.md', 'phases/a.json']) {
      assert.ok(exists(join(dirs.root, kept)), `${kept} was removed without --state`)
    }
  })

  test('a work-abc symlink into a kettle checkout loses only the link', () => {
    const dirs = cleanFixture()
    const readme = readFileSync(join(dirs.kettle, 'README.md'))
    const source = readFileSync(join(dirs.kettle, 'src', 'index.mjs'))
    const result = clean(dirs, ['--yes'])
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    assert.ok(!exists(join(dirs.workA, 'work-abc')), 'the link survived')
    assert.ok(lstatSync(dirs.kettle).isDirectory(), 'the checkout is gone')
    assert.deepEqual(readFileSync(join(dirs.kettle, 'README.md')), readme)
    assert.deepEqual(readFileSync(join(dirs.kettle, 'src', 'index.mjs')), source)
    assert.deepEqual(readdirSync(dirs.kettle).sort(), ['README.md', 'src'])
    assert.match(result.out, /removed .*work-abc/)
  })

  test('a work root emptied of its leftovers stays, as do a work root holding a stranger and the temporary directory', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--yes'])
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    assert.ok(lstatSync(dirs.workB).isDirectory(), 'the emptied work root was removed, though its name matches no pattern')
    assert.deepEqual(readdirSync(dirs.workB), [])
    assert.ok(!result.out.split('\n').includes(`removed ${realpathSync(dirs.workB)}`), 'the work root itself was removed')
    assert.ok(exists(dirs.workA), 'a work root holding my-notes was removed')
    assert.ok(exists(dirs.tmp), 'the system temporary directory was removed')
  })

  test('--state --yes also removes .cache, runs, results and probe outputs, never phases or the probe README', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--state', '--yes'])
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    for (const gone of ['results', 'runs', '.cache', 'probes/phase-0', 'probes/builtin-skills.json']) assert.ok(!exists(join(dirs.root, gone)), `${gone} survived --state --yes`)
    for (const kept of ['phases/a.json', 'phases/b.json', 'probes/README.md', 'package.json', 'bin/clean.mjs']) assert.ok(exists(join(dirs.root, kept)), `${kept} was removed`)
    assert.ok(exists(dirs.root), 'the harness root was removed')
  })

  test('--state without --yes lists the state with sizes and removes none', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--state'])
    assert.equal(result.code, 0, result.err)
    for (const listed of ['results', 'runs', '.cache', join('probes', 'phase-0'), join('probes', 'builtin-skills.json')]) {
      assert.ok(result.out.includes(join(realpathSync(dirs.root), listed)), `${listed} is not listed`)
      assert.ok(exists(join(dirs.root, listed)))
    }
    assert.match(result.out, /nothing was deleted/)
  })

  test('a running bin/run.mjs of this user blocks deletion and exits 1', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--yes'], { listProcesses: () => [{ uid: ME, args: `node ${REPO}/bin/run.mjs phases/plan-mode-smoke.json` }] })
    assert.equal(result.code, 1)
    assert.match(result.err, /nothing was deleted/)
    assert.match(result.err, /bin\/run\.mjs is running/)
    assert.ok(exists(join(dirs.workA, 'work-1')) && exists(join(dirs.tmp, 'chrono-cfg-1')), 'something was deleted while a run was live')
  })

  // runner-lifecycle: A live mutation measurement blocks deletion
  test('a running bin/mutation.mjs of this user blocks deletion: its trees and the runs it reads and writes stay', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--state', '--yes'], { listProcesses: () => [{ uid: ME, args: 'node bin/mutation.mjs fair-tasks' }] })
    assert.equal(result.code, 1, `${result.out}\n${result.err}`)
    assert.match(result.err, /nothing was deleted: bin\/mutation\.mjs is running/)
    for (const kept of [join(dirs.tmp, 'chronometer-mutation', 'work-1', 'tree-1', 'src', 'a.mjs'), join(dirs.workA, 'work-1', 'file.txt'), join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'judge.json')]) {
      assert.ok(exists(kept), `${kept} was deleted while bin/mutation.mjs ran`)
    }
  })

  // runner-lifecycle: Scratch of an interrupted mutation measurement is removed
  test('the scratch that an interrupted bin/mutation.mjs left under the temporary directory is listed with a size, then removed whole', () => {
    const dirs = cleanFixture()
    const left = join(realpathSync(dirs.tmp), 'chronometer-mutation')
    const listed = clean(dirs, [])
    assert.equal(listed.code, 0, listed.err)
    const line = listed.out.split('\n').find(text => text.endsWith(left))
    assert.ok(line, `${left} is not listed:\n${listed.out}`)
    assert.match(line, /^\s*\d+(\.\d)? (B|KiB)\s/)
    assert.ok(exists(left), 'a dry run deleted it')
    const removed = clean(dirs, ['--yes'])
    assert.equal(removed.code, 0, `${removed.out}\n${removed.err}`)
    assert.ok(removed.out.split('\n').includes(`removed ${left}`), removed.out)
    assert.ok(!exists(left), 'chronometer-mutation survived')
    assert.ok(exists(join(dirs.tmp, 'my-notes', 'todo.txt')), 'a stranger was removed with it')
  })

  // runner-lifecycle: A live review blocks deletion
  test('a running bin/review.mjs of this user blocks deletion: the directory a paid call reads, the stored reviews and the checklists stay', () => {
    const dirs = cleanFixture()
    put(join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'review.json'), '{}\n')
    put(join(dirs.root, '.cache', 'review', 'checklists', 'T1.json'), '{}\n')
    const result = clean(dirs, ['--state', '--yes'], { listProcesses: () => [{ uid: ME, args: 'node bin/review.mjs spec-backed --ceiling-usd 50' }] })
    assert.equal(result.code, 1, `${result.out}\n${result.err}`)
    assert.match(result.err, /nothing was deleted: bin\/review\.mjs is running/)
    for (const kept of [join(dirs.tmp, 'chronometer-review', 'work-1', 'tree', 'src', 'a.mjs'), join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'review.json'), join(dirs.root, '.cache', 'review', 'checklists', 'T1.json')]) {
      assert.ok(exists(kept), `${kept} was deleted while bin/review.mjs ran`)
    }
  })

  // runner-lifecycle: Scratch of an interrupted review is removed
  test('the scratch that a killed bin/review.mjs left under the temporary directory is listed, then removed whole', () => {
    const dirs = cleanFixture()
    const left = join(realpathSync(dirs.tmp), 'chronometer-review')
    const listed = clean(dirs, [])
    assert.equal(listed.code, 0, listed.err)
    assert.ok(listed.out.split('\n').some(text => text.endsWith(left)), `${left} is not listed:\n${listed.out}`)
    assert.ok(exists(left), 'a dry run deleted it')
    const removed = clean(dirs, ['--yes'])
    assert.equal(removed.code, 0, `${removed.out}\n${removed.err}`)
    assert.ok(removed.out.split('\n').includes(`removed ${left}`), removed.out)
    assert.ok(!exists(left), 'chronometer-review survived')
    assert.ok(exists(join(dirs.tmp, 'my-notes', 'todo.txt')), 'a stranger was removed with it')
  })

  // runner-lifecycle: Scratch of an interrupted pack is removed
  test('the scratch that a killed bin/trial.mjs left under the temporary directory is listed, then removed whole', () => {
    const dirs = cleanFixture()
    put(join(dirs.tmp, 'chronometer-trial', 'work-1', 'tree', 'src', 'a.mjs'), 'a trial tree\n')
    const left = join(realpathSync(dirs.tmp), 'chronometer-trial')
    const listed = clean(dirs, [])
    assert.equal(listed.code, 0, listed.err)
    assert.ok(listed.out.split('\n').some(text => text.endsWith(left)), `${left} is not listed:\n${listed.out}`)
    assert.ok(exists(left), 'a dry run deleted it')
    const removed = clean(dirs, ['--yes'])
    assert.equal(removed.code, 0, `${removed.out}\n${removed.err}`)
    assert.ok(removed.out.split('\n').includes(`removed ${left}`), removed.out)
    assert.ok(!exists(left), 'chronometer-trial survived')
    assert.ok(exists(join(dirs.tmp, 'my-notes', 'todo.txt')), 'a stranger was removed with it')
  })

  // runner-lifecycle: A live grid blocks deletion
  test('a running bin/grid.mjs of this user blocks deletion: its copies, the reviews it reads and the grid stay', () => {
    const dirs = cleanFixture()
    put(join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'review.json'), '{}\n')
    put(join(dirs.root, 'results', 'spec-backed-3', 'grid', 'T1.json'), '{}\n')
    const result = clean(dirs, ['--state', '--yes'], { listProcesses: () => [{ uid: ME, args: 'node bin/grid.mjs spec-backed-3' }] })
    assert.equal(result.code, 1, `${result.out}\n${result.err}`)
    assert.match(result.err, /nothing was deleted: bin\/grid\.mjs is running/)
    for (const kept of [join(dirs.tmp, 'chronometer-review', 'work-1', 'tree', 'src', 'a.mjs'), join(dirs.root, 'runs', 's1', 'T1', 'arm', '1', 'review.json'), join(dirs.root, 'results', 'spec-backed-3', 'grid', 'T1.json')]) {
      assert.ok(exists(kept), `${kept} was deleted while bin/grid.mjs ran`)
    }
  })

  // runner-lifecycle: A live comparison blocks deletion
  test('a running bin/compare.mjs of this user blocks deletion between two of its steps', () => {
    const dirs = cleanFixture()
    put(join(dirs.root, 'results', 'runs.jsonl'), '{}\n')
    const result = clean(dirs, ['--state', '--yes'], { listProcesses: () => [{ uid: ME, args: 'caffeinate -i node bin/compare.mjs spec-backed-4' }] })
    assert.equal(result.code, 1, `${result.out}\n${result.err}`)
    assert.match(result.err, /nothing was deleted: bin\/compare\.mjs is running/)
    assert.ok(exists(join(dirs.root, 'results', 'runs.jsonl')), 'the ledger was deleted while bin/compare.mjs ran')
  })

  // runner-lifecycle: A live trial or card command blocks deletion
  test('a running bin/trial.mjs or bin/cards.mjs of this user blocks deletion and is named', () => {
    for (const [name, args] of [['bin/trial.mjs', 'node bin/trial.mjs grade --target griddle'], ['bin/cards.mjs', 'node bin/cards.mjs draw spec-backed']]) {
      const dirs = cleanFixture()
      const result = clean(dirs, ['--state', '--yes'], { listProcesses: () => [{ uid: ME, args }] })
      assert.equal(result.code, 1, `${name}: ${result.out}\n${result.err}`)
      assert.ok(result.err.includes(`nothing was deleted: ${name} is running`), result.err)
      assert.ok(exists(join(dirs.workA, 'work-1')) && exists(join(dirs.root, 'results', 'runs.jsonl')), name)
    }
  })

  test('every guarded command blocks, and another user\'s process or an unrelated command does not', () => {
    for (const command of ['bin/run.mjs', 'bin/grade.mjs', 'bin/judge.mjs', 'bin/probe.mjs', 'bin/tasks.mjs', 'bin/doctor.mjs', 'bin/targets.mjs', 'bin/mutation.mjs', 'bin/review.mjs', 'targets/kettle/snapshot.mjs']) {
      const dirs = cleanFixture()
      const blocked = clean(dirs, ['--yes'], { listProcesses: () => [{ uid: ME, args: `node /opt/chronometer/${command} x` }] })
      assert.equal(blocked.code, 1, command)
      assert.ok(exists(join(dirs.workA, 'work-1')), command)
    }
    const dirs = cleanFixture()
    const allowed = clean(dirs, ['--yes'], {
      listProcesses: () => [
        { uid: ME + 1, args: 'node /opt/chronometer/bin/run.mjs x' },
        { uid: ME, args: 'node /somewhere/else/bin/runner.mjs' },
        { uid: ME, args: 'vim notes-about-bin-run.mjs.txt' },
      ],
    })
    assert.equal(allowed.code, 0, `${allowed.out}\n${allowed.err}`)
    assert.ok(!exists(join(dirs.workA, 'work-1')))
  })

  test('with ps absent, a /proc entry for bin/run.mjs blocks deletion too', () => {
    const dirs = cleanFixture()
    const proc = join(dirs.base, 'proc')
    put(join(proc, '4242', 'status'), `Name:\tnode\nUid:\t${ME}\t${ME}\t${ME}\t${ME}\n`)
    put(join(proc, '4242', 'cmdline'), `node\0${REPO}/bin/run.mjs\0phases/plan-mode-smoke.json\0`)
    put(join(proc, '4243', 'status'), `Name:\tzsh\nUid:\t${ME}\t${ME}\t${ME}\t${ME}\n`)
    put(join(proc, '4243', 'cmdline'), 'zsh\0')
    const result = clean(dirs, ['--yes'], { listProcesses: () => null, procRoot: proc })
    assert.equal(result.code, 1)
    assert.match(result.err, /bin\/run\.mjs is running/)
    assert.ok(exists(join(dirs.workA, 'work-1')), 'something was deleted while /proc shows a live run')
  })

  test('with ps absent, a /proc without a harness command lets deletion go ahead', () => {
    const dirs = cleanFixture()
    const proc = join(dirs.base, 'proc')
    put(join(proc, '4243', 'status'), `Name:\tzsh\nUid:\t${ME}\t${ME}\t${ME}\t${ME}\n`)
    put(join(proc, '4243', 'cmdline'), 'zsh\0')
    const result = clean(dirs, ['--yes'], { listProcesses: () => null, procRoot: proc })
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    assert.ok(!exists(join(dirs.workA, 'work-1')))
  })

  test('with neither ps nor /proc readable, deletion is refused as unobserved', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, ['--yes'], { listProcesses: () => null, procRoot: join(dirs.base, 'no-such-proc') })
    assert.equal(result.code, 1)
    assert.match(result.err, /nothing was deleted/)
    assert.match(result.err, /unobserved/)
    assert.ok(exists(join(dirs.workA, 'work-1')) && exists(join(dirs.tmp, 'chrono-cfg-1')))
  })

  test('a candidate inside the kettle checkout is refused, not removed', () => {
    const dirs = cleanFixture()
    // A work root that is the kettle checkout itself: its work-* entry sits in a protected root.
    put(join(dirs.kettle, 'work-inside', 'file.txt'), 'kettle-owned\n')
    put(join(dirs.root, 'phases', 'd.json'), JSON.stringify({ id: 'd', workRoot: dirs.kettle }))
    const result = clean(dirs, ['--yes', 'd'])
    assert.equal(result.code, 1)
    assert.match(result.err, /refused .*work-inside/)
    assert.ok(exists(join(dirs.kettle, 'work-inside', 'file.txt')), 'a file in the kettle checkout was removed')
  })

  test('a phase argument lists only that phase\'s work root plus the system temporary directory', () => {
    const dirs = cleanFixture()
    const one = clean(dirs, ['a'])
    assert.equal(one.code, 0, one.err)
    assert.match(one.out, new RegExp(`work roots: ${dirs.workA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`))
    assert.ok(!one.out.includes(dirs.workB), 'another phase\'s work root was listed')
    assert.ok(one.out.includes(join(dirs.tmp, 'chrono-cfg-1')))
    assert.ok(!one.out.includes('work-2'), 'a leftover of another phase\'s work root was listed')
    const asFile = clean(dirs, [join(dirs.root, 'phases', 'a.json')])
    assert.equal(asFile.out, one.out)
  })

  test('no phase lists every distinct work root once', () => {
    const dirs = cleanFixture()
    const result = clean(dirs, [])
    const line = result.out.split('\n').find(text => text.startsWith('work roots:'))
    assert.ok(line, result.out)
    const roots = line.slice('work roots: '.length).split(';')[0].split(', ')
    assert.deepEqual(roots.sort(), [dirs.workA, dirs.workB].sort())
  })

  test('the shipped phases share one work root, listed once', () => {
    const dirs = cleanFixture()
    // The real harness root, a dry run only (no --yes), with TMPDIR pointing at the fixture.
    const result = clean(dirs, [], { pass: { CHRONOMETER_ROOT: REPO } })
    assert.equal(result.code, 0, result.err)
    const line = result.out.split('\n').find(text => text.startsWith('work roots:'))
    const roots = line.slice('work roots: '.length).split(';')[0].split(', ')
    assert.equal(new Set(roots).size, roots.length, `a work root is listed twice: ${roots.join(', ')}`)
    assert.ok(roots.length >= 1 && !roots.includes('none in scope'))
  })

  test('--state refuses a harness root that is not a chronometer checkout, and keeps its .cache', () => {
    const dirs = cleanFixture()
    const shapes = {
      bare: () => {},
      'other package': root => put(join(root, 'package.json'), JSON.stringify({ name: 'not-chronometer' })),
      'torn package.json': root => put(join(root, 'package.json'), '{"name":'),
      'no bin/clean.mjs': root => put(join(root, 'package.json'), JSON.stringify({ name: 'chronometer' })),
    }
    for (const [label, shape] of Object.entries(shapes)) {
      const fake = fresh('not-a-harness')
      put(join(fake, '.cache', 'keep.txt'), 'not the harness cache\n')
      put(join(fake, 'runs', 'keep.txt'), 'kept\n')
      shape(fake)
      for (const args of [['--state', '--yes'], ['--state']]) {
        const result = clean(dirs, args, { pass: { CHRONOMETER_ROOT: fake } })
        assert.equal(result.code, 2, `${label} ${args.join(' ')}: ${result.out}\n${result.err}`)
        assert.match(result.err, /refusing --state: .* is not a chronometer checkout/, label)
        assert.equal(result.out, '', `${label}: something was listed`)
        assert.ok(exists(join(fake, '.cache', 'keep.txt')) && exists(join(fake, 'runs', 'keep.txt')), `${label}: state under a non-harness root was removed`)
      }
    }
    assert.ok(exists(join(dirs.tmp, 'chrono-cfg-1')), 'a refused --state run deleted scratch')
  })

  test('a work root that is a symlink is refused whole: exit 1, and nothing under its target goes', () => {
    const dirs = cleanFixture()
    const target = join(dirs.base, 'someone-else')
    put(join(target, 'work-x', 'file.txt'), 'not the harness\n')
    const linked = join(dirs.base, 'linked-work-root')
    symlinkSync(target, linked)
    put(join(dirs.root, 'phases', 'l.json'), JSON.stringify({ id: 'l', workRoot: linked }))
    const result = clean(dirs, ['--yes', 'l'])
    assert.equal(result.code, 1, `${result.out}\n${result.err}`)
    assert.match(result.err, /refused work root .*linked-work-root: it is a symlink/)
    assert.ok(exists(join(target, 'work-x', 'file.txt')), 'work-x behind the linked root was removed')
    assert.ok(!result.out.includes('work-x'), 'an entry behind the linked root was listed')
    assert.ok(!exists(join(dirs.tmp, 'chrono-cfg-1')), 'the temporary directory scan should still run')
  })

  test('a work root another user owns is refused, and a missing one holds nothing', () => {
    const dirs = cleanFixture()
    const other = clean(dirs, ['--yes', 'a'], { uid: ME + 1 })
    assert.equal(other.code, 1, `${other.out}\n${other.err}`)
    assert.match(other.err, new RegExp(`refused work root .*: it is owned by uid ${ME}, not by this user \\(uid ${ME + 1}\\)`))
    assert.ok(exists(join(dirs.workA, 'work-1')), 'an entry under another user\'s work root was removed')
    put(join(dirs.root, 'phases', 'm.json'), JSON.stringify({ id: 'm', workRoot: join(dirs.base, 'never-made') }))
    const missing = clean(dirs, ['m'])
    assert.equal(missing.code, 0, `${missing.out}\n${missing.err}`)
    assert.ok(!missing.err.includes('refused'), missing.err)
    assert.ok(!exists(join(dirs.base, 'never-made')))
  })

  test('another user\'s temporary entries are listed as not yours and skipped, not FAILED, and exit 0', () => {
    const dirs = cleanFixture()
    put(join(dirs.root, 'phases', 'm.json'), JSON.stringify({ id: 'm', workRoot: join(dirs.base, 'never-made') }))
    const result = clean(dirs, ['--yes', 'm'], { uid: ME + 1, listProcesses: () => assert.fail('nothing of this user is left to delete') })
    assert.equal(result.code, 0, `${result.out}\n${result.err}`)
    for (const name of ['chrono-cfg-1', 'chrono-judge-1', 'chrono-jscpd-1', 'chronometer-grade']) {
      assert.match(result.out, new RegExp(`not yours, skipped .*${name} \\(owned by uid ${ME}\\)`), name)
      assert.ok(exists(join(dirs.tmp, name)), `${name} of another user was removed`)
    }
    assert.ok(!/FAILED/.test(result.err), result.err)
  })

  test('a hard-linked file is counted once, within one tree and across trees sharing a count', () => {
    const base = fresh('links')
    const one = join(base, 'one')
    const two = join(base, 'two')
    put(join(one, 'a'), 'x'.repeat(4096))
    linkSync(join(one, 'a'), join(one, 'b'))
    mkdirSync(two)
    linkSync(join(one, 'a'), join(two, 'c'))
    const own = path => lstatSync(path).size
    assert.equal(sizeOf(one), own(one) + 4096, 'two links inside one tree were counted twice')
    assert.equal(sizeOf(two), own(two) + 4096)
    const counted = new Set()
    assert.equal(sizeOf(one, counted), own(one) + 4096)
    assert.equal(sizeOf(two, counted), own(two), 'a file already counted under another tree was counted again')
    assert.equal(sizeOf(join(base, 'no-such-tree'), counted), null)
  })

  test('an unknown phase exits 2 and names it; an unknown option exits 2 with the usage line', () => {
    const dirs = cleanFixture()
    const missing = clean(dirs, ['no-such-phase'])
    assert.equal(missing.code, 2)
    assert.match(missing.err, /no-such-phase/)
    const bad = clean(dirs, ['--force'])
    assert.equal(bad.code, 2)
    assert.match(bad.err, /usage: node bin\/clean\.mjs/)
    assert.ok(exists(join(dirs.workA, 'work-1')))
  })
})
