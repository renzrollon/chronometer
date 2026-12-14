// Task 1.4 (add-openspec-arm): a phase file's `smoke: true` reaches the report, and the report says
// what the workflow-complete column covers. Runs bin/report.mjs as a command on a fixture root.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { phaseObjectOf } from '../bin/report.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NOTE = /workflow-complete depends on the arm's recipe: an arm that names a task list is judged on every task in it being checked, and any other arm on its evidence files existing\./

function row(arm) {
  return {
    runId: `T1-${arm}-1`,
    phase: 'p-smoke',
    task: 'T1',
    arm,
    rep: 1,
    status: 'ok',
    reason: null,
    hidden: { passed: 10, total: 10, pass: true },
    cost: { usd: 1 },
    wallMs: 60000,
    tokens: { input: 100, output: 50, cacheRead: 1000, cacheCreation5m: 10, cacheCreation1h: 0 },
    gateHits: 0,
    repeats: 0,
    outOfScopeLines: 0,
    artifactBytes: 0,
    toolCalls: { Read: 4 },
    subagents: 0,
    permissionDenials: 0,
    criteria: { integrity: 'pass', 'workflow-complete': 'n/a', autonomy: 'pass' },
    static: []
  }
}

/** Renders the fixture ledger under a phase file with the given extra keys, through the command. */
function render(extra) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'report-smoke-')))
  try {
    const phase = { id: 'p-smoke', repetitions: 1, tasks: ['T1'], arms: ['vibe', 'openspec'], ...extra }
    writeFileSync(join(dir, 'p-smoke.json'), JSON.stringify(phase))
    mkdirSync(join(dir, 'results'), { recursive: true })
    writeFileSync(join(dir, 'results', 'runs.jsonl'), ['vibe', 'openspec'].map(arm => JSON.stringify(row(arm))).join('\n') + '\n')
    const result = spawnSync(
      process.execPath,
      [join(REPO, 'bin', 'report.mjs'), join(dir, 'p-smoke.json'), '--ledger', join(dir, 'results', 'runs.jsonl'), '--runs-dir', join(dir, 'runs'), '--labels', join(dir, 'none.jsonl'), '--out', join(dir, 'out'), '--stdout'],
      { encoding: 'utf8' }
    )
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a phase file with smoke: true gives a smoke report with per-run rows and no headline or sign-flip test', () => {
  const markdown = render({ smoke: true })
  assert.match(markdown, /^Status: smoke\./m)
  assert.match(markdown, /\*\*Per-run rows\*\* \(smoke\)/)
  assert.doesNotMatch(markdown, /## Headline/)
  assert.doesNotMatch(markdown, /sign-flip/i)
})

test('the same ledger under a phase file without the flag gives the headline table', () => {
  const markdown = render({})
  assert.match(markdown, /## Headline/)
  assert.doesNotMatch(markdown, /^Status: smoke/m)
})

test('smoke: "yes" is not a smoke run', () => {
  assert.deepEqual(phaseObjectOf({ id: 'x', repetitions: 1, smoke: 'yes' }), { id: 'x', repetitions: 1 })
  assert.deepEqual(phaseObjectOf({ id: 'x', repetitions: 1, smoke: true }), { id: 'x', repetitions: 1, smoke: true })
  const markdown = render({ smoke: 'yes' })
  assert.match(markdown, /## Headline/)
})

test('the workflow-complete line appears once, under the per-arm table, and not in a smoke report', () => {
  const markdown = render({})
  assert.equal(markdown.match(new RegExp(NOTE.source, 'g')).length, 1)
  const table = markdown.indexOf('**Consistency and process**')
  const line = markdown.search(NOTE)
  const next = markdown.indexOf('## Static deltas by tool version')
  assert.ok(table >= 0 && table < line && line < next, 'the line sits between the per-arm table and the static section')
  const smoke = render({ smoke: true })
  assert.doesNotMatch(smoke, /Consistency and process/)
  assert.doesNotMatch(smoke, NOTE)
})
