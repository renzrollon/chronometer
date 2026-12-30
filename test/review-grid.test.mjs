// lib/review-grid.mjs (change prepare-spec-backed-3; spec problem-count; design 9, 10): which probes
// count, what each answer's count is, and how far it can be trusted. Pure: no file, no process.
//
//   problemKey(problem) -> string      the checklist item, else the quote (white space folded) and path
//   gradeGrid({
//     kind: 'runs' | 'listed',
//     control: { arms } | null,        the phase has a control: the runs of those arms decide, in both phases
//     kinds: { B1: 'stated' },         the manifest's behaviours
//     checklist: [{ id, basis: { kind }, behaviours? }],
//     answers: [{ id, role: 'run'|'reference'|'good'|'planted'|'trial', phase?, arm?, parent?, unmet?,
//                 aside?,              a planned run that --every-run sets aside, with why
//                 noRow? }],           a planned run without a ledger row
//     passes: { '<n>': {
//       model?: string,                the review model the pass's reviews name
//       reviews: { '<answer>': [{ id: 'P1', item?, basis?, status }] },   finished reviews only
//       cells: { '<answer>/<problem>': { '<answer>': { state } } } } }    a row per accepted probe;
//   })                                 state: 'fails'|'passes'|'undecided'|'unobserved'; absent is unobserved
//   -> {
//     passes: { '<n>': {
//       complete, reason?, waits: { runs, reviews }, notRun, deciding: [answer],
//       probes: { '<answer>/<problem>': { mark, key } },
//                 mark: 'admitted'|'outside'|'incomplete'|'disputed'|'no-fail'|'no-pass'
//       answers: { '<id>': { deciding, unmet, breaks: [key], reviewed, count, classes, both, hiddenOnly,
//                            readOnly: [problem], reason? } },
//                 a figure that cannot be given is the string 'unobserved'
//       tallies: { dropped, refuted, undecided, readOnly, accepted, reached, admitted, unmet, foundByBoth },
//       means: [{ phase, arm, mean, runs }],
//       planted: { found, of, answers: { '<id>': true|false|'unobserved' } },
//       good: { of, answers: { '<id>': number|'unobserved' } } } },
//     floors: { first: { value, pairs, reason? }, second: { value, pairs, reason? } }
//   }

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

const load = () => import('../lib/review-grid.mjs')

const run = (id, extra = {}) => ({ id, role: 'run', phase: 'p', arm: 'openspec', unmet: [], ...extra })
const ref = { id: 'ref', role: 'reference' }
const listed = (id, role, extra = {}) => ({ id, role, ...extra })
const problem = (id = 'P1', extra = {}) => ({ id, item: 'C4', status: 'shown', ...extra })

/** `{ 'a/P1': { a: 'fails' } }` as the grid stores cells. */
const cellsOf = rows => Object.fromEntries(Object.entries(rows).map(([probe, on]) => [probe, Object.fromEntries(Object.entries(on).map(([id, state]) => [id, { state }]))]))
/** Every listed answer passes, but those named. */
const spread = (ids, states = {}) => Object.fromEntries(ids.map(id => [id, states[id] ?? 'passes']))

const CHECKLIST = [
  { id: 'C3', basis: { kind: 'code' } },
  { id: 'C4', basis: { kind: 'request' } },
  { id: 'C5', basis: { kind: 'code' } },
  { id: 'C6', basis: { kind: 'code' } },
  { id: 'C9', basis: { kind: 'request' }, behaviours: ['B12'] }
]
const KINDS = { B1: 'stated', B5: 'implied', B12: 'established' }

/** One pass: every answer but the reference one has a finished review that listed nothing, unless named. */
function pass(answers, { problems = {}, cells = {}, unreviewed = [], model } = {}) {
  const reviews = Object.fromEntries(answers.filter(a => a.role !== 'reference' && !a.noRow && !a.aside && !unreviewed.includes(a.id)).map(a => [a.id, problems[a.id] ?? []]))
  return { ...(model ? { model } : {}), reviews, cells: cellsOf(cells) }
}

