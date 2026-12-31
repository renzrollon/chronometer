// bin/cards.mjs and lib/cards.mjs (change prepare-spec-backed-3; spec problem-count "Cards for a
// blind reading", "Cards come from a complete grid", "A reader's marks are scored by half", "The grid
// changes no grade and no review"; design 8, 10).
//
//   node bin/cards.mjs draw <phase> [--count n] [--seed n]
//   node bin/cards.mjs score <phase>
//
// Read, under CHRONOMETER_ROOT: phases/<phase>.json, tasks/, targets/, the snapshot, the checklists in
// .cache/review/checklists/, each run's review.json, and results/<phase>/grid/<task>.json, of which
// the fields used here are
//
//   { schema: 'chronometer.grid/1', phase, task, kind: 'runs',
//     answers: [{ id: <runId>, role: 'run', phase, arm, dir: <run directory, from the root>, deciding }],
//     passes: { '1': { complete, reason?, waits, notRun,
//                      probes: { '<answer>/<problem>': { mark, key } },
//                      cells: { '<answer>/<problem>': { '<answer>': { state } } } } } }
//
// Written, in results/<phase>/cards/:
//
//   cards.md      one `## ` block a card, in the order of the key
//   key.json      { seed, cards: [{ card, task, answer, arm, problem, status, mark, counted }] }
//   marks.json    { '<card>': 'real' | 'not-real' | 'unsure' }, empty when drawn
//   score.json    { counted: { real, notReal, unsure }, notCounted: { real, notReal, unsure } }

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const COMMAND = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'cards.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-cards-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock']
const TARGET = {
  name: 'kettle', repo: { env: 'FXR_KETTLE_REPO', default: '~/chrono-fxr-not-there' }, projectDir: '.', node: '20.0.0',
  runner: 'node-test', install: null, testFiles: ['test/**/*.test.mjs'], testPaths: ['test/**'], sourcePaths: ['src/**'],
  frozen: [], strip: [], requiredAllowed: [], staticTools: [], briefLine: 'tests required', checkCommit: 'a'.repeat(40)
}
const SNAPSHOT = {
  'package.json': `${JSON.stringify({ type: 'module' })}\n`,
  'src/stock.mjs': 'export const stock = () => 1\n'
}
const QUOTE = 'A count of zero is refused.'
const CHECKLIST = {
  schema: 'chronometer.checklist/1', task: 'T5',
  items: [{ id: 'C1', text: 'A count of zero is refused', basis: { kind: 'request', quote: QUOTE } }]
}

const json = value => `${JSON.stringify(value, null, 2)}\n`
const read = file => JSON.parse(readFileSync(file, 'utf8'))
function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}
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

/** What a problem of the fixture is: its status in review.json, and what the grid says of its probe. */
const KINDS = {
  counted: { status: 'shown', mark: 'admitted', own: 'fails' },
  passed: { status: 'not-shown', mark: 'admitted', own: 'passes' },
  everywhere: { status: 'shown', mark: 'no-pass', own: 'fails' },
  quiet: { status: 'not-shown', mark: 'no-fail', own: 'passes' },
  disputed: { status: 'shown', mark: 'disputed', own: 'fails' },
  refuted: { status: 'refuted' },
  dropped: { status: 'dropped' },
  readOnly: { status: 'read-only' }
}

let made = 0

/**
 * A root with one stored run per arm and a grid of task T5. `lists[i]` names the kinds of the problems
 * of the i-th run's review.
 */
