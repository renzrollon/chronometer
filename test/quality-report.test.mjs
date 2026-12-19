// The quality section of the report (spec: eval-report "Per-task table", "Per-arm comparison against
// vibe", "Quality measures per task and arm", "Quality comparisons are a family of their own", "Pairs
// without vibe are described, not tested", "The quality section says what it does not show", "Quality
// measures of rows graded before"; design 1, 2, 7; decisions D4, D8, D22).
//
// The rows are written here, one per task and arm, with the `quality` field that the driver writes.
// The regrade cases run bin/report.mjs as a command over run directories with a `grades.json`.
//
// What this file pins:
//
//   markdown            a section whose heading starts `## Quality`, up to the next `## ` heading
//   data.quality = {
//     chosenAfterwards: boolean,           a scored row holds no quality field
//     tests:     [ { arm, against: 'vibe', metric, tasks, droppedPairs, tested, meanDiff, lo, hi, p, minP, pAdjusted, underpowered } ],
//     described: [ { arm, against, metric, tasks, droppedPairs, meanDiff, lo, hi } ],   pairs without vibe, no p-value
//   }
//   metric is `addedCodeLines`, `erosion` or `clonedShare`, read from the row's quality field:
//     quality['change-complexity'].addedCodeLines, quality['change-complexity'].erosion (null when absent),
//     quality['change-duplication'].share (null when absent); an entry `{ status: 'unobserved', reason }` holds none of them.
//   the markdown says `underpowered`, `chosen afterwards` and, with no vibe arm, `no quality test was run`.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadMeasures, QUALITY_NOTE, renderReport } from '../bin/report.mjs'
import { MEASUREMENT_IDS } from '../lib/change-quality.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// --- fixtures ----------------------------------------------------------------------------------------

const complexityEntry = ({ added, erosion }) => ({
  status: 'pass',
  addedLines: added + 12,
  addedCodeLines: added,
  touchedFunctions: 3,
  touchedCodeLines: Math.round(added / 2),
  cyclomatic: { sum: 9, largest: 5, above10: 0, above10AtBase: 0 },
  cognitive: { sum: 6, largest: 4, above15: 0 },
  erosion,
  absent: erosion === null ? { erosion: 'no added complexity' } : {}
})
const duplicationEntry = ({ added, share }) => ({
  status: 'pass',
  addedLines: added + 12,
  clonedAddedLines: share === null ? 0 : Math.round(share * (added + 12)),
  share,
  absent: share === null ? { share: 'no added production line' } : {}
})
const qualityOf = ({ added, erosion, share }) => ({
  'change-complexity': complexityEntry({ added, erosion }),
  'change-duplication': duplicationEntry({ added, share })
})
const NOT_TAKEN = { 'change-complexity': { status: 'unobserved', reason: 'eslint-plugin-sonarjs could not be resolved' }, 'change-duplication': { status: 'unobserved', reason: 'jscpd not found on PATH' } }

function row({ task, arm, rep = 1, passed = 6, cost = 1, quality }) {
  return {
    runId: `${task}-${arm}-${rep}`,
    phase: 'p',
    task,
    arm,
    rep,
    status: 'ok',
    reason: null,
    hidden: { passed, total: 10, pass: passed === 10 },
    cost: { usd: cost },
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
    static: [],
    ...(quality ? { quality } : {})
  }
}

/** The measures of arm `k` (0 for vibe) on task number `i`: every arm above vibe on every measure, by a different amount each task. */
const GRADED = {
  vibe: { k: 0 },
  'plan-mode': { k: 1 },
  openspec: { k: 2 },
  interlock: { k: 3 }
}
const measuresOf = (arm, i) => {
  const { k } = GRADED[arm]
  return { added: 100 + 10 * k + i, erosion: 0.2 + 0.01 * k * (i + 1), share: 0.05 + 0.005 * k * (i + 1) }
}

