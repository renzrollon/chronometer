// Pins the two shipped three-way phases (change three-way-comparison; eval-report "Three-way phases
// are shipped"; design D5, D22).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { interleave, validatePhase } from '../lib/phase.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const readPhase = id => JSON.parse(readFileSync(join(ROOT, 'phases', `${id}.json`), 'utf8'))
const CAPS = ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']
const ARMS = ['vibe', 'plan-mode', 'openspec', 'interlock']
// interlock sits out of the smoke: its interlock-chain verdict on CLI 2.1.337 is "no" (anthropics/claude-code#82258).
const SMOKE_ARMS = ['vibe', 'plan-mode', 'openspec']

const cellsOf = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions })

test('three-way-smoke validates and holds 6 cells: three arms on T1 and griddle-1, one repetition', () => {
  const phase = readPhase('three-way-smoke')
  assert.deepEqual(validatePhase(phase).errors, [])
  assert.deepEqual(phase.arms, SMOKE_ARMS)
  assert.deepEqual(phase.tasks, ['T1', 'griddle-1'])
  assert.equal(phase.repetitions, 1)
  assert.equal(phase.smoke, true)
  assert.equal(phase.ceilingUsd, 240)
  assert.equal(cellsOf(phase).length, 6)
})

test('three-way-smoke takes the per-step caps and the pins of openspec-smoke', () => {
  const smoke = readPhase('three-way-smoke')
  const reference = readPhase('openspec-smoke')
  for (const key of ['stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit', 'model', 'cli', 'permissionMode', 'authVar', 'workRoot']) {
    assert.equal(smoke[key], reference[key], key)
  }
  assert.deepEqual([smoke.stepBudgetUsd, smoke.stepMaxTurns, smoke.stepWallClockMinutes, smoke.gateRepeatLimit], [10, 200, 45, 3])
})

test('three-way holds 108 cells, with the step caps of the smoke phase and a 600 USD ceiling, on the pins of the shipped phases', () => {
  const phase = readPhase('three-way')
  assert.deepEqual(phase.arms, ARMS)
  assert.deepEqual(phase.tasks, ['T5', 'T8', 'T9', 'griddle-1', 'griddle-2', 'griddle-3', 'griddle-4', 'griddle-5', 'griddle-6'])
  assert.equal(phase.repetitions, 3)
  assert.equal(cellsOf(phase).length, 108)
  assert.deepEqual(CAPS.map(cap => phase[cap]), [600, 10, 200, 45])
  assert.equal(phase.smoke, undefined)
  const reference = readPhase('openspec-smoke')
  for (const key of ['model', 'cli', 'permissionMode', 'authVar', 'gateRepeatLimit']) assert.equal(phase[key], reference[key], key)
  for (const task of phase.tasks) assert.ok(existsSync(join(ROOT, 'tasks', task, 'task.json')), task)
})

test('both three-way phases pin effort high, which the docs say is one above the Opus 5.5 default of medium', () => {
  for (const id of ['three-way', 'three-way-smoke']) assert.equal(readPhase(id).effort, 'high', id)
})

test('the driver refuses a three-way phase with its caps null, naming each, and writes no ledger row', () => {
  const ledger = join(ROOT, 'results', 'runs.jsonl')
  const before = existsSync(ledger) ? readFileSync(ledger, 'utf8') : null
  const dir = mkdtempSync(join(tmpdir(), 'chrono-three-way-null-'))
  const file = join(dir, 'three-way-null.json')
  writeFileSync(file, JSON.stringify({ ...readPhase('three-way'), id: 'three-way-null', ...Object.fromEntries(CAPS.map(cap => [cap, null])) }))
  const result = spawnSync(process.execPath, [join(ROOT, 'bin', 'run.mjs'), file], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) },
    encoding: 'utf8',
    timeout: 60_000
  })
  assert.notEqual(result.status, 0)
  const output = `${result.stdout}${result.stderr}`
  for (const cap of CAPS) assert.ok(output.includes(cap), `the refusal names ${cap}: ${output}`)
  assert.equal(existsSync(ledger) ? readFileSync(ledger, 'utf8') : null, before, 'no ledger row')
  rmSync(dir, { recursive: true, force: true })
})
