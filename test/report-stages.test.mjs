// Task 3.4 (three-way-comparison): the per-stage table and the smoke list of stages per run
// (eval-report: "Per-stage table", "A smoke report lists stages per run", "Stage cost", "Stage time
// and turns"; design D21, D26).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderReport, stagesOf, STAGE_NOTE } from '../bin/report.mjs'

const claude = (index, stage, costUsd, numTurns, wallMs, resume = 'none') => ({ index, kind: 'claude', ...(stage ? { stage } : {}), resume, costUsd, numTurns, ...(wallMs === undefined ? {} : { wallMs }) })
const shell = (index, stage, transcriptCostUsd, wallMs) => ({ index, kind: 'shell', ...(stage ? { stage } : {}), transcriptCostUsd, turns: { status: 'n/a' }, ...(wallMs === undefined ? {} : { wallMs }) })

function row(arm, task, rep, steps, extra = {}) {
  return {
    runId: `${task}-${arm}-${rep}`,
    phase: 'p',
    task,
    arm,
    rep,
    status: 'ok',
    reason: null,
    hidden: { passed: 10, total: 10, pass: true },
    cost: { usd: 1 },
    wallMs: 60000,
    tokens: { input: 1, output: 1, cacheRead: 1, cacheCreation5m: 1, cacheCreation1h: 0 },
    gateHits: 0,
    repeats: 0,
    outOfScopeLines: 0,
    artifactBytes: 0,
    toolCalls: {},
    subagents: 0,
    permissionDenials: 0,
    criteria: { integrity: 'pass', 'workflow-complete': 'n/a', autonomy: 'pass' },
    static: [],
    steps,
    ...extra
  }
}

const stagesOfSteps = steps => stagesOf({ steps })
const cost = stage => stage.cost.value

test('a resumed step costs the difference of the envelopes', () => {
  const stages = stagesOfSteps([claude(1, 'plan', 0.3, 5, 1000), claude(2, 'implement', 0.75, 9, 2000, 'last')])
  assert.deepEqual(stages.map(cost).map(v => Number(v.toFixed(2))), [0.3, 0.45])
})

test('a new session is not a difference', () => {
  const stages = stagesOfSteps([claude(1, 'explore', 0.4, 1, 1), claude(2, 'propose', 1.0, 1, 1, 'last'), claude(3, 'apply', 2.1, 1, 1, 'none')])
  assert.deepEqual(stages.map(cost).map(v => Number(v.toFixed(2))), [0.4, 0.6, 2.1])
})

test('a shell stage takes its cost from the transcripts and has no turns', () => {
  const [stage] = stagesOfSteps([shell(1, 'ship', 6.2, 31 * 60_000)])
  assert.equal(cost(stage), 6.2)
  assert.equal(stage.time.value, 31 * 60_000)
  assert.equal(stage.turns.na, true)
})

test('a missing envelope cost is unobserved for it and for the step that resumes it', () => {
  const stages = stagesOfSteps([claude(1, 'a', null, 1, 1), claude(2, 'b', 0.8, 1, 1, 'last')])
  assert.equal(stages[0].cost.value, null)
  assert.match(stages[0].cost.reason, /no envelope cost/)
  assert.equal(stages[1].cost.value, null)
  assert.match(stages[1].cost.reason, /resumes.*no envelope cost/)
})

test('a shell step between does not change what is subtracted', () => {
  const stages = stagesOfSteps([claude(1, 'a', 0.5, 1, 1), shell(2, 'b', 3.0, 1), claude(3, 'c', 0.8, 1, 1, 'last')])
  assert.deepEqual(stages.map(cost).map(v => Number(v.toFixed(2))), [0.5, 3, 0.3])
})

test('a resumed envelope below the one it resumes is unobserved and the reason gives both figures', () => {
  const stages = stagesOfSteps([claude(1, 'a', 0.9, 1, 1), claude(2, 'b', 0.4, 1, 1, 'last')])
  assert.equal(stages[1].cost.value, null)
  assert.match(stages[1].cost.reason, /0\.4/)
  assert.match(stages[1].cost.reason, /0\.9/)
})

test('a row written before wall clocks were recorded has unobserved time and a worked-out cost', () => {
  const [stage] = stagesOfSteps([claude(1, 'implement', 0.5, 4)])
  assert.equal(stage.time.value, null)
  assert.match(stage.time.reason, /no wall-clock time/)
  assert.equal(stage.cost.value, 0.5)
})

test('a row without stage names shows step 1, step 2', () => {
  const stages = stagesOfSteps([claude(1, null, 0.1, 1, 1), claude(2, null, 0.3, 1, 1, 'last')])
  assert.deepEqual(stages.map(s => s.name), ['step 1', 'step 2'])
})