/** One row per task and arm for `taskCount` tasks. `quality(arm, i)` gives a row's quality field, or nothing. */
function phaseRows({ arms, taskCount, quality = (arm, i) => qualityOf(measuresOf(arm, i)) }) {
  const rows = []
  for (let i = 0; i < taskCount; i += 1) {
    for (const arm of arms) {
      const k = GRADED[arm].k
      rows.push(row({ task: `T${i + 1}`, arm, passed: 4 + k + (i % 2), cost: 1 + 0.5 * k + 0.1 * i, quality: quality(arm, i) }))
    }
  }
  return rows
}

const ALL_ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock']
const PHASE = { id: 'p', repetitions: 1 }
const render = (rows, phase = PHASE) => renderReport({ rows, phase, seed: 7 })

function qualityOfReport(report) {
  const quality = report.data.quality
  if (!quality || typeof quality !== 'object') assert.fail('the report data holds no quality section')
  return quality
}

/** The text of the quality section: from its `## Quality` heading to the next `## ` heading. */
function qualitySection(markdown) {
  const start = markdown.search(/^## Quality/m)
  if (start === -1) assert.fail('the report holds no `## Quality` section')
  const rest = markdown.slice(start + 3)
  const next = rest.search(/^## /m)
  return markdown.slice(start, next === -1 ? markdown.length : start + 3 + next)
}

const METRICS = ['addedCodeLines', 'erosion', 'clonedShare']
const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`)

// --- eval-report: Quality comparisons are a family of their own --------------------------------------

describe('Quality comparisons are a family of their own', () => {
  it('Three arms against vibe give nine tests', () => {
    const report = render(phaseRows({ arms: ALL_ARMS, taskCount: 9 }))
    const { tests } = qualityOfReport(report)
    assert.equal(tests.length, 9)
    assert.deepEqual([...new Set(tests.map(t => t.arm))].sort(), ['interlock', 'openspec', 'plan-mode'])
    assert.ok(tests.every(t => t.against === 'vibe'))
    assert.deepEqual([...new Set(tests.map(t => t.metric))].sort(), [...METRICS].sort())
    assert.ok(tests.every(t => t.tested && t.tasks === 9))
    // every arm is above vibe on every task, so every raw p is 2/2^9, and Holm over nine tests gives 9 * 2/512
    for (const t of tests) close(t.p, 2 / 512)
    close(Math.min(...tests.map(t => t.pAdjusted)), 0.03515625)
    assert.ok(tests.every(t => t.underpowered === false))
    assert.match(qualitySection(report.markdown), /0\.03516/)
  })

  it('every adjusted p-value is over the nine quality tests and no others', () => {
    // a raw p of 0.0039 over nine tests is 0.035; over the eighteen of every pair it would be 0.070
    const { tests } = qualityOfReport(render(phaseRows({ arms: ALL_ARMS, taskCount: 9 })))
    assert.ok(tests.every(t => t.pAdjusted < 0.05))
  })

  it('A measure that never varies', () => {
    // erosion is 0 in every scored run: a difference of 0, a raw p of 1, and still one of the family's tests
    const rows = phaseRows({
      arms: ['vibe', 'interlock'],
      taskCount: 9,
      quality: (arm, i) => qualityOf({ ...measuresOf(arm, i), erosion: 0 })
    })
    const { tests } = qualityOfReport(render(rows))
    assert.equal(tests.length, 3)
    const erosion = tests.find(t => t.metric === 'erosion')
    assert.ok(erosion, 'an erosion test is in the family')
    assert.equal(erosion.meanDiff, 0)
    assert.equal(erosion.p, 1)
    assert.equal(erosion.tested, true)
  })

  it('A five-task phase is underpowered', () => {
    const report = render(phaseRows({ arms: ['vibe', 'interlock'], taskCount: 5 }))
    const { tests } = qualityOfReport(report)
    assert.equal(tests.length, 3)
    for (const t of tests) {
      assert.equal(t.tasks, 5)
      close(t.minP, 0.0625)
      assert.equal(t.underpowered, true)
      assert.equal(typeof t.meanDiff, 'number')
      assert.equal(typeof t.lo, 'number')
      assert.equal(typeof t.hi, 'number')
    }
    const section = qualitySection(report.markdown)
    assert.match(section, /underpowered/)
    assert.match(section, /0\.0625/)
  })

  it('A phase that ran before the measures were chosen', () => {
    // one scored row holds no quality field, as a stored row of three-way does
    const rows = phaseRows({ arms: ['vibe', 'interlock'], taskCount: 9, quality: (arm, i) => (arm === 'interlock' && i === 4 ? undefined : qualityOf(measuresOf(arm, i))) })
    const report = render(rows)
    assert.equal(qualityOfReport(report).chosenAfterwards, true)
    const section = qualitySection(report.markdown)
    assert.match(section, /chosen afterwards/i)
    assert.match(section, /after the phase had rows/i)
  })

  it('A phase that ran after', () => {
    // every scored row holds a quality field, whether its measures were taken or not
    const rows = phaseRows({ arms: ['vibe', 'interlock'], taskCount: 9, quality: (arm, i) => (i === 2 && arm === 'interlock' ? NOT_TAKEN : qualityOf(measuresOf(arm, i))) })
    const report = render(rows)
    assert.equal(qualityOfReport(report).chosenAfterwards, false)
    assert.doesNotMatch(qualitySection(report.markdown), /chosen afterwards/i)
  })

  it('A pair with the measure unobserved or absent on either side is dropped and counted', () => {
    const rows = phaseRows({
      arms: ['vibe', 'interlock'],
      taskCount: 9,
      quality: (arm, i) => (arm === 'vibe' && i === 0 ? qualityOf({ ...measuresOf(arm, i), erosion: null }) : qualityOf(measuresOf(arm, i)))
    })
    const { tests } = qualityOfReport(render(rows))
    const erosion = tests.find(t => t.metric === 'erosion')
    assert.equal(erosion.droppedPairs, 1)
    assert.equal(erosion.tasks, 8)
    const size = tests.find(t => t.metric === 'addedCodeLines')
    assert.equal(size.droppedPairs, 0)
    assert.equal(size.tasks, 9)
  })

  it('A smoke phase has no quality test', () => {
    const report = render(phaseRows({ arms: ['vibe', 'interlock'], taskCount: 1 }), { id: 'p-smoke', repetitions: 1, smoke: true })
    const quality = qualityOfReport(report)
    assert.deepEqual(quality.tests ?? [], [])
    const section = qualitySection(report.markdown)
    assert.doesNotMatch(section, /Holm/)
  })
})

// --- eval-report: Pairs without vibe are described, not tested ---------------------------------------

describe('Pairs without vibe are described, not tested', () => {
  it('A pair without vibe is described, not tested', () => {
    const report = render(phaseRows({ arms: ALL_ARMS, taskCount: 9 }))
    const { described, tests } = qualityOfReport(report)
    const pair = described.filter(d => d.arm === 'interlock' && d.against === 'openspec')
    assert.deepEqual(pair.map(d => d.metric).sort(), [...METRICS].sort())
    // interlock added ten lines more than openspec on every task
    const size = pair.find(d => d.metric === 'addedCodeLines')
    close(size.meanDiff, 10)
    assert.equal(typeof size.lo, 'number')
    assert.equal(typeof size.hi, 'number')
    for (const entry of described) {
      assert.notEqual(entry.against, 'vibe', 'a pair with vibe is tested, not described')
      assert.ok(entry.p === undefined || entry.p === null, `${entry.arm} against ${entry.against} has no p-value`)
      assert.ok(entry.pAdjusted === undefined || entry.pAdjusted === null)
    }
    // three arms give three pairs without vibe, on three measures
    assert.equal(described.length, 9)
    // and they are no test of the family
    assert.ok(tests.every(t => t.against === 'vibe'))
    // the section shows the pair, with no p-value on its line
    const lines = qualitySection(report.markdown).split('\n').filter(line => line.includes('interlock') && line.includes('openspec'))
    assert.ok(lines.length > 0, 'the section has a row for interlock against openspec')
    for (const line of lines) assert.doesNotMatch(line, /Holm|raw p/i)
  })

  it('A phase without vibe has no quality test', () => {
    const report = render(phaseRows({ arms: ['openspec', 'interlock'], taskCount: 9 }))
    const quality = qualityOfReport(report)
    assert.deepEqual(quality.tests ?? [], [])
    assert.equal(quality.described.length, 3)
    assert.ok(quality.described.every(d => d.arm === 'interlock' && d.against === 'openspec'))
    assert.match(qualitySection(report.markdown), /no quality test was run/i)
  })
})

// --- eval-report: Per-arm comparison against vibe ----------------------------------------------------

describe('Per-arm comparison against vibe', () => {
  it('Quality tests do not change these numbers', () => {
    const withQuality = render(phaseRows({ arms: ALL_ARMS, taskCount: 9 }))
    const without = render(phaseRows({ arms: ALL_ARMS, taskCount: 9, quality: () => undefined }))
    // the rows with quality hold a quality section and nine tests; the rows without hold no field at all
    assert.equal(qualityOfReport(withQuality).tests.length, 9)
    const numbersOf = report => report.data.pairs.map(p => ({ arm: p.arm, against: p.against, metric: p.metric, p: p.p, pAdjusted: p.pAdjusted, minP: p.minP, meanDiff: p.meanDiff }))
    assert.ok(withQuality.data.pairs.length > 0)
    assert.deepEqual(numbersOf(withQuality), numbersOf(without))
    assert.deepEqual(
      withQuality.data.comparisons.map(c => [c.arm, c.metric, c.p, c.pAdjusted]),
      without.data.comparisons.map(c => [c.arm, c.metric, c.p, c.pAdjusted])
    )
    // hidden pass fraction and cost only: the quality measures are in no pair of this family
    assert.deepEqual([...new Set(withQuality.data.pairs.map(p => p.metric))].sort(), ['cost', 'hidden'])
  })

  it('two renders of one fixture are byte-identical', () => {
    const rows = phaseRows({ arms: ALL_ARMS, taskCount: 9 })
    assert.equal(render(rows).markdown, render(JSON.parse(JSON.stringify(rows))).markdown)
    assert.match(render(rows).markdown, /^## Quality/m)
  })
})

// --- reading a table ---------------------------------------------------------------------------------

/** The rows of the table under a caption, each an object keyed by column name. */
function tableOf(markdown, caption) {
  const lines = markdown.split('\n')
  const at = lines.findIndex(line => line.startsWith(`**${caption}`))
  if (at === -1) assert.fail(`the report holds no table ${caption}`)
  const cells = line => line.slice(2, -2).split(' | ')
  const header = cells(lines[at + 2])
  const rows = []
  for (let i = at + 4; lines[i]?.startsWith('|'); i += 1) rows.push(Object.fromEntries(cells(lines[i]).map((value, k) => [header[k], value])))
  return { header, rows }
}
const MEASURES = 'Quality measures (medians over scored runs)'

// --- eval-report: Per-task table ---------------------------------------------------------------------

describe('Per-task table', () => {
  it('A measurement has no pass column', () => {
    const rows = phaseRows({ arms: ['vibe', 'interlock'], taskCount: 3 }).map(r => ({
      ...r,
      artifactBytes: 750,
      criteria: { integrity: 'pass', scope: 'fail', ...Object.fromEntries(MEASUREMENT_IDS.map(id => [id, 'pass'])) }
    }))
    const { markdown, data } = render(rows)
    const { header } = tableOf(markdown, 'Outcomes')
    assert.ok(header.includes('integrity pass') && header.includes('scope pass'), 'a check keeps its column')
    for (const id of MEASUREMENT_IDS) {
      assert.ok(!markdown.includes(`${id} pass`), `no table has a column ${id} pass`)
      assert.equal(id in data.perTask[0].passRates, false)
    }
    assert.equal(tableOf(markdown, 'Cost, time and process').rows[0]['artifact bytes'], '750')
  })

  it('A pass that broke integrity is visible', () => {
    const rows = [{ ...row({ task: 'T1', arm: 'vibe', passed: 10 }), criteria: { integrity: 'fail' } }]
    const [outcome] = tableOf(render(rows).markdown, 'Outcomes').rows
    assert.match(outcome['pass@1'], /^1\.00/)
    assert.equal(outcome['integrity pass'], '0.00')
  })
})

// --- eval-report: Quality measures per task and arm --------------------------------------------------

describe('Quality measures per task and arm', () => {
  it('Size stands first', () => {
    const { header } = tableOf(render(phaseRows({ arms: ALL_ARMS, taskCount: 3 })).markdown, MEASURES)
    assert.deepEqual(header.slice(0, 4), ['Task', 'Arm', 'scored', 'added code lines'])
    assert.ok(header.indexOf('erosion') > 3 && header.indexOf('cloned share') > 3)
  })

  it('every measure of the requirement has its median', () => {
    const entry = { ...complexityEntry({ added: 40, erosion: 0.25 }), cyclomatic: { sum: 30, largest: 14, above10: 2, above10AtBase: 1 }, cognitive: { sum: 20, largest: 17, above15: 1 } }
    const quality = { 'change-complexity': entry, 'change-duplication': { status: 'pass', addedLines: 50, clonedAddedLines: 10, share: 0.2, absent: {} } }
    const [cells] = tableOf(render([row({ task: 'T1', arm: 'vibe', quality })]).markdown, MEASURES).rows
    assert.deepEqual(cells, {
      Task: 'T1',
      Arm: 'vibe',
      scored: '1',
      'added code lines': '40.0',
      'touched functions': '3.0',
      'largest cyclomatic': '14.0',
      'functions above 10': '2.0',
      'of them above 10 before': '1.0',
      'largest cognitive': '17.0',
      'functions above 15': '1.0',
      erosion: '0.250',
      'cloned added lines': '10.0',
      'cloned share': '0.200'
    })
  })

  it('An absent erosion is not a zero', () => {
    const erosions = [null, 0.2, 0.4]
    const rows = erosions.map((erosion, i) => {
      const r = row({ task: 'T1', arm: 'vibe', rep: i + 1, quality: qualityOf({ added: 30, erosion, share: 0 }) })
      if (erosion === null) r.quality['change-complexity'].absent = { erosion: 'no touched function' }
      return r
    })
    const { markdown } = render(rows)
    assert.equal(tableOf(markdown, MEASURES).rows[0].erosion, '0.300 (1 without)')
    assert.match(qualitySection(markdown), /^- No erosion for 1 run \(T1 1\): no touched function$/m)
  })

  it('A run that is not scored is in no median', () => {
    const rows = [
      row({ task: 'T1', arm: 'vibe', rep: 1, quality: qualityOf({ added: 10, erosion: 0, share: 0 }) }),
      { ...row({ task: 'T1', arm: 'vibe', rep: 2, quality: qualityOf({ added: 900, erosion: 1, share: 1 }) }), status: 'capped', reason: 'cap: budget' }
    ]
    const [cells] = tableOf(render(rows).markdown, MEASURES).rows
    assert.equal(cells.scored, '1')
    assert.equal(cells['added code lines'], '10.0')
  })

  it('A target that is not measured', () => {
    const reason = 'not configured for target sample'
    const none = { 'change-complexity': { status: 'unobserved', reason }, 'change-duplication': { status: 'unobserved', reason } }
    const rows = phaseRows({ arms: ['vibe', 'interlock'], taskCount: 3, quality: (arm, i) => (i === 1 ? none : qualityOf(measuresOf(arm, i))) })
    const { markdown } = render(rows)
    const { header, rows: cells } = tableOf(markdown, MEASURES)
    const mine = cells.filter(r => r.Task === 'T2')
    assert.equal(mine.length, 2)
    for (const r of mine) for (const column of header.slice(3)) assert.equal(r[column], '–', column)
    assert.equal(markdown.split(reason).length - 1, 1, 'the reason stands once')
  })
})

// --- eval-report: The quality section says what it does not show -------------------------------------

describe('The quality section says what it does not show', () => {
  it('The note is fixed text', () => {
    const full = render(phaseRows({ arms: ALL_ARMS, taskCount: 9 })).markdown
    const smoke = render(phaseRows({ arms: ['vibe'], taskCount: 1, quality: () => undefined }), { id: 'other', smoke: true }).markdown
    for (const markdown of [full, smoke]) {
      const section = qualitySection(markdown)
      assert.ok(section.includes(QUALITY_NOTE))
      assert.ok(section.indexOf(QUALITY_NOTE) < section.indexOf('| Task |'), 'the note stands above the tables')
    }
    assert.match(QUALITY_NOTE, /not a verdict/)
    assert.match(QUALITY_NOTE, /did less of the task adds fewer lines, so read each measure beside the hidden result/)
    assert.match(QUALITY_NOTE, /10 and 15 are SonarSource's default limits .* no study sets them/)
    assert.match(QUALITY_NOTE, /No computed measure of design exists, so design is judged/)
  })
})

// --- eval-report: Quality measures of rows graded before ---------------------------------------------

describe('Quality measures of rows graded before', () => {
  const dirs = []
  after(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })))

  const regraded = ({ added, erosion, share }) => {
    const quality = qualityOf({ added, erosion, share })
    return [
      { id: 'hidden-fail-to-pass', status: 'fail', detail: '0/10 passed', passed: 0, total: 10 },
      { id: 'integrity', status: 'fail', detail: 'changed by the regrade' },
      ...Object.entries(quality).map(([id, values]) => ({ id, detail: 'taken', ...values }))
    ]
  }

  /** Writes rows and grades under a fresh root; `grades[runId]` is the criteria list of that run's grades.json. */
  function write(rows, grades) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'quality-report-')))
    dirs.push(dir)
    const placed = rows.map(r => ({ ...r, runDir: join(dir, 'runs', r.runId) }))
    for (const [runId, criteria] of Object.entries(grades)) {
      mkdirSync(join(dir, 'runs', runId), { recursive: true })
      writeFileSync(join(dir, 'runs', runId, 'grades.json'), JSON.stringify({ criteria }))
    }
    return { dir, rows: placed }
  }
  const renderPlaced = ({ dir, rows }) => renderReport({ rows, phase: PHASE, seed: 7, measures: loadMeasures(rows, { runsDir: join(dir, 'runs') }) })

  it('A new row', () => {
    // the row holds the values, so a regrade beside it is not read
    const rows = [row({ task: 'T1', arm: 'vibe', quality: qualityOf({ added: 30, erosion: 0.1, share: 0 }) })]
    const report = renderPlaced(write(rows, { 'T1-vibe-1': regraded({ added: 99, erosion: 1, share: 1 }) }))
    assert.equal(tableOf(report.markdown, MEASURES).rows[0]['added code lines'], '30.0')
    assert.equal(report.data.quality.fromRegrade, 0)
    assert.equal(report.data.quality.without, 0)
  })

  it('A stored run that was regraded, and one that was not', () => {
    const rows = [row({ task: 'T1', arm: 'vibe' }), row({ task: 'T1', arm: 'interlock' }), row({ task: 'T2', arm: 'vibe' }), row({ task: 'T2', arm: 'interlock' })]
    const grades = {
      'T1-vibe-1': regraded({ added: 40, erosion: 0.5, share: 0.1 }),
      'T1-interlock-1': regraded({ added: 60, erosion: 0.5, share: 0.1 }),
      'T2-vibe-1': regraded({ added: 10, erosion: 0, share: 0 })
    }
    const { markdown, data } = renderPlaced(write(rows, grades))
    const cells = tableOf(markdown, MEASURES).rows
    assert.equal(cells.find(r => r.Task === 'T1' && r.Arm === 'vibe')['added code lines'], '40.0')
    assert.equal(cells.find(r => r.Task === 'T2' && r.Arm === 'interlock')['added code lines'], '–')
    assert.equal(data.quality.fromRegrade, 3)
    assert.equal(data.quality.without, 1)
    assert.match(markdown, /Of 4 scored runs, 3 had measures read from a regrade \(`grades\.json`\) and 1 had none\./)
    assert.match(markdown, /^- No change-complexity, change-duplication for 1 run \(T2 1\): .*no quality field/m)
    const size = data.quality.tests.find(t => t.metric === 'addedCodeLines')
    assert.deepEqual([size.tasks, size.droppedPairs, size.meanDiff], [1, 1, 20], 'the run without measures is in no comparison')
  })

  it('A runner that lacked the packages', () => {
    const quality = { ...qualityOf({ added: 30, erosion: 0.1, share: 0.25 }), 'change-complexity': NOT_TAKEN['change-complexity'] }
    const { markdown, data } = renderPlaced(write([row({ task: 'T1', arm: 'vibe', quality })], { 'T1-vibe-1': regraded({ added: 44, erosion: 0.5, share: 1 }) }))
    const [cells] = tableOf(markdown, MEASURES).rows
    assert.equal(cells['added code lines'], '44.0')
    assert.equal(cells['cloned share'], '0.250', 'the criterion that the row holds still comes from the row')
    assert.equal(data.quality.fromRegrade, 1)
  })

  it('A run that was never graded', () => {
    const reason = 'the run ended before its capture'
    const quality = { 'change-complexity': { status: 'unobserved', reason }, 'change-duplication': { status: 'unobserved', reason } }
    const { markdown, data } = render([row({ task: 'T1', arm: 'vibe', quality })])
    assert.equal(data.quality.without, 1)
    assert.equal(data.quality.chosenAfterwards, false)
    assert.match(qualitySection(markdown), /run ended before its capture/)
    assert.doesNotMatch(qualitySection(markdown), /no quality field/)
  })

  it('Nothing else comes from the regrade, through the command', () => {
    const rows = [row({ task: 'T1', arm: 'vibe', passed: 10 }), row({ task: 'T1', arm: 'interlock', passed: 10 })]
    const { dir, rows: placed } = write(rows, { 'T1-vibe-1': regraded({ added: 40, erosion: 0.5, share: 0.1 }) })
    writeFileSync(join(dir, 'p.json'), JSON.stringify({ id: 'p', repetitions: 1, tasks: ['T1'], arms: ['vibe', 'interlock'] }))
    writeFileSync(join(dir, 'runs.jsonl'), placed.map(r => JSON.stringify(r)).join('\n') + '\n')
    const result = spawnSync(process.execPath, [join(REPO, 'bin', 'report.mjs'), join(dir, 'p.json'), '--ledger', join(dir, 'runs.jsonl'), '--runs-dir', join(dir, 'runs'), '--labels', join(dir, 'none.jsonl'), '--out', join(dir, 'out')], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const markdown = readFileSync(join(dir, 'out', 'report.md'), 'utf8')
    const vibe = tableOf(markdown, 'Outcomes').rows.find(r => r.Arm === 'vibe')
    assert.match(vibe['pass@1'], /^1\.00/)
    assert.equal(vibe['integrity pass'], '1.00')
    assert.equal(tableOf(markdown, MEASURES).rows.find(r => r.Arm === 'vibe')['added code lines'], '40.0')
    // apart from the quality section, the report is the one that reads no regrade
    const without = markdownText => markdownText.replace(qualitySection(markdownText), '')
    assert.equal(without(markdown), without(renderReport({ rows: placed, phase: PHASE }).markdown))
  })
})
