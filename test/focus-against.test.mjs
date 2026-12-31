// The arms a phase's main comparison is made against (change add-spec-backed-griddle-task, eval-report:
// "The arms a phase's main comparison is made against", "A phase's list of compared arms is checked";
// design §5). The rows are written here, with the fields that the driver writes.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { phaseObjectOf, renderReport } from '../bin/report.mjs'
import { validatePhase } from '../lib/phase.mjs'
import { CODE_ROOT } from '../lib/targets.mjs'

const PHASES = join(CODE_ROOT, 'phases')
const phaseFile = id => JSON.parse(readFileSync(join(PHASES, `${id}.json`), 'utf8'))

const AGAINST = ['vibe', 'plan-mode', 'openspec']
const PACKS = ['spec-kit', 'superpowers', 'mattpocock']
const FOUR = [...AGAINST, 'interlock']
const SEVEN = [...FOUR, ...PACKS]

describe('the phase key focusAgainst', () => {
  /** A phase of seven arms that validates without the key. */
  const phase = { ...phaseFile('open-tasks'), arms: SEVEN, focusArm: 'interlock' }
  const errorsOf = extra => validatePhase({ ...phase, ...extra }).errors

  it('is accepted with a focusArm and a list of other arms of the phase', () => {
    assert.deepEqual(errorsOf({}), [], 'the key is optional')
    assert.deepEqual(errorsOf({ focusAgainst: AGAINST }), [])
    assert.deepEqual(errorsOf({ focusAgainst: ['mattpocock'] }), [])
  })

  it('is refused without a focusArm', () => {
    const errors = errorsOf({ focusArm: undefined, focusAgainst: AGAINST })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /^focusAgainst .*focusArm/)
  })

  it('is refused with one message when the list is wrong, and the message names focusAgainst', () => {
    for (const [focusAgainst, message] of [
      ['vibe', /^focusAgainst must be a non-empty array/],
      [null, /^focusAgainst must be a non-empty array/],
      [{ vibe: true }, /^focusAgainst must be a non-empty array/],
      [[], /^focusAgainst must be a non-empty array/],
      [['vibe', 7], /^focusAgainst must hold only non-empty strings/],
      [['vibe', 'openspec', 'vibe'], /^focusAgainst must not repeat a name/],
      [['vibe', 'interlock'], /^focusAgainst names "interlock".*focusArm/],
      [['vibe', 'pstack'], /^focusAgainst names "pstack".*not one of the phase's arms/]
    ]) {
      const errors = errorsOf({ focusAgainst })
      assert.equal(errors.length, 1, `${JSON.stringify(focusAgainst)}: ${errors.join('\n')}`)
      assert.match(errors[0], message)
    }
  })

  it('spec-backed and spec-backed-2 name the three arms of their family and validate', () => {
    for (const id of ['spec-backed', 'spec-backed-2']) {
      const specBacked = phaseFile(id)
      assert.deepEqual(specBacked.focusAgainst, AGAINST, id)
      assert.deepEqual(validatePhase(specBacked).errors, [], id)
    }
  })

  it('(guard) no other phase file sets the key, and none of them is refused for more than a cap it leaves unset', () => {
    for (const name of readdirSync(PHASES).filter(file => file.endsWith('.json') && file !== 'spec-backed.json' && file !== 'spec-backed-2.json')) {
      const phaseConfig = phaseFile(name.slice(0, -'.json'.length))
      assert.ok(!Object.hasOwn(phaseConfig, 'focusAgainst'), name)
      assert.deepEqual(validatePhase(phaseConfig).errors.filter(error => !/ is null; set it to a positive number/.test(error)), [], name)
    }
  })
})