async function grade({ answers, kind = 'runs', control = null, pass2, ...first }) {
  const { gradeGrid } = await load()
  return gradeGrid({ kind, control, kinds: KINDS, checklist: CHECKLIST, answers, passes: { 1: pass(answers, first), ...(pass2 ? { 2: pass(answers, pass2) } : {}) } })
}

const CONTROL = { arms: ['openspec', 'interlock'] }
/** Two runs of both arms in the phase (`o1`, `o2`, `i1`, `i2`) and in its control (`co1`, ...). */
const eight = () => ['', 'c'].flatMap(side => ['openspec', 'interlock'].flatMap(arm => [1, 2].map(n => run(`${side}${arm[0]}${n}`, { arm, phase: side ? 'p-control' : 'p' }))))
const EIGHT = eight().map(a => a.id)
const vibe = (id = 'v1', extra = {}) => run(id, { arm: 'vibe', ...extra })
const six = () => ['a', 'b', 'c', 'd', 'e', 'f'].map(id => run(id, { arm: id }))

/** A probe of `o1` that fails there and nowhere else, so it is admitted over the eight. */
const onlyO1 = (ids = EIGHT) => ({ problems: { o1: [problem()] }, cells: { 'o1/P1': spread([...ids, 'ref'], { o1: 'fails' }) } })

describe('the answers that decide', () => {
  test('a later review changes no count', async () => {
    const answers = [...eight(), vibe(), ref]
    const allFail = Object.fromEntries(EIGHT.map(id => [id, 'fails']))
    const { passes } = await grade({ answers, control: CONTROL, problems: { o1: [problem()] }, cells: { 'o1/P1': { ...allFail, v1: 'passes', ref: 'passes' } } })
    assert.equal(passes[1].probes['o1/P1'].mark, 'no-pass')
    for (const id of EIGHT) assert.equal(passes[1].answers[id].count, 0, id)
    assert.deepEqual([...passes[1].deciding].sort(), [...EIGHT].sort())
  })

  test('a probe from another arm\'s review is not admitted', async () => {
    const answers = [...eight(), vibe(), ref]
    const { passes } = await grade({ answers, control: CONTROL, problems: { v1: [problem()] }, cells: { 'v1/P1': spread([...EIGHT, 'v1', 'ref'], { v1: 'fails', o1: 'fails' }) } })
    assert.equal(passes[1].probes['v1/P1'].mark, 'outside')
    assert.equal(passes[1].answers.v1.count, 0)
    assert.equal(passes[1].answers.o1.count, 0)
  })

  test('a run that does not decide is marked against the others\' probes', async () => {
    const answers = [...eight(), vibe(), ref]
    const probes = onlyO1([...EIGHT, 'v1'])
    probes.cells['o1/P1'].v1 = 'fails'
    const { passes } = await grade({ answers, control: CONTROL, ...probes })
    const { problemKey } = await load()
    assert.equal(passes[1].answers.v1.deciding, false)
    assert.deepEqual(passes[1].answers.v1.breaks, [problemKey({ item: 'C4' })])
    assert.equal(passes[1].answers.v1.reviewed, 1)
  })

  test('a deciding run that was not reviewed yet', async () => {
    const answers = [...eight(), ref]
    const { passes } = await grade({ answers, control: CONTROL, ...onlyO1(), unreviewed: ['ci1', 'ci2'] })
    assert.equal(passes[1].complete, false)
    assert.deepEqual(passes[1].waits, { runs: 0, reviews: 2 })
    assert.equal(passes[1].probes['o1/P1'].mark, 'incomplete')
    assert.equal(passes[1].answers.o1.count, 'unobserved')
  })

  test('a phase that still has runs to make', async () => {
    const answers = [...eight().map(a => (a.id === 'i2' ? { ...a, noRow: true } : a)), ref]
    const { passes } = await grade({ answers, control: CONTROL, ...onlyO1() })
    assert.equal(passes[1].complete, false)
    assert.deepEqual(passes[1].waits, { runs: 1, reviews: 0 })
    assert.equal(passes[1].probes['o1/P1'].mark, 'incomplete')
    assert.equal(passes[1].tallies.admitted, 'unobserved')
  })

  test('a run the review sets aside is not waited for', async () => {
    const answers = [...eight().map(a => (a.id === 'i2' ? { ...a, aside: 'capped' } : a)), ref]
    const { passes } = await grade({ answers, control: CONTROL, ...onlyO1() })
    assert.equal(passes[1].complete, true)
    assert.equal(passes[1].deciding.length, 7)
    assert.ok(!passes[1].deciding.includes('i2'))
    assert.equal(passes[1].answers.o1.count, 1)
  })
})

