// Pins the four open tasks and their two phases (change open-brief-tasks; task-catalog "The four
// open tasks", "The bug hunt", "Tracked files keep the answers to open tasks out"; eval-report
// "Open-task phases are shipped"; design 8, 9 and 10, D6 to D11).
//
// The tasks are authored outside this repository and adopted by the owner with one command. Until
// then `tasks/T11` does not exist and every case here skips, naming the command, as the griddle
// tests skip without a checkout. This file holds ids, kinds and facts only: no description of a
// planted bug, no kettle or griddle source line.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { validateTaskDir } from '../lib/catalog.mjs'
import { matchesAny, parseGlobList } from '../lib/globs.mjs'
import { pendingCells } from '../lib/ledger.mjs'
import { interleave, validatePhase } from '../lib/phase.mjs'
import { loadTargets } from '../lib/targets.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const COMMAND = 'node .cache/authoring/open-tasks/adopt.mjs'
const SKIP = existsSync(join(ROOT, 'tasks', 'T11', 'task.json'))
  ? false
  : `tasks/T11 does not exist yet: the owner adopts the open tasks with one command, run in a plain terminal at the root of this checkout: ${COMMAND}`

const OPEN = ['T11', 'T12', 'T13', 'griddle-7']
/** The detailed task each open task comes from (task-catalog: Any file may be the right one). */
const COMES_FROM = { T11: 'T5', T12: 'T8', T13: 'T10', 'griddle-7': 'griddle-6' }
const CAPS = ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']

const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const manifestOf = id => JSON.parse(read('tasks', id, 'task.json'))
const phaseOf = id => JSON.parse(read('phases', `${id}.json`))
const allowedOf = id => parseGlobList(read('tasks', id, 'allowed.txt'))
const targets = loadTargets(ROOT)
const cellsOf = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions })

describe('the four open tasks', { skip: SKIP }, () => {
  test('each is open, names its target, and passes the validator', async () => {
    for (const id of OPEN) {
      const manifest = manifestOf(id)
      assert.equal(manifest.style, 'open', id)
      assert.equal(manifest.target, id === 'griddle-7' ? 'griddle' : 'kettle', id)
      assert.deepEqual(await validateTaskDir(join(ROOT, 'tasks', id), { root: ROOT }), [], id)
    }
  })

  test('T11 and T12 start from the baseline and name T10 as the second answer', () => {
    for (const id of ['T11', 'T12']) {
      const manifest = manifestOf(id)
      assert.equal(manifest.snapshot, 'baseline', id)
      assert.equal(manifest.base, undefined, id)
      assert.equal(manifest.alternate, 'T10', id)
      assert.match(manifest.commit, /^[0-9a-f]{40}$/, id)
    }
  })

  test('T13 starts from a commit of 40 hex digits and names no second answer', () => {
    const manifest = manifestOf('T13')
    assert.match(manifest.base, /^[0-9a-f]{40}$/)
    assert.equal(manifest.snapshot, undefined)
    assert.equal(manifest.alternate, undefined)
    assert.match(manifest.commit, /^[0-9a-f]{40}$/)
  })

  test('griddle-7 has the starting commit and strip list of griddle-6 and names it as the second answer', () => {
    const open = manifestOf('griddle-7')
    const detailed = manifestOf('griddle-6')
    assert.equal(open.base, detailed.base)
    assert.deepEqual(open.strip, detailed.strip)
    assert.equal(open.alternate, 'griddle-6')
    assert.ok(Array.isArray(open.entry) && open.entry.length > 0, 'entry lists the files the framework finds by name or address')
  })

  test('every open task declares its behaviours by id and kind, as the validator requires', () => {
    for (const id of OPEN) {
      const behaviours = manifestOf(id).behaviours
      assert.ok(behaviours && Object.keys(behaviours).length >= 6 && Object.keys(behaviours).length <= 12, id)
    }
  })

  test('T13 holds five reported and five unreported behaviours', () => {
    const kinds = Object.values(manifestOf('T13').behaviours)
    assert.equal(kinds.length, 10)
    assert.equal(kinds.filter(kind => kind === 'reported').length, 5)
    assert.equal(kinds.filter(kind => kind === 'unreported').length, 5)
  })

  test('T11, T12 and griddle-7 use the pair of stated and implied behaviours', () => {
    for (const id of ['T11', 'T12', 'griddle-7']) {
      const kinds = new Set(Object.values(manifestOf(id).behaviours))
      assert.deepEqual([...kinds].sort(), ['implied', 'stated'], id)
    }
  })

  test('T13 has the oracle list and hashes of T10: the finished app, not only the files with a bug', () => {
    const open = manifestOf('T13')
    const detailed = manifestOf('T10')
    assert.deepEqual([...open.oracle].sort(), [...detailed.oracle].sort())
    for (const path of open.oracle) assert.equal(open.sha256[path], detailed.sha256[path], path)
    assert.equal(open.hidden.length, 1, 'one hidden test file')
  })

  test('allowed.txt covers every source path of the target and every other path the detailed task allows', () => {
    for (const id of OPEN) {
      const open = allowedOf(id)
      const target = targets[manifestOf(id).target]
      for (const glob of target.sourcePaths) assert.ok(open.includes(glob), `${id}: allowed.txt lacks ${glob}`)
      for (const glob of allowedOf(COMES_FROM[id])) assert.ok(matchesAny(open, glob), `${id}: allowed.txt does not cover ${glob} of ${COMES_FROM[id]}`)
    }
  })

  test('the note of T13 lists the one document that holds the rules, and no bug', () => {
    const items = read('tasks', 'T13', 'contract.md').split('\n').filter(line => /^\s*[-*+]\s/.test(line))
    assert.equal(items.length, 1)
  })
})