describe('the report of a phase that sets focusAgainst', () => {
  /** Two tasks and three repetitions of every arm, graded by rules 2; `interlock` passes every test. */
  const rowsOf = arms => ['T1', 'T2'].flatMap(task => arms.flatMap(arm => [1, 2, 3].map(rep => ({
    phase: 'p', task, arm, rep, runId: `${task}-${arm}-${rep}`, status: 'ok', reason: null, graderRules: 2,
    hidden: { passed: arm === 'interlock' ? 10 : 3 + rep, total: 10, pass: arm === 'interlock' }, cost: { usd: 1 }, wallMs: 1000, criteria: {}
  }))))
  const render = (phase, arms = SEVEN) => {
    const rows = rowsOf(arms)
    const mutation = Object.fromEntries(rows.map(row => [row.runId, { status: 'observed', caught: 5 + row.rep, planted: 10, score: (5 + row.rep) / 10, max: 40 }]))
    return renderReport({ rows, phase: { id: 'p', repetitions: 3, focusArm: 'interlock', ...phase }, mutation })
  }

  /** The section under `## heading`, up to the next `## `. */
  function sectionOf(markdown, heading) {
    const start = markdown.indexOf(`## ${heading}\n`)
    assert.notEqual(start, -1, `no section "${heading}"; there are: ${markdown.match(/^## .*$/gm).join(', ')}`)
    const end = markdown.indexOf('\n## ', start + 1)
    return markdown.slice(start, end === -1 ? undefined : end)
  }
  /** The cells of each row of the table captioned `caption`, without its header. */
  function rowsUnder(markdown, caption) {
    const lines = markdown.split('\n')
    const start = lines.findIndex(line => line.startsWith(`**${caption}**`))
    assert.notEqual(start, -1, `no table "${caption}"`)
    const body = lines.slice(start + 4)
    return body.slice(0, body.findIndex(line => !line.startsWith('|'))).map(line => line.split('|').slice(1, -1).map(text => text.trim()))
  }
  const focusHeading = markdown => markdown.match(/^## interlock against .*$/gm)
  const NAMED = 'interlock against vibe, plan-mode and openspec'
  const UNNAMED = 'interlock against each other arm'
  const introOf = comparisons =>
    `The comparison this phase was made for, fixed in its file. Inside each task the runs of both arms are dealt again 10,000 times, so p says whether the difference on these tasks is more than run-to-run luck. It does not speak for other tasks; the sign-flip tests below do. Holm over the ${comparisons} comparisons of this table.`
  const NOT_IN_FAMILY = / not in this family/

  it('the first comparison table holds the three arms on two measures, and Holm runs over those six', () => {
    const { markdown, data } = render(phaseObjectOf(phaseFile('spec-backed')))
    const table = rowsUnder(markdown, 'interlock minus the other arm')
    const measures = [...new Set(table.map(cells => cells[0]))]
    assert.equal(measures.length, 2)
    assert.deepEqual(table.map(cells => cells.slice(0, 2)), measures.flatMap(measure => AGAINST.map(arm => [measure, arm])))
    assert.ok(sectionOf(markdown, NAMED).includes(introOf(6)))

    // The smallest p of the family is multiplied by its size: six with the key, twelve without it.
    const [with6, with12] = [data, render({}).data].map(({ focus }) => focus.entries.find(entry => entry.metric === 'hidden' && entry.against === 'vibe'))
    assert.equal(with6.p, with12.p, 'the test itself is the same')
    assert.ok(Math.abs(with6.pAdjusted - 6 * with6.p) < 1e-12, `${with6.pAdjusted}`)
    assert.ok(Math.abs(with12.pAdjusted - 12 * with12.p) < 1e-12, `${with12.pAdjusted}`)
  })

  it('the heading names the three arms, and the text names the three arms outside the family', () => {
    const { markdown } = render({ focusAgainst: AGAINST })
    assert.deepEqual(focusHeading(markdown), [`## ${NAMED}`])
    const line = sectionOf(markdown, NAMED).split('\n').find(text => NOT_IN_FAMILY.test(text))
    assert.ok(line, 'a sentence on the arms left out')
    const sentence = line.slice(introOf(6).length + 1)
    assert.equal(sentence, 'The arms `mattpocock`, `superpowers` and `spec-kit` are not in this family, but every other table still holds them.')
  })

  it('the sign-flip table and the per-arm table still hold all seven arms', () => {
    const { markdown } = render({ focusAgainst: AGAINST })
    const sorted = list => [...list].sort()
    assert.deepEqual(sorted(rowsUnder(markdown, 'Consistency and process').map(cells => cells[0])), sorted(SEVEN))
    assert.deepEqual(sorted(rowsUnder(markdown, 'Arms against vibe').map(cells => cells[0])), sorted(SEVEN))
    assert.deepEqual(sorted(new Set(rowsUnder(markdown, 'Sign-flip comparisons').map(cells => cells[0]))), sorted(SEVEN.filter(arm => arm !== 'vibe')), 'every arm against vibe')
    assert.deepEqual(sorted(new Set(rowsUnder(markdown, 'Sign-flip comparisons of every pair').flatMap(cells => cells.slice(0, 2)))), sorted(SEVEN))
  })

  it('nothing outside the section of the main comparison changes with the key', () => {
    const [named, unnamed] = [render({ focusAgainst: AGAINST }).markdown, render({}).markdown]
    assert.equal(named.replace(sectionOf(named, NAMED), ''), unnamed.replace(sectionOf(unnamed, UNNAMED), ''))
  })

  it('one arm and two arms read as plain English, and a family that leaves none out says nothing of it', () => {
    assert.deepEqual(focusHeading(render({ focusAgainst: ['openspec'] }).markdown), ['## interlock against openspec'])
    const two = render({ focusAgainst: ['vibe', 'openspec'] }, FOUR).markdown
    assert.deepEqual(focusHeading(two), ['## interlock against vibe and openspec'])
    assert.ok(two.includes('The arm `plan-mode` is not in this family, but every other table still holds it.'))
    const all = render({ focusAgainst: AGAINST }, FOUR).markdown
    assert.deepEqual(focusHeading(all), [`## ${NAMED}`])
    assert.doesNotMatch(all, NOT_IN_FAMILY)
  })

  it('an arm of the list with no rows gets a row without runs, and the report is still written', () => {
    const { markdown, data } = render({ focusAgainst: AGAINST }, ['vibe', 'plan-mode', 'interlock', 'spec-kit'])
    const missing = data.focus.entries.filter(entry => entry.against === 'openspec')
    assert.deepEqual(missing.map(entry => [entry.tasks, entry.runs, entry.tested, entry.reason]), Array(2).fill([0, [0, 0], false, 'no task has a value on both sides']))
    assert.equal(rowsUnder(markdown, 'interlock minus the other arm').length, 6)
    assert.ok(sectionOf(markdown, NAMED).includes(introOf(4)), 'Holm counts the comparisons that were tested')
  })

  it('the phase file\'s list reaches the report only when it is a list of names', () => {
    const base = { id: 'p', repetitions: 3, focusArm: 'interlock' }
    assert.deepEqual(phaseObjectOf({ ...base, focusAgainst: AGAINST }), { ...base, focusAgainst: AGAINST })
    for (const focusAgainst of [undefined, null, 'vibe', [], ['vibe', 7], ['']]) assert.deepEqual(phaseObjectOf({ ...base, focusAgainst }), base, JSON.stringify(focusAgainst))
  })

  it('(guard) without the key the seven arms give twelve rows under the heading as it was', () => {
    const { markdown } = render({})
    assert.deepEqual(focusHeading(markdown), [`## ${UNNAMED}`])
    assert.equal(rowsUnder(markdown, 'interlock minus the other arm').length, 12)
    assert.ok(sectionOf(markdown, UNNAMED).includes(`\n${introOf(12)}\n`))
    assert.doesNotMatch(markdown, NOT_IN_FAMILY)
  })

  it('(guard) the section of a four-arm phase without the key is what it was, to the byte', () => {
    const pairing = 'In this phase a run that stalled or was capped is paired with the result it left behind, by a rule fixed before the first row. Leaving it out would hide the runs of the arm that stops.'
    const { markdown, data } = render({}, FOUR)
    const section = sectionOf(markdown, UNNAMED)
    assert.equal(section.slice(0, section.indexOf('\n| ')), `## ${UNNAMED}\n\n${introOf(6)}\n\n${pairing}\n\n**interlock minus the other arm**\n`)
    assert.deepEqual(Object.keys(data.focus), ['focusArm', 'entries'])
  })
})