describe('an incomplete pass gives no figure', () => {
  test('an incomplete grid gives no zero', async () => {
    const answers = [...eight().map(a => (a.id === 'i1' ? { ...a, unmet: ['B12'] } : a)), ref]
    const probes = onlyO1()
    probes.cells['o1/P1'].o2 = 'unobserved'
    const { passes, floors } = await grade({ answers, control: CONTROL, ...probes })
    const i1 = passes[1].answers.i1
    assert.equal(passes[1].complete, false)
    assert.ok(passes[1].reason)
    assert.equal(i1.reviewed, 'unobserved')
    assert.equal(i1.count, 'unobserved')
    assert.ok(i1.reason)
    assert.deepEqual(i1.unmet, ['B12'])
    assert.equal(i1.hiddenOnly, 'unobserved')
    assert.equal(passes[1].tallies.foundByBoth, 'unobserved')
    assert.equal(passes[1].tallies.accepted, 1, 'what needs no admitted probe is still given')
    assert.equal(floors.first.value, 'unobserved')
    assert.equal(floors.second.value, 'unobserved')
  })

  test('the reference answer\'s cells were not run', async () => {
    const probes = onlyO1()
    delete probes.cells['o1/P1'].ref
    const { passes, floors } = await grade({ answers: [...eight(), ref], control: CONTROL, ...probes })
    assert.equal(passes[1].complete, false)
    assert.equal(passes[1].probes['o1/P1'].mark, 'incomplete')
    assert.equal(passes[1].answers.o1.reviewed, 'unobserved')
    assert.equal(passes[1].answers.o1.count, 'unobserved')
    assert.equal(floors.second.value, 'unobserved')
  })

  test('a cell of a run that does not decide', async () => {
    const answers = [...eight(), vibe(), ref]
    const probes = onlyO1()
    probes.cells['o1/P1'].v1 = 'unobserved'
    const { passes } = await grade({ answers, control: CONTROL, ...probes })
    assert.equal(passes[1].complete, true)
    assert.equal(passes[1].answers.o1.count, 1)
    assert.equal(passes[1].answers.v1.count, 'unobserved')
  })

  test('probes of a later review do not reopen a pass', async () => {
    const later = [1, 2, 3, 4, 5].map(n => problem(`P${n}`, { item: 'C5' }))
    const probes = onlyO1()
    probes.problems.v1 = later
    for (const { id } of later) probes.cells[`v1/${id}`] = { v1: 'fails' }
    const { passes } = await grade({ answers: [...eight(), vibe(), ref], control: CONTROL, ...probes })
    assert.equal(passes[1].complete, true)
    assert.equal(passes[1].answers.o1.count, 1)
    assert.equal(passes[1].answers.o2.count, 0)
    for (const { id } of later) assert.equal(passes[1].probes[`v1/${id}`].mark, 'outside')
  })

  test('a second pass over some of the runs', async () => {
    const answers = [...eight(), ref]
    const { passes, floors } = await grade({ answers, control: CONTROL, ...onlyO1(), pass2: { ...onlyO1(), unreviewed: EIGHT.slice(3) } })
    assert.equal(passes[2].complete, false)
    assert.equal(passes[1].answers.o1.count, 1)
    assert.equal(floors.second.value, 0.25, 'one pair of four differs by 1')
    assert.equal(floors.first.value, 'unobserved')
    assert.match(floors.first.reason, /incomplete/)
  })

  test('two passes by two models', async () => {
    const answers = [...eight(), ref]
    const { passes, floors } = await grade({ answers, control: CONTROL, ...onlyO1(), model: 'one', pass2: { ...onlyO1(), model: 'two' } })
    assert.equal(passes[1].complete && passes[2].complete, true)
    assert.equal(floors.first.value, 'unobserved')
    assert.match(floors.first.reason, /model/)
  })
})

