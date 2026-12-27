// What renderReport says about the living specs (change withhold-living-specs, eval-report: Unequal
// inputs are named; Unequal inputs label every caption; Rows of one group change no caption; Known
// confounds in the header; design §8).
//
// The rows are written here with the `livingSpecs` record that the driver writes: `{ state, dirs }`,
// or null. A caption is a line that begins with `**` and is followed by an empty line and a table.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { CONFOUNDS, renderReport } from '../bin/report.mjs'

const TASK = 'griddle-7-2'
const DIRS = ['openspec/specs', 'openspec/changes/archive']
/** In the report's own arm order. */
const ARMS = ['interlock', 'vibe', 'plan-mode', 'openspec']
const KEPT = ['interlock', 'openspec']

const BOTH_LINE =
  "Inputs: unequal. On `griddle-7-2`, `interlock` and `openspec` started with the target's living specs (`openspec/specs/` and `openspec/changes/archive/`) and `vibe` and `plan-mode` started without them. A difference between an arm of one group and an arm of the other is the workflow and the specs together; two arms of the same group had the same inputs."
const WITHHELD_LINE =
  "Inputs: without living specs. On `griddle-7-2`, no arm that has a row started with the target's living specs (`openspec/specs/` and `openspec/changes/archive/`)."
const REPLACED_CONFOUND =
  "The griddle snapshots keep the repository's own instruction file, which was written for spec-first work and names commands of the `interlock` and `openspec` arms. A session note tells every arm that its workflow section does not apply, and a second note tells an arm that started without the living specs that they are not in its copy. One test of the repository compares its code with a file of the living specs and is skipped when that file is absent, so it can fail only for an arm that has the file."

const QUALITY_COMPARISONS = ['Quality comparisons against vibe', 'Quality differences of the pairs without vibe (described, not tested)']

// --- fixtures ----------------------------------------------------------------------------------------

const qualityOf = (k, rep) => ({
  'change-complexity': { status: 'pass', addedCodeLines: 100 + 10 * k + rep, erosion: 0.2 + 0.01 * k * rep, absent: {} },
  'change-duplication': { status: 'pass', share: 0.05 + 0.005 * k * rep, absent: {} }
})

const stateFor = arm => ({ state: KEPT.includes(arm) ? 'kept' : 'withheld', dirs: DIRS })

/** Two repetitions of every arm on one task. `record(arm)` gives a row's `livingSpecs`; undefined leaves the field out. */
function ledger({ task = TASK, record = stateFor, quality = true } = {}) {
  return ARMS.flatMap((arm, k) =>
    [1, 2].map(rep => {
      const livingSpecs = record(arm)
      return {
        runId: `${task}-${arm}-${rep}`,
        phase: 'p',
        task,
        arm,
        rep,
        status: 'ok',
        reason: null,
        hidden: { passed: 4 + k + rep, total: 10, pass: false },
        cost: { usd: 1 + 0.5 * k + 0.1 * rep },
        wallMs: 60000,
        tokens: { input: 100, output: 50, cacheRead: 1000, cacheCreation5m: 10, cacheCreation1h: 0 },
        gateHits: 0,
        repeats: 0,
        outOfScopeLines: 0,
        artifactBytes: 0,
        toolCalls: { Read: 4 },
        subagents: 0,
        permissionDenials: 0,
        criteria: { integrity: 'pass', autonomy: 'pass' },
        static: [{ tool: 'eslint', version: '10.12.0', base: 5, head: 5 + k, delta: k }],
        ...(quality ? { quality: qualityOf(k, rep) } : {}),
        ...(livingSpecs === undefined ? {} : { livingSpecs })
      }
    })
  )
}

const without = rows => rows.map(({ livingSpecs, ...row }) => row)

const COMPLETE = { id: 'p', repetitions: 2, focusArm: 'interlock' }
const PARTIAL = { ...COMPLETE, partial: { completed: 6, planned: 8 } }
const SMOKE = { ...COMPLETE, smoke: true }
const PARTIAL_LABEL = 'partial: ceiling reached after 6 of 8 runs'

const render = (rows, phase = COMPLETE) => renderReport({ rows, phase, seed: 7 })

// --- reading the markdown ----------------------------------------------------------------------------

function captions(markdown) {
  const lines = markdown.split('\n')
  const found = lines.filter((line, i) => line.startsWith('**') && lines[i + 1] === '' && lines[i + 2]?.startsWith('|'))
  assert.ok(found.length >= 3, 'the report has several captioned tables')
  return found
}

const captionOf = (markdown, title) => {
  const found = captions(markdown).find(line => line.startsWith(`**${title}**`))
  assert.ok(found, `a table captioned "${title}"`)
  return found
}