function scenario(lists, { pass = {}, tasks = ['T5'] } = {}) {
  made += 1
  const base = join(TMP, `s${made}`)
  const root = join(base, 'root')
  const snapshotDir = join(root, '.cache', 'kettle', 'snapshots', 'base')
  writeTree(snapshotDir, SNAPSHOT)
  writeTree(root, {
    'targets/kettle/target.json': json(TARGET),
    'phases/rx.json': json({ id: 'rx', arms: ARMS, tasks, repetitions: 1 }),
    'tasks/T5/task.json': json({ task: 'T5', target: 'kettle', snapshot: 'base' }),
    'tasks/T5/brief.md': `Keep the stock count. ${QUOTE}\n`,
    'tasks/T5/contract.md': 'stock returns a number.\n',
    '.cache/review/checklists/T5.json': json(CHECKLIST)
  })

  const rows = []
  const answers = []
  const probes = {}
  const cells = {}
  const problems = []
  lists.forEach((kinds, index) => {
    const n = index + 1
    const arm = ARMS[index]
    const id = `zz-run-${n}`
    const work = join(base, `work-${n}`)
    const { sha: baseline } = initBaseline({ snapshotDir, workDir: work })
    const commit = subject => { git(work, ['add', '-A']); git(work, ['commit', '--quiet', '--allow-empty', '-m', subject]); return git(work, ['rev-parse', 'HEAD']) }
    const gradingBase = commit('scaffold')
    writeTree(work, { 'src/stock.mjs': `export const stock = () => 2 // ANSWER-SRC-${n}\n// written with ${arm}\n` })
    const head = commit('feat: stock')
    const runDir = `runs/s/T5/${arm}/1`
    const dir = join(root, runDir)
    writeTree(dir, { 'meta.json': json({ task: 'T5', arm, baseline, gradingBase, head, commits: [] }), 'diff.patch': git(work, ['diff', gradingBase, head], { trim: false }) })
    writeBundle({ dir: work, baseline, out: join(dir, 'run.bundle') })

    const listed = kinds.map((kind, i) => {
      const pid = `P${i + 1}`
      const { status, mark, own } = KINDS[kind]
      const claim = `CLAIM-r${n}p${i + 1} a zero is accepted`
      problems.push({ claim, answer: id, arm, problem: pid, kind, counted: kind === 'counted', status, mark, n })
      if (mark) {
        probes[`${id}/${pid}`] = { mark, key: 'C1' }
        cells[`${id}/${pid}`] = { [id]: { state: own } }
      }
      return {
        id: pid, claim, item: 'C1', place: { path: 'src/stock.mjs', line: 1 }, status,
        ...(mark ? { probe: { path: `test/probe-${pid.toLowerCase()}.test.mjs`, text: `// PROBE-TEXT-r${n}p${i + 1}\n` } } : {})
      }
    })
    const record = { checklist: { sha256: 'c'.repeat(64) }, calls: { review: { status: 'ok', model: 'm' }, secondReader: { status: 'ok', model: 'm' } }, items: [], problems: listed }
    // A second pass is stored beside the first; no card may come from it.
    const second = { ...record, problems: [{ ...listed[0], claim: `SECOND-PASS-r${n}` }] }
    writeTree(dir, { 'review.json': json({ schema: 'chronometer.review/1', passes: { 1: record, 2: second } }) })
    rows.push({ phase: 'rx', runId: id, task: 'T5', arm, rep: 1, status: 'ok', runDir, startedAt: '2026-01-01T00:00:00Z' })
    answers.push({ id, role: 'run', phase: 'rx', arm, dir: runDir, deciding: true })
  })

  writeTree(root, {
    'results/runs.jsonl': rows.map(row => `${JSON.stringify(row)}\n`).join(''),
    'results/rx/grid/T5.json': json({
      schema: 'chronometer.grid/1', phase: 'rx', task: 'T5', kind: 'runs', answers,
      passes: { 1: { complete: true, waits: { runs: 0, reviews: 0 }, notRun: 0, probes, cells, ...pass } }
    })
  })

  const out = join(root, 'results', 'rx', 'cards')
  const cards = (...args) => spawnSync(process.execPath, [COMMAND, ...args], {
    env: { PATH: process.env.PATH, HOME: base, TMPDIR: TMP, CHRONOMETER_ROOT: root },
    cwd: base, encoding: 'utf8', timeout: 120_000
  })
  return {
    root, out, problems, cards,
    draw: (...args) => cards('draw', 'rx', ...args),
    score: () => cards('score', 'rx'),
    key: () => read(join(out, 'key.json')),
    text: () => readFileSync(join(out, 'cards.md'), 'utf8'),
    /** The card blocks of cards.md, in order. */
    blocks: () => readFileSync(join(out, 'cards.md'), 'utf8').split(/^## /m).slice(1),
    mark: marks => writeFileSync(join(out, 'marks.json'), json(marks))
  }
}

/** Eight counted problems and eight that are not, over four runs, beside some without a probe. */
const FULL = () => [
  ['counted', 'counted', 'passed', 'everywhere', 'refuted'],
  ['counted', 'counted', 'quiet', 'disputed', 'dropped'],
  ['counted', 'counted', 'passed', 'quiet', 'readOnly'],
  ['counted', 'counted', 'everywhere', 'disputed']
]
const byClaim = (s, block) => s.problems.find(p => block.includes(p.claim))
const ok = result => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)