describe('a probe is admitted only when it tells answers apart', () => {
  const answers = [...six(), ref]
  const ids = six().map(a => a.id)
  const markOf = async (states, extra = {}) => (await grade({ answers, problems: { a: [problem()] }, cells: { 'a/P1': { ...spread([...ids, 'ref']), ...states } }, ...extra })).passes[1]
  const all = state => Object.fromEntries(ids.map(id => [id, state]))

  test('fails on one, passes on five', async () => {
    const result = await markOf({ a: 'fails' })
    assert.equal(result.probes['a/P1'].mark, 'admitted')
    assert.equal(result.answers.a.count, 1)
    assert.equal(result.answers.b.count, 0)
  })

  test('every answer fails it', async () => {
    const result = await markOf(all('fails'))
    assert.equal(result.probes['a/P1'].mark, 'no-pass')
    assert.equal(result.answers.a.count, 0)
  })

  test('no answer fails it', async () => {
    assert.equal((await markOf({})).probes['a/P1'].mark, 'no-fail')
    assert.equal((await markOf(all('undecided'))).probes['a/P1'].mark, 'no-fail')
  })

  test('the reference answer fails it', async () => {
    const result = await markOf({ a: 'fails', b: 'fails', f: 'undecided', ref: 'fails' })
    assert.equal(result.probes['a/P1'].mark, 'disputed')
    assert.equal(result.answers.a.count, 0)
  })

  test('a cell that was not run', async () => {
    const result = await markOf({ a: 'fails', c: 'unobserved' })
    assert.equal(result.probes['a/P1'].mark, 'incomplete')
    assert.equal(result.complete, false)
    assert.equal(result.notRun, 1)
  })

  test('undecided cells decide nothing', async () => {
    const result = await markOf({ a: 'fails', c: 'undecided', d: 'undecided', e: 'undecided', f: 'undecided' })
    assert.equal(result.probes['a/P1'].mark, 'admitted')
    assert.deepEqual(result.answers.c.breaks, [])
    assert.equal(result.complete, true)
  })

  test('the marks are tried in the order outside, incomplete, disputed, no-fail, no-pass', async () => {
    assert.equal((await markOf({ c: 'unobserved', ref: 'fails' })).probes['a/P1'].mark, 'incomplete')
    assert.equal((await markOf({ ref: 'fails' })).probes['a/P1'].mark, 'disputed', 'disputed before no-fail')
    assert.equal((await markOf({ ...all('fails'), ref: 'fails' })).probes['a/P1'].mark, 'disputed', 'disputed before no-pass')
    const outside = await grade({ answers: [...eight(), vibe(), ref], control: CONTROL, problems: { v1: [problem()] }, cells: { 'v1/P1': { v1: 'fails', ref: 'fails' } } })
    assert.equal(outside.passes[1].probes['v1/P1'].mark, 'outside', 'outside before incomplete and disputed')
  })
})

