// The keys of a phase that the report and the review read, in lib/phase.mjs, and the driver's first
// precondition on them (specs: run-driver, eval-report "A phase names its control" and "A phase names
// its plain side", outcome-grading "A phase plants a fault at every site", answer-review "A phase's
// pinned checklist is the one used", task-catalog).
//
//   validatePhase(phase)                     checks `onceFor`, `reviewedProblems`, `reviewChecklists`,
//                                            `mainMeasure`, `plainArms`, `everyFaultSite`
//   interleave({ tasks, arms, repetitions, onceFor })
//   controlProblems(phase, controlPhase) -> string[]   each begins with or names `control` and what differs
//
// Arm copies come from arms/, so the driver loads them as it does in a real phase. No `claude` is on
// the PATH: a phase that passes the first precondition is refused at the second.

import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { preflight } from '../bin/run.mjs'
import * as phaseLib from '../lib/phase.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-phase-keys-')))
after(() => rmSync(scratch, { recursive: true, force: true }))

const HASH = 'a'.repeat(64)
const SIX = ['vibe', 'plan-mode', 'openspec', 'interlock', 'spec-kit', 'superpowers']
const TWO = ['openspec', 'interlock']

const phaseOf = (extra = {}) => ({
  id: 'main', arms: SIX, tasks: ['T1', 'T2'], repetitions: 2, onceFor: ['vibe', 'plan-mode', 'spec-kit', 'superpowers'],
  model: 'claude-opus-5-6', effort: 'high', cli: '9.9.9', permissionMode: 'bypassPermissions', authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
  workRoot: join(scratch, 'work'), conditions: ['git-identity'], graderRules: 2, livingSpecsFor: TWO, control: 'kept-out',
  reviewChecklists: { T1: HASH }, ceilingUsd: 400, stepBudgetUsd: 100, stepMaxTurns: 2000, stepWallClockMinutes: 240, gateRepeatLimit: 3,
  ...extra
})
const controlOf = (extra = {}) => {
  const { onceFor, control, ...rest } = phaseOf()
  return { ...rest, id: 'kept-out', smoke: true, arms: TWO, livingSpecsFor: [], ceilingUsd: 200, ...extra }
}

const errorsOf = extra => phaseLib.validatePhase(phaseOf(extra)).errors

let made = 0
/** A harness root holding the phase, its control when one is given, and the files of `folders`. */
function rootOf({ phase, control = null, folders = ['T1', 'T2'] }) {
  made += 1
  const root = join(scratch, `root-${made}`)
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const arm of new Set([...phase.arms, ...(control?.arms ?? [])])) cpSync(join(REPO, 'arms', arm), join(root, 'arms', arm), { recursive: true })
  for (const task of folders) for (const file of ['task.json', 'brief.md', 'contract.md']) put(`tasks/${task}/${file}`, '{}\n')
  put(`phases/${phase.id}.json`, JSON.stringify(phase))
  if (control) put(`phases/${control.id}.json`, JSON.stringify(control))
  return root
}

/** The refusal of the driver for this root, with no `claude` to be found. */
async function refusalOf(root, id = 'main') {
  let error
  await preflight({ root, phasePath: join(root, 'phases', `${id}.json`), env: { HOME: scratch, PATH: join(scratch, 'no-bin') }, log: () => {} })
    .then(() => assert.fail('the driver accepted the phase'), thrown => { error = thrown })
  return error
}

