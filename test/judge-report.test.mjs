// The judged half of the report (spec: eval-report "Judged tables use one schema", "Judge
// reliability figures"; judged-grading "Calibration"; measure-code-quality design 10, 11, 12).
//
// Each case writes ledger rows and judge files under a throwaway directory, loads them as the
// command does (loadJudged) and renders the report. A judge file of a group holds the answers for
// the whole group, the same entry in the file of every run, as bin/judge.mjs writes it.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { loadJudged, renderReport, withinTaskCorrelation } from '../bin/report.mjs'
import { JUDGE_SCHEMA, JUDGE_SCHEMA_1 } from '../lib/judge-file.mjs'
import { DIMENSIONS } from '../judge/rubric.mjs'

const FIVE = DIMENSIONS.filter(dimension => dimension !== 'design')
const LABELS = ['A', 'B', 'C', 'D', 'E']

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'judge-report-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

// --- fixtures ----------------------------------------------------------------------------------------

function row({ task = 'T1', arm, pass = true, added = null, cost = 1 }) {
  const quality = { 'change-duplication': { status: 'unobserved', reason: 'jscpd not found on PATH' } }
  quality['change-complexity'] = added === null ? { status: 'unobserved', reason: 'eslint not found on PATH' } : { status: 'pass', addedCodeLines: added, absent: {} }
  return {
    runId: `${task}-${arm}-1`,
    phase: 'p',
    task,
    arm,
    rep: 1,
    status: 'ok',
    reason: null,
    hidden: { passed: pass ? 10 : 8, total: 10, pass },
    cost: { usd: cost },
    wallMs: 60000,
    tokens: {},
    criteria: { integrity: 'pass' },
    static: [],
    quality
  }
}

const every = (dimensions, value) => Object.fromEntries(dimensions.map(dimension => [dimension, typeof value === 'function' ? value(dimension) : value]))
const anchored = text => ({ status: 'ok', text, file: 'src/a.mjs', line: 3, cut: false, mark: 'anchored', place: { path: 'src/a.mjs', line: 1 } })
const claim = (quote, mark = 'quoted') => ({ quote, why: 'it is missing', mark })

/**
 * The judge files of one group, keyed by run id. `scores[runId]` is a number or `{ dimension: n }`;
 * `reasons(order, dimension, runId)` and `unmet(order, runId)` fill the shared entries; `differ(pair,
 * dimension)` says where the two orders named different winners.
 */
function groupFiles({ schema = JUDGE_SCHEMA, task = 'T1', runs, scores = {}, reasons = () => anchored('a reason'), unmet = () => [], differ = () => false }) {
  const dimensions = schema === JUDGE_SCHEMA ? DIMENSIONS : FIVE
  const scoreOf = (id, dimension) => (typeof scores[id] === 'object' ? scores[id][dimension] : scores[id]) ?? 7
  const labels = runs.map((_, i) => LABELS[i])
  const byLabel = pick => Object.fromEntries(runs.map((id, i) => [labels[i], pick(id)]))
  const groups = ['forward', 'reverse'].map(order => ({
    order,
    runs,
    labels,
    status: 'ok',
    scores: every(dimensions, dimension => byLabel(id => scoreOf(id, dimension))),
    verdicts: byLabel(() => 'merge'),
    ...(schema === JUDGE_SCHEMA ? { reasons: every(dimensions, dimension => byLabel(id => ({ order, ...reasons(order, dimension, id) }))), unmet: byLabel(id => unmet(order, id)) } : {}),
    nonce: `${task}-${order}`,
    costUsd: 1
  }))
  const pairs = []
  for (let i = 0; i < runs.length; i += 1) {
    for (let j = i + 1; j < runs.length; j += 1) {
      for (const dimension of dimensions) {
        const pair = [runs[i], runs[j]]
        const second = differ(pair, dimension) ? 'B' : 'A'
        const order = (name, winner) => ({ status: 'ok', winner, nonce: `${task}-${name}`, costUsd: 1 })
        pairs.push({ dimension, task, rep: 1, runs: pair, winner: second === 'A' ? 'A' : 'tie', status: 'ok', orders: { forward: order('forward', 'A'), reverse: order('reverse', second) } })
      }
    }
  }
  return Object.fromEntries(
    runs.map(id => [
      id,
      {
        schema,
        runId: id,
        excluded: null,
        absolute: { status: 'ok', scores: every(dimensions, dimension => scoreOf(id, dimension)), verdict: 'merge', from: ['forward', 'reverse'] },
        pairs: pairs.filter(pair => pair.runs.includes(id)),
        groups,
        calls: []
      }
    ])
  )
}