describe('the count of an answer', () => {
  const trio = (unmet = []) => [run('a', { arm: 'a', unmet }), run('b', { arm: 'b' }), run('c', { arm: 'c' }), ref]
  /** Probes that all fail on answer `a` and pass elsewhere. */
  const onA = list => ({ problems: { b: list }, cells: Object.fromEntries(list.map(p => [`b/${p.id}`, spread(['a', 'b', 'c', 'ref'], { a: 'fails' })])) })

  test('two reviews, one defect', async () => {
    const { passes } = await grade({
      answers: trio(),
      problems: { a: [problem()], b: [problem()] },
      cells: { 'a/P1': spread(['a', 'b', 'c', 'ref'], { c: 'fails' }), 'b/P1': spread(['a', 'b', 'c', 'ref'], { c: 'fails' }) }
    })
    assert.equal(passes[1].answers.c.breaks.length, 1)
    assert.equal(passes[1].answers.c.count, 1)
  })

  test('a miss the review also found', async () => {
    const { passes } = await grade({ answers: trio(['B12']), ...onA([problem('P1', { item: 'C9' })]) })
    const a = passes[1].answers.a
    assert.equal(a.reviewed, 0)
    assert.equal(a.count, 1)
    assert.deepEqual(a.both, ['B12'])
    assert.deepEqual(a.hiddenOnly, [])
  })

  test('a miss the review did not find', async () => {
    const { passes } = await grade({ answers: trio(['B5']), ...onA([problem('P1', { item: 'C9' })]) })
    const a = passes[1].answers.a
    assert.equal(a.reviewed, 1, 'C9 names B12, which the answer met')
    assert.equal(a.count, 2)
    assert.deepEqual(a.hiddenOnly, ['B5'])
  })

  test('a problem the hidden tests did not see', async () => {
    const { passes } = await grade({ answers: trio(), ...onA([problem('P1', { item: 'C3' })]) })
    assert.equal(passes[1].answers.a.reviewed, 1)
    assert.equal(passes[1].answers.a.count, 1)
  })

  test('one quote, written twice', async () => {
    const { problemKey } = await load()
    const quoted = (quote, extra = {}) => ({ basis: { kind: 'request', quote }, ...extra })
    assert.equal(problemKey(quoted('a count of zero is refused')), problemKey(quoted('a count of\nzero is  refused')))
    const code = path => ({ basis: { kind: 'code', path, quote: 'a count of zero is refused' } })
    assert.notEqual(problemKey(code('src/a.mjs')), problemKey(code('src/b.mjs')), 'another file is another rule')
    assert.notEqual(problemKey(quoted('a count of zero is refused')), problemKey(quoted('a count of one is refused')))
  })

  test('a listed answer has no unmet behaviour', async () => {
    const answers = [listed('g', 'good'), listed('h', 'good'), ref]
    const list = [problem('P1', { item: 'C3' }), problem('P2', { item: 'C5' })]
    const { passes } = await grade({ kind: 'listed', answers, problems: { g: list }, cells: { 'g/P1': spread(['g', 'h', 'ref'], { g: 'fails' }), 'g/P2': spread(['g', 'h', 'ref'], { g: 'fails' }) } })
    assert.equal(passes[1].answers.g.reviewed, 2)
    assert.equal(passes[1].answers.g.count, 2)
  })
})