describe('the two open-task phases', { skip: SKIP }, () => {
  const three = phaseOf('three-way')

  test('open-tasks-pilot is vibe alone on the four open tasks: four runs, smoke, a 120 USD ceiling', () => {
    const phase = phaseOf('open-tasks-pilot')
    assert.deepEqual(validatePhase(phase).errors, [])
    assert.deepEqual(phase.arms, ['vibe'])
    assert.deepEqual(phase.tasks, OPEN)
    assert.equal(phase.repetitions, 1)
    assert.equal(phase.smoke, true)
    assert.equal(cellsOf(phase).length, 4)
    assert.deepEqual(CAPS.map(cap => phase[cap]), [120, 30, 400, 90, 3])
  })

  test('open-tasks is the four arms of three-way on the open tasks but T13, and griddle-5: sixteen runs', () => {
    const phase = phaseOf('open-tasks')
    assert.deepEqual(validatePhase(phase).errors, [])
    assert.deepEqual(phase.arms, three.arms)
    // T13 left after the pilot (owner, 2026-12-21): vibe met all ten of its behaviours.
    assert.deepEqual(phase.tasks, [...OPEN.filter(task => task !== 'T13'), 'griddle-5'])
    assert.equal(phase.repetitions, 1)
    assert.equal(phase.smoke, undefined)
    assert.equal(cellsOf(phase).length, 16)
  })

  test('open-tasks takes the step budget, turn cap and gate limit of three-way; its ceiling and wall clock are lifted', () => {
    const phase = phaseOf('open-tasks')
    for (const cap of ['stepBudgetUsd', 'stepMaxTurns', 'gateRepeatLimit']) assert.equal(phase[cap], three[cap], cap)
    // The owner's instruction of 2026-12-21: no ceiling and no time limit in practice. The driver
    // needs every cap positive, so both are set past anything a run of sixteen reaches.
    assert.equal(phase.ceilingUsd, 100000)
    assert.equal(phase.stepWallClockMinutes, 1440)
  })

  test('both phases take the model, effort, CLI pin and permission mode of three-way', () => {
    for (const id of ['open-tasks-pilot', 'open-tasks']) {
      const phase = phaseOf(id)
      for (const key of ['model', 'effort', 'cli', 'permissionMode']) assert.equal(phase[key], three[key], `${id} ${key}`)
    }
  })

  test('the Opus 5.6 pair is the 5.5 pair with a new id, model and CLI, and the packs added to the comparison', () => {
    // New ids, because the driver skips a cell that has a row in the phase, whatever model it ran on.
    const added = { 'open-tasks-pilot': [], 'open-tasks': ['spec-kit', 'superpowers', 'mattpocock'] }
    for (const id of ['open-tasks-pilot', 'open-tasks']) {
      const phase = phaseOf(`${id}-opus-5-6`)
      assert.deepEqual(validatePhase(phase).errors, [])
      assert.deepEqual(phase, { ...phaseOf(id), id: `${id}-opus-5-6`, model: 'claude-opus-5-6', cli: '2.1.354', arms: [...phaseOf(id).arms, ...added[id]] })
    }
  })

  // eval-report: Arms join a phase that has rows
  test('with the sixteen rows of the first four arms, open-tasks-opus-5-6 has the twelve cells of the packs left', () => {
    const phase = phaseOf('open-tasks-opus-5-6')
    const rows = cellsOf(phaseOf('open-tasks')).map(cell => ({ ...cell, phase: phase.id, status: 'ok' }))
    const left = pendingCells(cellsOf(phase), rows, phase.id)
    assert.equal(cellsOf(phase).length, 28)
    assert.equal(left.length, 12)
    assert.deepEqual([...new Set(left.map(cell => cell.arm))].sort(), ['mattpocock', 'spec-kit', 'superpowers'])
  })

  test('every task of both phases exists in the catalog', () => {
    for (const id of ['open-tasks-pilot', 'open-tasks']) {
      for (const task of phaseOf(id).tasks) assert.ok(existsSync(join(ROOT, 'tasks', task, 'task.json')), `${id}: ${task}`)
    }
  })

  test('three-way and its smoke list no open task, and are as they were', () => {
    for (const id of ['three-way', 'three-way-smoke']) {
      for (const task of phaseOf(id).tasks) assert.notEqual(manifestOf(task).style, 'open', `${id}: ${task}`)
    }
    assert.deepEqual(three.tasks, ['T5', 'T8', 'griddle-5', 'griddle-6'])
  })
})