describe('drawing cards', () => {
  test('a card says nothing of the verdict', () => {
    const s = scenario(FULL())
    ok(s.draw())
    const text = s.text()
    for (const arm of ARMS) assert.ok(!text.toLowerCase().includes(arm), `${arm} is named`)
    assert.doesNotMatch(text, /zz-run|runs\/s\/|not-shown|refuted|undecided|admitted|disputed|no-fail|no-pass|counted/)
    const { cards } = s.key()
    assert.equal(cards.length, 16)
    assert.equal(s.blocks().length, 16)
    s.blocks().forEach((block, i) => {
      const problem = byClaim(s, block)
      const entry = cards[i]
      assert.deepEqual(
        { card: entry.card, task: entry.task, answer: entry.answer, arm: entry.arm, problem: entry.problem, status: entry.status, mark: entry.mark, counted: entry.counted },
        { card: i + 1, task: 'T5', answer: problem.answer, arm: problem.arm, problem: problem.problem, status: problem.status, mark: problem.mark, counted: problem.counted }
      )
      // The claim, the basis, the place with its line, and the probe's text.
      assert.ok(block.includes(QUOTE), 'the basis')
      assert.ok(block.includes('src/stock.mjs'), 'the place')
      assert.ok(block.includes(`ANSWER-SRC-${problem.n}`), 'the lines around the place')
      assert.ok(block.includes(`PROBE-TEXT-r${problem.n}p${problem.problem.slice(1)}`), 'the probe')
    })
    assert.ok(Object.values(read(join(s.out, 'marks.json'))).every(mark => mark === '' || mark === null), 'no card is marked yet')
  })

  test('every card has a probe', () => {
    const s = scenario(FULL())
    ok(s.draw())
    const kinds = s.blocks().map(block => byClaim(s, block).kind)
    for (const kind of ['refuted', 'dropped', 'readOnly']) assert.ok(!kinds.includes(kind), kind)
    assert.equal(kinds.filter(kind => kind === 'counted').length, 8, 'a probe its author passes is not counted')
    assert.doesNotMatch(s.text(), /SECOND-PASS/)
  })

  test('the order gives nothing away', () => {
    const orders = [1, 2, 3].map(seed => {
      const s = scenario(FULL())
      ok(s.draw('--seed', String(seed)))
      const headings = s.blocks().map(block => block.split('\n')[0].replace(/\d+/g, 'N'))
      assert.equal(new Set(headings).size, 1, 'no heading tells the halves apart')
      return s.key().cards.map(card => (card.counted ? 'c' : 'u')).join('')
    })
    assert.ok(orders.some(order => !/^(c+u+|u+c+)$/.test(order)), `the halves are not mixed: ${orders.join(' ')}`)
    assert.ok(new Set(orders).size > 1, 'the seed does not change the order')
  })

  test('the same seed draws the same cards', () => {
    const s = scenario(FULL())
    ok(s.draw('--seed', '41', '--count', '6'))
    const first = s.text()
    assert.equal(s.key().seed, 41)
    assert.equal(s.key().cards.filter(card => card.counted).length, 3)
    assert.equal(s.key().cards.length, 6)
    ok(s.draw('--seed', '41', '--count', '6'))
    assert.equal(s.text(), first)
  })

  test('fewer problems than cards', () => {
    const quiet = Array(5).fill('quiet')
    const s = scenario([['counted', 'counted', 'counted', 'counted', 'counted', ...quiet], quiet, quiet, quiet])
    const result = s.draw()
    ok(result)
    const { cards } = s.key()
    assert.equal(cards.filter(card => card.counted).length, 5)
    assert.equal(cards.filter(card => !card.counted).length, 8)
    assert.match(result.stdout, /\b5\b/)
    assert.match(result.stdout, /\b20\b/)
  })

  test('cards from an incomplete grid', () => {
    const s = scenario(FULL(), { tasks: ['T5', 'T6'] })
    writeTree(s.root, {
      'results/rx/grid/T6.json': json({
        schema: 'chronometer.grid/1', phase: 'rx', task: 'T6', kind: 'runs', answers: [],
        passes: { 1: { complete: false, reason: '3 cells were not run', waits: { runs: 0, reviews: 0 }, notRun: 3, probes: {}, cells: {} } }
      })
    })
    const result = s.draw()
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /T6/)
    assert.match(result.stderr, /3 cells/)
    assert.ok(!existsSync(join(s.out, 'cards.md')), 'no card is written')
    assert.ok(!existsSync(join(s.out, 'key.json')))
  })
})