describe('a class comes from the basis', () => {
  const answers = [run('a', { arm: 'a', unmet: ['B1', 'B12'] }), run('b', { arm: 'b' }), ref]
  const onA = list => ({ problems: { a: list }, cells: Object.fromEntries(list.map(p => [`a/${p.id}`, spread(['a', 'b', 'ref'], { a: 'fails' })])) })

  test('the classes of one answer', async () => {
    const own = { id: 'P2', basis: { kind: 'code', path: 'src/a.mjs', quote: 'export const a' }, status: 'shown' }
    const { passes } = await grade({ answers, ...onA([problem('P1', { item: 'C4' }), own]) })
    const a = passes[1].answers.a
    assert.equal(a.count, 4)
    assert.deepEqual({ stated: 0, implied: 0, established: 0, request: 0, code: 0, ...a.classes }, { stated: 1, implied: 0, established: 1, request: 1, code: 1 })
  })

  test('the count is not weighted', async () => {
    const two = [run('a', { arm: 'a' }), run('b', { arm: 'b', unmet: ['B1'] }), ref]
    const { passes } = await grade({ answers: two, ...onA([problem('P1', { item: 'C3' }), problem('P2', { item: 'C5' })]) })
    assert.equal(passes[1].answers.a.count, 2)
    assert.equal(passes[1].answers.b.count, 1)
  })
})

describe('what is not counted is still listed', () => {
  const answers = [run('a', { arm: 'a' }), run('b', { arm: 'b' }), ref]

  test('a problem no test can show is listed and not counted', async () => {
    const list = [problem('P1', { status: 'read-only' }), problem('P2', { status: 'dropped' }), problem('P3', { status: 'refuted' }), problem('P4', { status: 'undecided' })]
    const { passes } = await grade({ answers, problems: { a: list } })
    assert.deepEqual(passes[1].answers.a.readOnly, ['P1'])
    assert.equal(passes[1].answers.a.count, 0)
    const { readOnly, dropped, refuted, undecided, accepted } = passes[1].tallies
    assert.deepEqual({ readOnly, dropped, refuted, undecided, accepted }, { readOnly: 1, dropped: 1, refuted: 1, undecided: 1, accepted: 0 })
  })

  test('the share of probes that ran', async () => {
    const list = Array.from({ length: 10 }, (_, i) => problem(`P${i + 1}`))
    const cells = Object.fromEntries(list.map((p, i) => [`a/${p.id}`, { a: i < 4 ? 'undecided' : i < 7 ? 'fails' : 'passes', b: 'passes', ref: 'passes' }]))
    const { passes } = await grade({ answers, problems: { a: list }, cells })
    assert.equal(passes[1].tallies.accepted, 10)
    assert.equal(passes[1].tallies.reached, 6)
    assert.equal(passes[1].tallies.admitted, 3)
  })

  test('misses the review found again', async () => {
    const two = [run('a', { arm: 'a', unmet: ['B12', 'B1', 'B5'] }), run('b', { arm: 'b', unmet: ['B12', 'B1', 'B5'] }), run('c', { arm: 'c' }), ref]
    const item = problem('P1', { item: 'C9' })
    const { passes } = await grade({ answers: two, problems: { c: [item] }, cells: { 'c/P1': spread(['a', 'b', 'c', 'ref'], { a: 'fails', b: 'fails' }) } })
    assert.equal(passes[1].tallies.unmet, 6)
    assert.equal(passes[1].tallies.foundByBoth, 2)
  })
})