let counter = 0
/** Writes the judge files beside the rows, loads them and renders the report. */
function report(rows, files, { labels = null } = {}) {
  counter += 1
  const dir = join(TMP, String(counter))
  const placed = rows.map(r => ({ ...r, runDir: join(dir, r.runId) }))
  for (const r of placed) {
    mkdirSync(r.runDir, { recursive: true })
    if (files[r.runId]) writeFileSync(join(r.runDir, 'judge.json'), JSON.stringify(files[r.runId]))
  }
  const labelsFile = join(dir, 'labels.jsonl')
  if (labels) writeFileSync(labelsFile, labels.map(label => JSON.stringify(label)).join('\n') + '\n')
  const judged = loadJudged(placed, { runsDir: dir, labelsFile })
  return { judged, ...renderReport({ rows: placed, phase: { id: 'p', repetitions: 1 }, seed: 7, judged }) }
}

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
const checksOf = markdown => {
  const { rows } = tableOf(markdown, 'Checks on the judge')
  const check = text => rows.find(r => r.Check.includes(text)) ?? assert.fail(`no check on ${text}`)
  return { orders: check('two orders'), reasons: check('reasons'), unmet: check('unmet requirement'), size: check('added code lines') }
}

const ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock']
const idsOf = (task, arms = ARMS) => arms.map(arm => `${task}-${arm}-1`)

// --- eval-report: Judged tables use one schema -------------------------------------------------------