describe('a phase names its control', () => {
  test('a control that fits', async () => {
    const phase = phaseOf()
    const control = controlOf()
    assert.deepEqual(phaseLib.controlProblems(phase, control), [], 'another ceiling and a smoke mark are allowed')
    assert.deepEqual(phaseLib.validatePhase(phase).errors, [])
    assert.deepEqual(phaseLib.validatePhase(control).errors, [])
    const error = await refusalOf(rootOf({ phase, control }))
    assert.equal(error.step, 2, error.message)
  })

  test('a control with another task list', async () => {
    const error = await refusalOf(rootOf({ phase: phaseOf(), control: controlOf({ tasks: ['T1'] }) }))
    assert.equal(error.step, 1, error.message)
    assert.match(error.message, /control/)
    assert.match(error.message, /tasks/)
  })

  test('a control that differs in a pin, a cap or its arms is refused, naming what differs', () => {
    for (const [extra, names] of [
      [{ repetitions: 1 }, /repetitions/],
      [{ model: 'claude-opus-5-5' }, /model/],
      [{ effort: 'low' }, /effort/],
      [{ cli: '9.9.8' }, /cli/],
      [{ conditions: ['test-workers'] }, /conditions/],
      [{ graderRules: 1 }, /graderRules/],
      [{ stepBudgetUsd: 50 }, /stepBudgetUsd/],
      [{ stepMaxTurns: 100 }, /stepMaxTurns/],
      [{ stepWallClockMinutes: 60 }, /stepWallClockMinutes/],
      [{ arms: ['openspec', 'pstack'] }, /pstack/]
    ]) {
      const problems = phaseLib.controlProblems(phaseOf(), controlOf(extra))
      assert.equal(problems.length, 1, `${JSON.stringify(extra)}: ${problems.join('\n')}`)
      assert.match(problems[0], /control/)
      assert.match(problems[0], names)
    }
  })

  test('a control that keeps the specs for an arm', () => {
    const [problem] = phaseLib.controlProblems(phaseOf(), controlOf({ livingSpecsFor: ['openspec'] }))
    assert.match(problem, /control/)
    assert.match(problem, /openspec/)
  })

  test('a phase that keeps no specs for an arm of its control is refused', () => {
    const [problem] = phaseLib.controlProblems(phaseOf({ livingSpecsFor: ['openspec'] }), controlOf())
    assert.match(problem, /control/)
    assert.match(problem, /interlock/)
  })

  test('a control with another checklist pin', () => {
    for (const reviewChecklists of [{ T1: 'b'.repeat(64) }, undefined]) {
      const [problem] = phaseLib.controlProblems(phaseOf(), controlOf({ reviewChecklists }))
      assert.match(problem, /control/)
      assert.match(problem, /reviewChecklists/)
    }
  })

  test('a control arm that runs once', () => {
    for (const [phase, control] of [
      [phaseOf({ onceFor: ['vibe', 'openspec'] }), controlOf()],
      [phaseOf(), controlOf({ onceFor: ['openspec'] })]
    ]) {
      const [problem] = phaseLib.controlProblems(phase, control)
      assert.match(problem, /control/)
      assert.match(problem, /onceFor/)
      assert.match(problem, /openspec/)
    }
  })

  test('a control that is missing', async () => {
    const error = await refusalOf(rootOf({ phase: phaseOf() }))
    assert.equal(error.step, 1, error.message)
    assert.match(error.message, /control/)
    assert.match(error.message, /kept-out\.json/)
  })
})

describe('reviewedProblems and reviewChecklists', () => {
  test('a value that is neither', () => {
    for (const reviewedProblems of ['yes', true, null]) {
      const errors = errorsOf({ reviewedProblems })
      assert.equal(errors.length, 1, `${reviewedProblems}: ${errors.join('\n')}`)
      assert.match(errors[0], /reviewedProblems/)
      assert.match(errors[0], /measure/)
      assert.match(errors[0], /leads/)
    }
    for (const reviewedProblems of ['measure', 'leads']) assert.deepEqual(errorsOf({ reviewedProblems }), [])
  })

  test('a pin for a task the phase does not hold', () => {
    const errors = errorsOf({ reviewChecklists: { T1: HASH, T9: HASH } })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /reviewChecklists/)
    assert.match(errors[0], /T9/)
  })

  test('a pin that is not 64 hexadecimal characters is refused, and so is a value that is no object', () => {
    for (const value of ['a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), '', 7]) {
      const errors = errorsOf({ reviewChecklists: { T1: value } })
      assert.equal(errors.length, 1, `${value}: ${errors.join('\n')}`)
      assert.match(errors[0], /reviewChecklists/)
      assert.match(errors[0], /T1/)
    }
    const errors = errorsOf({ reviewChecklists: [HASH] })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /reviewChecklists/)
  })
})