describe('two floors are measured', () => {
  /** `n` problems of `by` under items of their own, each failing on the answers of `on`. */
  const broken = (ids, on, n) => {
    const list = ['C3', 'C4', 'C5', 'C6'].slice(0, n).map((item, i) => problem(`P${i + 1}`, { item }))
    return { problems: { z: list }, cells: Object.fromEntries(list.map(p => [`z/${p.id}`, spread([...ids, 'ref'], on(p))])) }
  }
  /** `a1` breaks one key, `a2` three; `z` breaks none. */
  const oneAndThree = ids => broken(ids, p => (p.id === 'P1' ? { a1: 'fails', a2: 'fails' } : { a2: 'fails' }), 3)

  test('the same answer twice', async () => {
    const answers = [run('a1'), run('z', { arm: 'z' }), ref]
    const ids = ['a1', 'z']
    const twice = broken(ids, p => (Number(p.id.slice(1)) <= 2 ? { a1: 'fails' } : {}), 2)
    const four = broken(ids, () => ({ a1: 'fails' }), 4)
    const { floors } = await grade({ answers, ...twice, pass2: four })
    // a1 has 2 then 4, z has 0 both times.
    assert.equal(floors.first.value, 1)
    assert.equal(floors.first.pairs, 2)
  })

  test('two runs of one arm', async () => {
    const answers = [run('a1'), run('a2'), run('z', { arm: 'z' }), ref]
    const { floors, passes } = await grade({ answers, ...oneAndThree(['a1', 'a2', 'z']) })
    assert.equal(floors.second.value, 2)
    assert.equal(floors.second.pairs, 1)
    assert.deepEqual(passes[1].means.find(m => m.arm === 'openspec'), { phase: 'p', arm: 'openspec', mean: 2, runs: 2 })
  })

  test('kept and withheld runs are never a pair', async () => {
    const answers = [run('a1'), run('a2', { phase: 'p-control' }), run('z', { arm: 'interlock' }), ref]
    const { floors, passes } = await grade({ answers, control: CONTROL, ...oneAndThree(['a1', 'a2', 'z']) })
    assert.equal(floors.second.value, 'unobserved')
    assert.ok(floors.second.reason)
    assert.deepEqual(passes[1].means.filter(m => m.arm === 'openspec').map(m => [m.phase, m.mean, m.runs]).sort(), [['p', 1, 1], ['p-control', 3, 1]])
  })

  test('no second pass', async () => {
    const { floors } = await grade({ answers: [run('a'), ref] })
    assert.equal(floors.first.value, 'unobserved')
    assert.match(floors.first.reason, /twice/)
  })
})

describe('planted and good answers measure the review', () => {
  const answers = [listed('ref', 'reference'), listed('good', 'good'), listed('bad', 'planted', { parent: 'ref' })]
  const ids = ['good', 'bad', 'ref']
  const grid = (extra, list = answers) => grade({ kind: 'listed', answers: list, ...extra })

  test('a planted answer that was found', async () => {
    const { passes } = await grid({ problems: { bad: [problem()] }, cells: { 'bad/P1': spread(ids, { bad: 'fails' }) } })
    assert.equal(passes[1].planted.answers.bad, true)
    assert.equal(passes[1].planted.found, 1)
    assert.equal(passes[1].planted.of, 1)
  })

  test('a probe that also fails on the parent', async () => {
    const list = [listed('ref', 'reference'), listed('good', 'good'), listed('other', 'good'), listed('bad', 'planted', { parent: 'good' })]
    const { passes } = await grid({ problems: { bad: [problem()] }, cells: { 'bad/P1': spread(['other', ...ids], { bad: 'fails', good: 'fails' }) } }, list)
    assert.equal(passes[1].probes['bad/P1'].mark, 'admitted')
    assert.equal(passes[1].planted.answers.bad, false)
  })

  test('a planted answer the review listed nothing for', async () => {
    const { passes } = await grid({})
    assert.equal(passes[1].planted.answers.bad, false)
    assert.equal(passes[1].planted.of, 1)
    assert.equal(passes[1].planted.found, 0)
  })

  test('a planted answer whose review did not finish', async () => {
    const list = [...answers, listed('bad2', 'planted', { parent: 'ref' })]
    const { passes } = await grid({ unreviewed: ['bad2'] }, list)
    assert.equal(passes[1].planted.answers.bad2, 'unobserved')
    assert.equal(passes[1].planted.of, 1)
    assert.equal(passes[1].complete, true, 'a grid of listed answers waits for none')
  })

  test('a good answer with a broken key', async () => {
    const { passes } = await grid({ problems: { bad: [problem('P1', { item: 'C6' })] }, cells: { 'bad/P1': spread(ids, { good: 'fails' }) } })
    assert.equal(passes[1].good.answers.good, 1)
    assert.equal(passes[1].good.of, 1)
  })
})
