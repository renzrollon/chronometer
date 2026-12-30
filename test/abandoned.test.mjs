// Runs without a ledger row (specs: run-driver "Abandoned runs", eval-report "Abandoned runs"), and what
// the report does with a judge call that gave no scores and with the subagent count of an older row.

import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { abandonedRuns, abandonedSpend, writeAbandoned, writeStarted } from '../lib/abandoned.mjs'
import { groupGap } from '../bin/judge.mjs'
import { renderReport } from '../bin/report.mjs'
import { DIMENSIONS } from '../judge/rubric.mjs'

const runsDir = mkdtempSync(join(tmpdir(), 'chrono-abandoned-'))
after(() => rmSync(runsDir, { recursive: true, force: true }))

const made = (...path) => {
  const dir = join(runsDir, ...path)
  mkdirSync(dir, { recursive: true })
  return dir
}
const step = (dir, n, result) => {
  mkdirSync(join(dir, 'steps', String(n)), { recursive: true })
  if (result) writeFileSync(join(dir, 'steps', String(n), 'result.json'), JSON.stringify(result))
}
const row = extra => ({ phase: 'p', task: 'T1', arm: 'vibe', rep: 1, stamp: 's1', runDir: 'runs/s1/T1/vibe/1', status: 'ok', ...extra })

describe('abandonedRuns', () => {
  made('s1', 'T1', 'vibe', '1')
  // Cut in its third step, by a driver that wrote no record: two steps of one session, whose cost is a running total.
  const old = made('s1', 'T1', 'openspec', '2')
  step(old, 1, { session_id: 'a', total_cost_usd: 1.5 })
  step(old, 2, { session_id: 'a', total_cost_usd: 3.25 })
  step(old, 3, null)
  // A driver start that left nothing but one stopped run: only started.json says whose it is.
  const recorded = made('s2', 'T1', 'interlock', '1')
  writeStarted(recorded, { phase: 'p', task: 'T1', arm: 'interlock', rep: 1, startedAt: 'x' })
  writeAbandoned(recorded, { reason: 'interrupted by SIGINT', spendUsd: 2 })
  const other = made('s3', 'T1', 'vibe', '1')
  writeStarted(other, { phase: 'q', task: 'T1', arm: 'vibe', rep: 1, startedAt: 'x' })
  // Another phase's row names this one, and no row of p has its stamp.
  made('s4', 'T1', 'vibe', '1')

  const rows = [row(), row({ phase: 'q', stamp: 's4', runDir: 'runs/s4/T1/vibe/1' })]
  const found = abandonedRuns({ runsDir, rows, phaseId: 'p' })

  test('names the runs of the phase that have a directory and no row, and no run of another phase', () => {
    assert.deepEqual(found.map(run => run.runDir), ['s1/T1/openspec/2', 's2/T1/interlock/1'])
  })

  test('takes the recorded spend, or the ended steps as a lower bound, each session counted once', () => {
    assert.deepEqual(found.map(run => [run.spendUsd, run.lowerBound]), [[3.25, true], [2, false]])
    assert.equal(abandonedSpend([...found, { spendUsd: null }]), 5.25)
  })

  test('is empty where there is no runs directory', () => {
    assert.deepEqual(abandonedRuns({ runsDir: join(runsDir, 'none'), rows, phaseId: 'p' }), [])
  })

  test('the report names them and says that no table holds them', () => {
    const { markdown } = renderReport({ rows: [row()], phase: { id: 'p', repetitions: 1 }, abandoned: found })
    assert.match(markdown, /Abandoned runs: 2, started and stopped without a row, so in no table: `s1\/T1\/openspec\/2` \(at least \$3\.25; .*\), `s2\/T1\/interlock\/1` \(\$2\.00; interrupted by SIGINT\)\./)
    assert.doesNotMatch(renderReport({ rows: [row()], phase: { id: 'p', repetitions: 1 } }).markdown, /Abandoned/)
  })
})

describe('the subagent count of an older row', () => {
  const median = extra => renderReport({ rows: [row(extra)], phase: { id: 'p', repetitions: 1 } }).data.perArm[0].subagentsMedian

  test('is its Agent calls, because the recorded figure counted heartbeats', () => {
    assert.equal(median({ subagents: 5, toolCalls: { Bash: 36 } }), 0)
    assert.equal(median({ subagents: 25, toolCalls: { Bash: 291, Agent: 19 } }), 19)
  })

  test('is the recorded figure once the row says how it was counted', () => {
    assert.equal(median({ subagents: 2, subagentsBasis: 'messages', toolCalls: { Agent: 3 } }), 2)
  })
})

describe('a judge call without scores', () => {
  const scores = Object.fromEntries(DIMENSIONS.map(dimension => [dimension, { A: 7, B: 6 }]))

  test('groupGap says what an answer lacks', () => {
    assert.equal(groupGap({ status: 'ok', scores, verdicts: { A: 'merge', B: 'merge' } }, DIMENSIONS), null)
    assert.equal(groupGap({ status: 'ok', scores: {}, verdicts: { A: 'merge', B: 'merge' } }, DIMENSIONS), 'no scores for any dimension')
    assert.equal(groupGap({ status: 'ok', scores: { ...scores, qa: undefined }, verdicts: null }, DIMENSIONS), 'no scores for qa; no verdicts')
    assert.equal(groupGap({ status: 'unobserved', reason: 'cut' }, DIMENSIONS), 'cut')
  })

  test('the report says how many calls its tables rest on and which task lost an order', () => {
    const judged = { schema: 'chronometer.judge/2', absolute: {}, pairs: [], calls: [{ task: 'T1', order: 'forward', gap: 'no scores for any dimension' }, { task: 'T1', order: 'reverse', gap: null }] }
    const { markdown } = renderReport({ rows: [row()], phase: { id: 'p', repetitions: 1 }, judged })
    assert.match(markdown, /Group calls that gave every score: 1 of 2\./)
    assert.match(markdown, /\*\*`T1` is incomplete\*\* \(forward: no scores for any dimension\)\. Its scores below come from one presentation order alone/)
  })
})