/** Everything above the first section. */
const header = markdown => markdown.slice(0, markdown.search(/^## /m))
const headerLines = markdown => header(markdown).split('\n')
const inputsLines = markdown => headerLines(markdown).filter(line => line.startsWith('Inputs:'))
const statusLines = markdown => headerLines(markdown).filter(line => line.startsWith('Status:') || line.includes('excluded from any cross-phase trend'))

function assertReplacedConfound(markdown) {
  const lines = headerLines(markdown)
  for (const confound of [CONFOUNDS[0], CONFOUNDS[1], REPLACED_CONFOUND]) assert.ok(lines.includes(`- ${confound}`), `the confound: ${confound}`)
  assert.ok(!lines.includes(`- ${CONFOUNDS[2]}`), 'the third confound is replaced')
  assert.doesNotMatch(header(markdown), /griddle snapshots keep the repository's living/)
}

function assertAllEndWith(markdown, ending) {
  for (const caption of captions(markdown)) assert.ok(caption.endsWith(ending), `${caption} ends with ${ending}`)
}

// --- both states -------------------------------------------------------------------------------------

describe('report: rows of both states', () => {
  it('names the unequal inputs and labels every caption of a complete phase', () => {
    const { markdown } = render(ledger())
    assert.deepEqual(inputsLines(markdown), [BOTH_LINE])
    assert.ok(header(markdown).indexOf(BOTH_LINE) > header(markdown).indexOf('Status:'))
    assert.ok(header(markdown).indexOf(BOTH_LINE) < header(markdown).indexOf('Seed:'))
    assertAllEndWith(markdown, '(unequal inputs)')
    assert.deepEqual(statusLines(markdown), ['Status: complete'])
    assert.doesNotMatch(markdown, /A partial phase is excluded/)
    assertReplacedConfound(markdown)
  })

  it('puts the label after the partial label and leaves the status lines alone', () => {
    const { markdown } = render(ledger(), PARTIAL)
    assertAllEndWith(markdown, `(${PARTIAL_LABEL}; unequal inputs)`)
    assert.deepEqual(statusLines(markdown), statusLines(render(without(ledger()), PARTIAL).markdown))
  })

  it('puts the label after the smoke label and leaves the status lines alone', () => {
    const { markdown } = render(ledger(), SMOKE)
    assertAllEndWith(markdown, '(smoke; unequal inputs)')
    assert.deepEqual(statusLines(markdown), statusLines(render(without(ledger()), SMOKE).markdown))
  })

  for (const [name, phase, prefix] of [
    ['complete', COMPLETE, ''],
    ['partial', PARTIAL, `${PARTIAL_LABEL}; `]
  ]) {
    it(`keeps "chosen afterwards" last on the quality comparisons of a ${name} phase`, () => {
      const { markdown } = render(ledger({ quality: false }), phase)
      for (const title of QUALITY_COMPARISONS) {
        const caption = captionOf(markdown, title)
        assert.ok(caption.endsWith(`(${prefix}unequal inputs; chosen afterwards)`), caption)
      }
      for (const caption of captions(markdown)) {
        if (QUALITY_COMPARISONS.some(title => caption.startsWith(`**${title}**`))) continue
        assert.ok(caption.endsWith('unequal inputs)'), caption)
      }
    })
  }

  it('names only the task that records a state', () => {
    const rows = [...ledger({ task: 'T1', record: () => null }), ...ledger()]
    assert.deepEqual(inputsLines(render(rows).markdown), [BOTH_LINE])
  })

  it('reads the rows and not the phase file', () => {
    const keyed = render(ledger(), { ...COMPLETE, livingSpecsFor: KEPT })
    const plain = render(ledger())
    assert.deepEqual(keyed, plain)
    assert.deepEqual(inputsLines(plain.markdown), [BOTH_LINE])
  })
})

// --- one group ---------------------------------------------------------------------------------------

describe('report: rows of one group', () => {
  it('says that no arm started with the living specs and labels no caption', () => {
    const { markdown } = render(ledger({ record: () => ({ state: 'withheld', dirs: DIRS }) }))
    assert.deepEqual(inputsLines(markdown), [WITHHELD_LINE])
    assert.doesNotMatch(inputsLines(markdown)[0], /equal/)
    for (const caption of captions(markdown)) assert.ok(!caption.includes('unequal inputs'), caption)
    assertReplacedConfound(markdown)
  })

  // Guard: passes before the change too.
  for (const [name, record] of [
    ['kept by every arm', () => ({ state: 'kept', dirs: DIRS })],
    ['null on every row', () => null],
    ['absent from every row', () => undefined]
  ]) {
    it(`prints what it printed before when the record is ${name}`, () => {
      const rows = ledger({ record })
      for (const phase of [COMPLETE, PARTIAL, SMOKE]) assert.deepEqual(render(rows, phase), render(without(rows), phase))
    })
  }
})