describe('mainMeasure', () => {
  test('planted faults decide', async () => {
    for (const mainMeasure of ['behaviours', 'plantedFaults']) assert.deepEqual(errorsOf({ mainMeasure }), [])
    const phase = phaseOf({ mainMeasure: 'plantedFaults' })
    assert.deepEqual(phaseLib.controlProblems(phase, controlOf()), [], "the control's file need not hold the key")
    const error = await refusalOf(rootOf({ phase, control: controlOf() }))
    assert.equal(error.step, 2, error.message)
  })

  test('a value that is neither', () => {
    for (const mainMeasure of ['cost', true, null]) {
      const errors = errorsOf({ mainMeasure })
      assert.equal(errors.length, 1, `${mainMeasure}: ${errors.join('\n')}`)
      assert.match(errors[0], /mainMeasure/)
      assert.match(errors[0], /behaviours/)
      assert.match(errors[0], /plantedFaults/)
    }
  })

  test('a main measure without a control', () => {
    for (const mainMeasure of ['behaviours', 'plantedFaults']) {
      const errors = errorsOf({ mainMeasure, control: undefined })
      assert.equal(errors.length, 1, errors.join('\n'))
      assert.match(errors[0], /mainMeasure needs a control/)
    }
  })
})

describe('plainArms', () => {
  const PLAIN = { mainMeasure: 'plantedFaults', plainArms: ['vibe', 'plan-mode'], onceFor: ['spec-kit', 'superpowers'] }

  test('two plain arms', async () => {
    const phase = phaseOf(PLAIN)
    assert.deepEqual(phaseLib.validatePhase(phase).errors, [])
    assert.deepEqual(phaseLib.controlProblems(phase, controlOf()), [], 'the control needs no such key')
    const error = await refusalOf(rootOf({ phase, control: controlOf() }))
    assert.equal(error.step, 2, error.message)
  })

  test('a plain arm that keeps the specs', () => {
    const errors = errorsOf({ ...PLAIN, plainArms: ['vibe', 'openspec'] })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /plainArms/)
    assert.match(errors[0], /"openspec"/)
    assert.doesNotMatch(errors[0], /"vibe"/)
    assert.match(errors[0], /livingSpecsFor/)
  })

  test('a plain arm that runs once', () => {
    const errors = errorsOf({ ...PLAIN, onceFor: ['vibe', 'spec-kit'] })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /plainArms/)
    assert.match(errors[0], /"vibe"/)
    assert.match(errors[0], /an arm of the plain side runs as often as repetitions says/)
  })

  test('a plain side without what it needs', () => {
    const needs = extra => errorsOf({ ...PLAIN, ...extra }).filter(error => error.startsWith('plainArms'))
    const [control, ...others] = needs({ control: undefined })
    assert.match(control, /needs a control/)
    assert.deepEqual(others, [])
    for (const mainMeasure of [undefined, 'behaviours']) {
      const [measure, ...rest] = needs({ mainMeasure })
      assert.match(measure, /needs "mainMeasure": "plantedFaults"/)
      assert.deepEqual(rest, [])
    }
    const [specs, ...more] = needs({ livingSpecsFor: undefined })
    assert.match(specs, /needs livingSpecsFor/)
    assert.deepEqual(more, [])
    assert.equal(needs({ control: undefined, mainMeasure: undefined, livingSpecsFor: undefined }).length, 3, 'all are named at once')
  })

  test('a plain side in a smoke phase', () => {
    const errors = errorsOf({ ...PLAIN, smoke: true })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /plainArms/)
    assert.match(errors[0], /smoke/)
    assert.deepEqual(errorsOf({ ...PLAIN, smoke: false }), [])
    assert.deepEqual(errorsOf({ smoke: true }), [], 'a smoke phase without the key is as before')
  })

  test('a plain arm the phase does not hold is refused', () => {
    const errors = errorsOf({ ...PLAIN, plainArms: ['vibe', 'pstack'] })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /plainArms/)
    assert.match(errors[0], /"pstack"/)
  })

  test('a list that is empty, repeats a name or is no list is refused', () => {
    for (const plainArms of [[], ['vibe', 'vibe'], 'vibe', null]) {
      const errors = errorsOf({ ...PLAIN, plainArms })
      assert.equal(errors.length, 1, `${JSON.stringify(plainArms)}: ${errors.join('\n')}`)
      assert.match(errors[0], /plainArms/)
    }
  })
})