describe('scoring marks', () => {
  /** Draw, then mark the counted cards with `counted` and the others with `others`, in order. */
  function marked(counted, others) {
    const s = scenario(FULL())
    ok(s.draw())
    const queues = { true: [...counted], false: [...others] }
    const marks = {}
    for (const card of s.key().cards) {
      const mark = queues[card.counted].shift()
      if (mark !== undefined) marks[card.card] = mark
    }
    s.mark(marks)
    return s
  }
  const times = (n, mark) => Array(n).fill(mark)

  test('marks are scored by half', () => {
    const s = marked([...times(6, 'real'), 'not-real', 'unsure'], [...times(7, 'not-real'), 'real'])
    const result = s.score()
    ok(result)
    assert.match(result.stdout, /6 of 7 real\D+1 unsure/)
    assert.match(result.stdout, /7 of 8 not[ -]real/)
    assert.doesNotMatch(result.stdout, /\bof (15|16)\b/, 'no figure over both halves')
    assert.deepEqual(read(join(s.out, 'score.json')), { counted: { real: 6, notReal: 1, unsure: 1 }, notCounted: { real: 1, notReal: 7, unsure: 0 } })
  })

  test('a card that was not marked', () => {
    const s = marked(times(7, 'real'), times(7, 'not-real'))
    ok(s.score())
    assert.deepEqual(read(join(s.out, 'score.json')), { counted: { real: 7, notReal: 0, unsure: 1 }, notCounted: { real: 0, notReal: 7, unsure: 1 } })
  })

  test('a mark that is none of the three', () => {
    const s = marked(times(8, 'real'), times(8, 'not-real'))
    s.mark({ 1: 'real', 3: 'maybe' })
    const result = s.score()
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /\b3\b/)
    assert.match(result.stderr, /maybe/)
    assert.ok(!existsSync(join(s.out, 'score.json')), 'nothing is stored')
  })

  test('neither command changes a review.json or a grid', () => {
    const s = scenario(FULL())
    const kept = () => ({ runs: filesOf(join(s.root, 'runs')), grid: filesOf(join(s.root, 'results', 'rx', 'grid')), ledger: readFileSync(join(s.root, 'results', 'runs.jsonl'), 'utf8') })
    const before = kept()
    ok(s.draw())
    s.mark({ 1: 'real' })
    ok(s.score())
    assert.deepEqual(kept(), before)
  })
})