describe('Judged tables use one schema', () => {
  const scores = { 'T1-vibe-1': { language: 9, architecture: 8, qa: 7, 'technical-lead': 6, domain: 5 }, 'T1-interlock-1': 4 }
  const rows = [row({ arm: 'vibe' }), row({ arm: 'interlock', cost: 2 })]

  test('A phase judged before this change', () => {
    const { markdown, svg, data } = report(rows, groupFiles({ schema: JUDGE_SCHEMA_1, runs: idsOf('T1', ['vibe', 'interlock']), scores }))
    const absolute = tableOf(markdown, 'Mean absolute score per arm').rows
    const vibe = absolute.find(r => r.Arm === 'vibe')
    assert.deepEqual(
      DIMENSIONS.map(dimension => vibe[`${dimension} (uncalibrated)`]),
      ['9.00', '8.00', '7.00', '6.00', '5.00', '–']
    )
    const [record] = tableOf(markdown, 'Pairwise record of every pair of arms').rows
    assert.deepEqual(
      DIMENSIONS.map(dimension => record[`${dimension} (uncalibrated)`]),
      ['0-0-1', '0-0-1', '0-0-1', '0-0-1', '0-0-1', '–']
    )
    assert.match(svg.T1, /Judged score: the mean of language, architecture, qa, technical-lead, domain</)
    assert.match(svg.T1, /T1-vibe-1: judged score 7,/, 'the mean of the five')
    assert.equal(data.judged.otherSchema, 0)
    assert.doesNotMatch(markdown, /earlier schema/)
  })

  test('Two schemas in one phase', () => {
    const all = ARMS.map(arm => row({ arm }))
    const files = {
      ...groupFiles({ runs: idsOf('T1', ARMS.slice(0, 3)), scores: { 'T1-vibe-1': 8 } }),
      'T1-interlock-1': groupFiles({ schema: JUDGE_SCHEMA_1, runs: idsOf('T1'), scores: { 'T1-vibe-1': 1 } })['T1-interlock-1']
    }
    const { markdown, svg, data } = report(all, files)
    const judgedCounts = Object.fromEntries(tableOf(markdown, 'Mean absolute score per arm').rows.map(r => [r.Arm, r.judged]))
    assert.deepEqual(judgedCounts, { vibe: '1', 'plan-mode': '1', openspec: '1', interlock: '0' })
    assert.equal(data.judged.scoredAbsolute, 3)
    assert.match(markdown, /Left out of them: 1 run, whose judgment is of the earlier schema `chronometer\.judge\/1`\./)
    for (const r of tableOf(markdown, 'Pairwise record of every pair of arms').rows.filter(entry => entry.Arm === 'interlock')) {
      assert.equal(r['language (uncalibrated)'], '0-0-0', 'no pair of the earlier file is read')
    }
    assert.match(svg.T1, /no judged score 1/)
    assert.match(svg.T1, /the mean of language, architecture, qa, technical-lead, domain, design</)
  })

  test('a phase with no judge file has no judged section', () => {
    const { judged, markdown } = report(rows, {})
    assert.equal(judged, null)
    assert.doesNotMatch(markdown, /## Judged|## How far the judge/)
  })
})

// --- eval-report: Judge reliability figures ----------------------------------------------------------

describe('Judge reliability figures', () => {
  test('The judge flags a run that passed', () => {
    // eleven judged runs: ten passed every hidden test, and the eleventh, flagged too, did not
    const rows = []
    const files = {}
    const unmet = (order, id) => {
      if (id === 'T1-vibe-1') return [claim('one'), claim('two', 'unquoted')].slice(0, order === 'forward' ? 2 : 1)
      if (id === 'T2-openspec-1') return order === 'reverse' ? [claim('three', 'unquoted')] : []
      if (id === 'T3-vibe-1') return order === 'forward' ? [claim('four')] : null
      if (id === 'T3-openspec-1') return [claim('five', 'unquoted')]
      return []
    }
    for (const [task, arms] of [['T1', ARMS], ['T2', ARMS], ['T3', ARMS.slice(0, 3)]]) {
      for (const arm of arms) rows.push(row({ task, arm, pass: !(task === 'T3' && arm === 'openspec') }))
      Object.assign(files, groupFiles({ task, runs: idsOf(task, arms), unmet }))
    }
    const { markdown, data } = report(rows, files)
    const { unmet: check } = checksOf(markdown)
    assert.match(check.Check, /hidden tests found the run complete/)
    assert.equal(check.Figure, '3 of 10 runs')
    assert.match(check['Rests on'], /^2 of 5 claims `unquoted`/)
    assert.deepEqual(data.judged.reliability.unmet, { runs: 10, flagged: 3, claims: 5, unquoted: 2, withoutList: 0 })
  })

  test('A claim that stands in four files counts once', () => {
    const files = groupFiles({ runs: idsOf('T1'), unmet: (order, id) => (order === 'forward' && id !== 'T1-interlock-1' ? [claim('x')] : id === 'T1-interlock-1' ? [claim('y')] : []) })
    // three claims in the forward order, and one of interlock in each: five claims, in each of the four files
    const { data } = report(ARMS.map(arm => row({ arm })), files)
    assert.equal(data.judged.reliability.unmet.claims, 5)
  })

  test('a run whose answers held no list is not counted as one without claims', () => {
    const files = groupFiles({ runs: idsOf('T1', ['vibe', 'interlock']), unmet: (_, id) => (id === 'T1-vibe-1' ? null : []) })
    const { markdown } = report([row({ arm: 'vibe' }), row({ arm: 'interlock' })], files)
    const { unmet } = checksOf(markdown)
    assert.equal(unmet.Figure, '0 of 1 run')
    assert.match(unmet['Rests on'], /1 more run had no list to read/)
  })

  test('Reasons are counted once, and one that cites no line is in no share', () => {
    const reasons = (order, dimension, id) => {
      if (dimension === 'qa') return { ...anchored('no test covers an empty list'), line: null, mark: 'no line' }
      if (dimension === 'domain' && id === 'T1-vibe-1') return { status: 'absent', reason: 'the block held none' }
      if (dimension === 'design') return { ...anchored('points nowhere'), mark: 'unanchored' }
      return anchored('fine')
    }
    const { markdown, data } = report([row({ arm: 'vibe' }), row({ arm: 'interlock' })], groupFiles({ runs: idsOf('T1', ['vibe', 'interlock']), reasons }))
    // 2 runs, 2 orders, 6 dimensions: 24 reasons
    assert.deepEqual(data.judged.reliability.reasons, { anchored: 14, unanchored: 4, noLine: 4, absent: 2 })
    const { reasons: check } = checksOf(markdown)
    assert.equal(check.Figure, (14 / 18).toFixed(2))
    assert.equal(check['Rests on'], '18 reasons that cite a line; 4 more reasons cite no line, and 2 are absent')
  })

  test('a run judged alone has its reasons and claims in its absolute answer', () => {
    const file = {
      schema: JUDGE_SCHEMA,
      runId: 'T1-vibe-1',
      excluded: null,
      absolute: { status: 'ok', scores: every(DIMENSIONS, 7), verdict: 'merge', reasons: every(DIMENSIONS, () => ({ order: 'absolute', ...anchored('x') })), unmet: [claim('q', 'unquoted')] },
      pairs: [],
      groups: [],
      calls: []
    }
    const { data } = report([row({ arm: 'vibe' })], { 'T1-vibe-1': file })
    assert.equal(data.judged.reliability.reasons.anchored, 6)
    assert.deepEqual(data.judged.reliability.unmet, { runs: 1, flagged: 1, claims: 1, unquoted: 1, withoutList: 0 })
  })

  test('Orders that disagree are counted', () => {
    const rows = []
    const files = {}
    for (const task of ['T1', 'T2', 'T3', 'T4']) {
      for (const arm of ARMS) rows.push(row({ task, arm }))
      // 36 judgments a task; the two orders differ on vibe's three pairs in the first three dimensions, so on 9
      Object.assign(files, groupFiles({ task, runs: idsOf(task), differ: ([first], dimension) => first.includes('-vibe-') && DIMENSIONS.indexOf(dimension) < 3 }))
    }
    const { markdown } = report(rows, files)
    const { orders } = checksOf(markdown)
    assert.equal(orders.Figure, '0.75')
    assert.match(orders['Rests on'], /^144 judgments/)
  })

  test('Schema 1 files have no reasons', () => {
    const rows = ARMS.map((arm, i) => row({ arm, added: 10 * (i + 1) }))
    const scores = Object.fromEntries(idsOf('T1').map((id, i) => [id, 5 + i]))
    const checks = checksOf(report(rows, groupFiles({ schema: JUDGE_SCHEMA_1, runs: idsOf('T1'), scores })).markdown)
    assert.equal(checks.orders.Figure, '1.00')
    assert.match(checks.orders['Rests on'], /^30 judgments/)
    assert.equal(checks.size.Figure, '1.00')
    assert.equal(checks.size['Rests on'], '4 runs in 1 task')
    for (const check of [checks.reasons, checks.unmet]) {
      assert.equal(check.Figure, '–')
      assert.match(check['Rests on'], /reasons and unmet lists are not recorded in these files/)
    }
  })

  test('Task size is not length bias', () => {
    const rows = []
    const files = {}
    for (const [task, start, values] of [['T1', 10, [8, 9, 9, 8]], ['T2', 110, [4, 5, 5, 4]]]) {
      ARMS.forEach((arm, i) => rows.push(row({ task, arm, added: start + 10 * i })))
      Object.assign(files, groupFiles({ task, runs: idsOf(task), scores: Object.fromEntries(idsOf(task).map((id, i) => [id, values[i]])) }))
    }
    const { markdown } = report(rows, files)
    const { size } = checksOf(markdown)
    assert.equal(size.Figure, '0.00')
    assert.equal(size['Rests on'], '8 runs in 2 tasks')
  })

  test('Values that do not vary', () => {
    const rows = ARMS.map((arm, i) => row({ arm, added: 10 + i }))
    const same = checksOf(report(rows, groupFiles({ runs: idsOf('T1') })).markdown).size
    assert.equal(same.Figure, 'not computed: the scores do not vary within a task')
    const flat = ['a', 'b', 'c', 'd'].map((_, i) => ({ task: 'T1', score: i, size: 5 }))
    assert.deepEqual(withinTaskCorrelation(flat), { value: null, reason: 'the added code lines do not vary within a task', runs: 4, tasks: 1 })
  })

  test('Too few runs for a correlation', () => {
    // three runs of T1 have both values; the one run of T2 stands alone and adds nothing
    const rows = [...ARMS.map((arm, i) => row({ arm, added: i === 3 ? null : 10 + i })), row({ task: 'T2', arm: 'vibe', added: 500 })]
    const files = { ...groupFiles({ runs: idsOf('T1'), scores: { 'T1-vibe-1': 3 } }), ...groupFiles({ task: 'T2', runs: ['T2-vibe-1'] }) }
    const { size } = checksOf(report(rows, files).markdown)
    assert.match(size.Figure, /^not computed: fewer than four judged runs/)
    assert.equal(size['Rests on'], '3 runs in 1 task')
  })

  test('no figure is a result about an arm, and two renders are byte-identical', () => {
    const make = () => report(ARMS.map((arm, i) => row({ arm, added: 10 + i })), groupFiles({ runs: idsOf('T1'), scores: { 'T1-vibe-1': 3 } })).markdown
    const markdown = make()
    assert.match(markdown, /Four checks on the judge that need no human label\. None is a result about an arm\./)
    assert.equal(markdown, make())
  })
})

// --- judged-grading: Calibration, as the report shows it ----------------------------------------------

describe('Calibration figures rest on a count', () => {
  const label = (task, dimension = 'design') => {
    const [x, y] = idsOf(task, ['vibe', 'interlock'])
    return { task, rep: 1, dimension, runs: [x, y], winner: 'A', scores: { [x]: 8, [y]: 6 }, verdicts: { [x]: 'merge', [y]: 'merge' } }
  }
  function labelled(count) {
    const tasks = Array.from({ length: count }, (_, i) => `T${i + 1}`)
    const rows = tasks.flatMap(task => ['vibe', 'interlock'].map(arm => row({ task, arm })))
    // the judge says 7 for every run: within one of both human scores, and each pair goes to the first run
    const files = Object.assign({}, ...tasks.map(task => groupFiles({ task, runs: idsOf(task, ['vibe', 'interlock']) })))
    return report(rows, files, { labels: tasks.map(task => label(task)) })
  }
  const calibrationOf = markdown => Object.fromEntries(tableOf(markdown, 'Calibration against human labels').rows.map(r => [r.Column, r]))

  test('Six agreeing labels are shown for what they are', () => {
    const { markdown } = labelled(3)
    const design = calibrationOf(markdown)['design score (within one)']
    assert.deepEqual([design.counted, design.agreement, design['95% lower bound'], design.status], ['6 labelled runs', '1.00', '0.54', 'uncalibrated'])
    assert.doesNotMatch(markdown.slice(markdown.indexOf('## Headline'), markdown.indexOf('## Comparison')), /\| design score/)
  })

  test('Eight agreeing labels are enough: four lines open a score column, and no winner column', () => {
    const { markdown } = labelled(4)
    const columns = calibrationOf(markdown)
    const design = columns['design score (within one)']
    assert.deepEqual([design.counted, design['95% lower bound'], design.status], ['8 labelled runs', '0.63', 'calibrated'])
    assert.deepEqual([columns['design winner'].counted, columns['design winner'].status], ['4 labelled pairs', 'uncalibrated'])
    assert.deepEqual([columns['merge verdict'].counted, columns['merge verdict'].status], ['8 labelled runs', 'calibrated'])
    const headline = tableOf(markdown, 'Arms against vibe').header
    assert.ok(headline.includes('design score') && !headline.includes('design vs vibe'))
  })

  test('No labels yet: each figure shows a count of 0 and no bound', () => {
    const { markdown } = report([row({ arm: 'vibe' }), row({ arm: 'interlock' })], groupFiles({ runs: idsOf('T1', ['vibe', 'interlock']) }))
    for (const r of tableOf(markdown, 'Calibration against human labels').rows) assert.deepEqual([r.counted.slice(0, 2), r['95% lower bound'], r.status], ['0 ', '–', 'uncalibrated'])
  })
})