describe('everyFaultSite', () => {
  test('a phase and its control that both plant a fault at every site', async () => {
    const [phase, control] = [phaseOf({ everyFaultSite: true }), controlOf({ everyFaultSite: true })]
    for (const each of [phase, control]) assert.deepEqual(phaseLib.validatePhase(each).errors, [])
    const error = await refusalOf(rootOf({ phase, control }))
    assert.equal(error.step, 2, error.message)
  })

  test('the control lacks the key', async () => {
    for (const [phase, control] of [
      [phaseOf({ everyFaultSite: true }), controlOf()],
      [phaseOf(), controlOf({ everyFaultSite: true })]
    ]) {
      const error = await refusalOf(rootOf({ phase, control }))
      assert.equal(error.step, 1, error.message)
      assert.match(error.message, /control/)
      assert.match(error.message, /everyFaultSite/)
    }
  })

  test('a value that is not true', () => {
    for (const everyFaultSite of [60, false, 'true', null]) {
      const errors = errorsOf({ everyFaultSite })
      assert.equal(errors.length, 1, `${everyFaultSite}: ${errors.join('\n')}`)
      assert.match(errors[0], /everyFaultSite/)
    }
  })
})

describe('onceFor', () => {
  test('arms that run once', () => {
    const cells = phaseLib.interleave({ tasks: ['T1'], arms: ['A', 'B', 'C', 'D'], repetitions: 2, onceFor: ['A', 'D'] })
    assert.deepEqual(cells.map(c => `${c.arm}${c.rep}`), ['A1', 'B1', 'C1', 'D1', 'B2', 'C2'])
  })

  test('an arm the phase does not hold', () => {
    const errors = errorsOf({ onceFor: ['vibe', 'pstack'] })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /onceFor/)
    assert.match(errors[0], /pstack/)
  })

  test('every arm is named', () => {
    const errors = errorsOf({ onceFor: SIX })
    assert.equal(errors.length, 1, errors.join('\n'))
    assert.match(errors[0], /onceFor/)
    assert.match(errors[0], /repetitions/)
  })

  test('a list that is empty or repeats a name is refused', () => {
    for (const onceFor of [[], ['vibe', 'vibe'], 'vibe']) {
      const errors = errorsOf({ onceFor })
      assert.equal(errors.length, 1, `${JSON.stringify(onceFor)}: ${errors.join('\n')}`)
      assert.match(errors[0], /onceFor/)
    }
  })

  test('(guard) order for two tasks, three arms, two repetitions', () => {
    const cells = phaseLib.interleave({ tasks: ['T1', 'T3'], arms: ['A', 'B', 'C'], repetitions: 2 })
    assert.equal(cells.map(c => c.task).join(' '), 'T1 T1 T1 T1 T1 T1 T3 T3 T3 T3 T3 T3')
    assert.equal(cells.map(c => c.arm).join(' '), 'A B C B C A A B C B C A')
  })
})

describe('what stays as it was', () => {
  test('(guard) every shipped phase file validates as before', () => {
    const files = readdirSync(join(REPO, 'phases')).filter(name => name.endsWith('.json'))
    assert.ok(files.length > 0)
    for (const file of files) {
      const phase = phaseLib.normalizePhase(JSON.parse(readFileSync(join(REPO, 'phases', file), 'utf8')))
      assert.deepEqual(phaseLib.validatePhase(phase).errors.filter(error => !/ is null; set it to a positive number/.test(error)), [], file)
    }
  })

  test('(guard) the driver refuses a phase whose task has no folder under tasks/', async () => {
    const { control, onceFor, reviewChecklists, ...plain } = phaseOf()
    const root = rootOf({ phase: plain, folders: ['T1'] })
    assert.ok(!existsSync(join(root, 'tasks', 'T2')))
    const error = await refusalOf(root)
    assert.equal(error.step, 1, error.message)
    assert.match(error.message, /tasks\/T2\/task\.json is missing/)
  })
})