test('medians and maxima count scored runs only', () => {
  const rows = [1, 2, 3].map(rep => row('plan-mode', 'T1', rep, [claude(1, 'plan', 0.1 * rep, 2 * rep, rep * 1000), claude(2, 'implement', 0.1 * rep + 0.5, 3, 1000, 'last')]))
  rows.push(row('plan-mode', 'T1', 4, [claude(1, 'plan', 9, 99, 99000)], { status: 'capped', reason: 'budget' }))
  const { markdown, data } = renderReport({ rows, phase: { id: 'p', repetitions: 4 } })
  const plan = data.stages.find(s => s.stage === 'plan')
  assert.equal(plan.runs, 3)
  assert.equal(plan.cost.median, 0.2)
  assert.equal(plan.cost.max, 0.30000000000000004)
  assert.equal(plan.turns.max, 6)
  assert.match(markdown, /\*\*Stages per arm/)
  assert.ok(markdown.includes(STAGE_NOTE))
  const implement = data.stages.find(s => s.stage === 'implement')
  assert.equal(Number(implement.cost.median.toFixed(2)), 0.5)
})

test('a shell stage in the table has n/a turns, and unobserved figures are explained', () => {
  const rows = [row('interlock', 'T1', 1, [claude(1, 'spec', 1, 3, 1000), shell(2, 'ship', 6.2, 31 * 60_000)])]
  rows.push(row('interlock', 'T1', 2, [claude(1, 'spec', 1, 3), shell(2, 'ship', 6.2, 31 * 60_000)]))
  const { markdown } = renderReport({ rows, phase: { id: 'p', repetitions: 2 } })
  assert.match(markdown, /\| interlock \| ship \| 2 \| 6\.200 \/ 6\.200 \| 1860\.0 \/ 1860\.0 \| n\/a \|/)
  assert.match(markdown, /interlock spec: 1 run left out of the time: the step records no wall-clock time\./)
})

test('a smoke report lists one row per run and stage, a capped run included', () => {
  const rows = [
    row('vibe', 'T1', 1, [claude(1, 'implement', 0.5, 4, 2000)]),
    row('interlock', 'T1', 1, [claude(1, 'spec', 1, 3, 1000), claude(2, 'resolve', 1.2, 2, 500, 'last'), shell(3, 'ship', 4, 9000)], { status: 'capped', reason: 'step budget' }),
    row('openspec', 'T1', 1, [])
  ]
  const { markdown } = renderReport({ rows, phase: { id: 'three-way-smoke', smoke: true, repetitions: 1 } })
  assert.match(markdown, /\*\*Stages per run\*\* \(smoke\)/)
  assert.match(markdown, /\| T1-interlock-1 \| interlock \| ship \| capped \| 4\.000 \| 9\.0 \| n\/a \|/)
  assert.match(markdown, /\| T1-interlock-1 \| interlock \| resolve \| capped \| 0\.200 \| 0\.5 \| 2 \|/)
  assert.match(markdown, /\| T1-vibe-1 \| vibe \| implement \| ok \| 0\.500 \| 2\.0 \| 4 \|/)
  assert.doesNotMatch(markdown, /T1-openspec-1 \| openspec \|.*implement/)
  assert.doesNotMatch(markdown, /sign-flip/i)
  assert.ok(markdown.includes(STAGE_NOTE))
})

test('four arms and nine tasks render twice to byte-identical output holding both new tables', () => {
  const rows = []
  const shapes = {
    vibe: rep => [claude(1, 'implement', 0.5 + rep / 10, 5, 1000 * rep)],
    'plan-mode': rep => [claude(1, 'plan', 0.3, 4, 900), claude(2, 'implement', 0.75 + rep / 10, 8, 1100 * rep, 'last')],
    openspec: rep => [claude(1, 'explore', 0.4, 3, 800), claude(2, 'propose', 1.0, 4, 900, 'last'), claude(3, 'apply', 2.1 + rep, 20, 5000)],
    interlock: rep => [claude(1, 'spec', 1, 6, 4000), claude(2, 'resolve', 1.1, 2, 700, 'last'), shell(3, 'ship', 6.2 + rep, 31 * 60_000)]
  }
  for (let t = 1; t <= 9; t++) {
    for (const arm of Object.keys(shapes)) {
      for (const rep of [1, 2, 3]) rows.push(row(arm, `T${t}`, rep, shapes[arm](rep), { hidden: { passed: t % 2 ? 10 : 9, total: 10, pass: t % 2 === 1 } }))
    }
  }
  const phase = { id: 'three-way', repetitions: 3 }
  const first = renderReport({ rows, phase, seed: 7 })
  const second = renderReport({ rows, phase, seed: 7 })
  assert.equal(first.markdown, second.markdown)
  assert.match(first.markdown, /\*\*Sign-flip comparisons of every pair\*\*/)
  assert.match(first.markdown, /\*\*Stages per arm/)
  assert.equal(first.data.stages.length, 1 + 2 + 3 + 3)
  assert.deepEqual(first.data.stages.map(s => `${s.arm}/${s.stage}`).slice(0, 3), ['interlock/spec', 'interlock/resolve', 'interlock/ship'])
})
