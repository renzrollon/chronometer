// Pins the two shipped packs phases (change add-pack-arms, task 3.2; eval-report "Packs phases are
// shipped"; design 2 and 9, D2, D6, D15). Written so that it still passes after the operator guide's
// removal of an arm that cannot finish: the arms are read from the files, and a copy of both files
// without `superpowers` is held to the same checks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recipeHash } from '../lib/catalog.mjs'
import { interleave, validatePhase } from '../lib/phase.mjs'
import { probeGate } from '../bin/probe.mjs'

const ROOT = join(fileURLToPath(new URL('..', import.meta.url)))
const readPhase = id => JSON.parse(readFileSync(join(ROOT, 'phases', `${id}.json`), 'utf8'))
const PACK_ARMS = ['spec-kit', 'superpowers', 'mattpocock']
const CAPS = ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit']
const SAME_AS_THREE_WAY = ['tasks', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes', 'gateRepeatLimit', 'model', 'effort', 'cli', 'permissionMode']
const cellsOf = phase => interleave({ tasks: phase.tasks, arms: phase.arms, repetitions: phase.repetitions })

/** The checks every pair of packs phases must pass, whichever pack arms they still list. */
function checkPair(smoke, packs, threeWay, threeWaySmoke) {
  for (const phase of [smoke, packs]) assert.deepEqual(validatePhase(phase).errors, [], phase.id)

  assert.ok(smoke.arms.length >= 1, 'packs-smoke lists at least one arm')
  for (const arm of smoke.arms) assert.ok(PACK_ARMS.includes(arm), `${arm} is a pack arm`)

  assert.ok(packs.arms.includes('vibe'), 'packs lists vibe, the control of the same days')
  const others = packs.arms.filter(arm => arm !== 'vibe')
  assert.ok(others.length >= 1, 'packs lists at least one pack arm')
  for (const arm of others) assert.ok(smoke.arms.includes(arm), `${arm} of packs is an arm of packs-smoke`)

  assert.deepEqual(smoke.tasks, ['T1', 'griddle-1'])
  assert.deepEqual(packs.tasks, ['T5', 'T8', 'griddle-5', 'griddle-6'])
  for (const phase of [smoke, packs]) {
    assert.equal(phase.repetitions, 1)
    assert.equal(new Set(phase.arms).size, phase.arms.length, `${phase.id} lists each arm once`)
    assert.equal(cellsOf(phase).length, phase.arms.length * phase.tasks.length, `${phase.id} holds one run per arm and task`)
  }
  assert.equal(cellsOf(smoke).length, smoke.arms.length * 2)
  assert.equal(cellsOf(packs).length, packs.arms.length * 4)

  assert.deepEqual(CAPS.map(cap => smoke[cap]), [240, 30, 400, 90, 3])
  assert.deepEqual(CAPS.map(cap => packs[cap]), [600, 100, 2000, 120, 3])

  for (const key of SAME_AS_THREE_WAY) assert.deepEqual(packs[key], threeWay[key], `packs takes ${key} from three-way`)
  for (const key of ['authVar', 'workRoot']) {
    assert.equal(smoke[key], threeWay[key], `packs-smoke ${key}`)
    assert.equal(packs[key], threeWay[key], `packs ${key}`)
  }
  for (const key of ['model', 'effort', 'cli', 'permissionMode']) assert.equal(smoke[key], threeWaySmoke[key], `packs-smoke takes ${key} from three-way-smoke`)
  for (const cap of CAPS) assert.ok(smoke[cap] <= packs[cap], `packs-smoke ${cap} is no more than packs`)

  assert.equal(smoke.smoke, true)
  assert.equal(packs.smoke, undefined)

  for (const phase of [threeWay, threeWaySmoke]) {
    for (const arm of PACK_ARMS) assert.ok(!phase.arms.includes(arm), `${phase.id} lists no pack arm (${arm})`)
  }

  for (const task of packs.tasks) assert.ok(cellsOf(packs).some(cell => cell.task === task && cell.arm === 'vibe'), `vibe is in ${task}`)
}

const shipped = () => ({ smoke: readPhase('packs-smoke'), packs: readPhase('packs'), threeWay: readPhase('three-way'), threeWaySmoke: readPhase('three-way-smoke') })

test('the shipped packs phases pass every check', () => {
  const { smoke, packs, threeWay, threeWaySmoke } = shipped()
  checkPair(smoke, packs, threeWay, threeWaySmoke)
})

test('a copy of both files without superpowers passes the same checks', () => {
  const { smoke, packs, threeWay, threeWaySmoke } = shipped()
  const without = phase => ({ ...phase, arms: phase.arms.filter(arm => arm !== 'superpowers') })
  checkPair(without(smoke), without(packs), threeWay, threeWaySmoke)
})

test('packs-smoke and packs leave every other key as three-way has it', () => {
  const { smoke, packs, threeWay } = shipped()
  const keys = ['repetitions', 'model', 'effort', 'cli', 'permissionMode', 'authVar', 'workRoot']
  for (const key of keys) {
    assert.deepEqual(smoke[key], threeWay[key], `packs-smoke ${key}`)
    assert.deepEqual(packs[key], threeWay[key], `packs ${key}`)
  }
  assert.deepEqual(Object.keys(packs).sort(), Object.keys(threeWay).sort())
})

test('interleave puts vibe in every task of packs, whichever arms follow it', () => {
  const { packs } = shipped()
  const copy = { ...packs, arms: packs.arms.filter(arm => arm !== 'superpowers') }
  for (const phase of [packs, copy]) {
    for (const task of phase.tasks) {
      assert.ok(cellsOf(phase).some(cell => cell.task === task && cell.arm === 'vibe'), `${phase.id}: vibe in ${task}`)
    }
  }
})

test('probeGate over packs-smoke, with the pack arms, their shipped recipes and no verdicts, refuses and names each arm, its declared probes and the command', async () => {
  const { smoke } = shipped()
  const arms = []
  for (const name of smoke.arms) {
    const armDir = join(ROOT, 'arms', name)
    const declared = JSON.parse(readFileSync(join(armDir, 'arm.json'), 'utf8'))
    assert.ok(Array.isArray(declared.probes) && declared.probes.length > 0, `${name} declares probes`)
    arms.push({ name, probes: declared.probes, recipe: await recipeHash(armDir) })
  }
  const probesDir = mkdtempSync(join(tmpdir(), 'chrono-packs-probes-'))
  try {
    assert.throws(
      () => probeGate({ probesDir, phase: smoke.id, config: smoke, phaseRef: smoke.id, arms }),
      error => {
        for (const arm of arms) {
          assert.ok(error.message.includes(`arm ${arm.name} declares the probe`), `names ${arm.name}`)
          for (const probe of arm.probes) {
            assert.ok(error.message.includes(`arm ${arm.name} declares the probe ${probe}`), `names ${arm.name} and ${probe}`)
            assert.ok(error.message.includes(`node bin/probe.mjs ${probe} --phase packs-smoke`), `gives the command for ${probe}`)
          }
        }
        if (smoke.arms.includes('superpowers')) assert.ok(error.message.includes('superpowers-chain'), 'superpowers-chain is among them')
        return true
      }
    )
  } finally {
    rmSync(probesDir, { recursive: true, force: true })
  }
})
