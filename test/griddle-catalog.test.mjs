// Task 5.7 of three-way-comparison: the shipped catalog holds sixteen tasks, and the griddle snapshots
// are what the specs say (task-catalog "Griddle tasks", "Griddle snapshots hold neither the answer nor
// an arm's tools"; judged-grading "The judge refuses before it spends"; eval-targets "Griddle declaration").
// The checks on snapshots read `.cache/griddle/snapshots`; one that is not built is reported as a skip
// that names the path looked for. The checks on the checkout run read-only git and skip the same way.
// Nothing here calls a model.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { loadConventions } from '../judge/rubric.mjs'
import { depsKey, inputsFromGit, inputsFromSnapshot } from '../lib/deps.mjs'
import { listFiles } from '../lib/snapshot.mjs'
import { resolveCommit } from '../lib/target-git.mjs'
import { CODE_ROOT, loadTargets, repoPath, snapshotId, snapshotOf } from '../lib/targets.mjs'
import { listTaskIds } from '../lib/catalog.mjs'
import { loadRules } from '../lib/catalog.mjs'

const targets = loadTargets(CODE_ROOT)
const griddle = targets.griddle
const manifest = id => JSON.parse(readFileSync(join(CODE_ROOT, 'tasks', id, 'task.json'), 'utf8'))
const GRIDDLE_IDS = [1, 2, 3, 4, 5, 6].map(n => `griddle-${n}`)
const manifests = GRIDDLE_IDS.map(manifest)
const dirOf = m => snapshotOf({ root: CODE_ROOT, target: griddle, manifest: m }).dir
// A reason to skip, naming the path looked for, or false when every snapshot is built.
const missingSnapshot = () => {
  const missing = manifests.map(dirOf).filter(dir => !existsSync(dir))
  return missing.length ? `the griddle snapshot ${missing[0]} is not built (node bin/tasks.mjs oracle all builds it)` : false
}
const NODE_MAJOR = 26

describe('the shipped catalog holds sixteen detailed tasks', () => {
  // Any other folder of tasks/ is an open task (task-catalog: The four open tasks), counted in the catalog's size.
  const all = listTaskIds(CODE_ROOT)
  const ids = all.filter(id => manifest(id).style !== 'open')
  const byTarget = name => ids.filter(id => manifest(id).target === name)

  test('sixteen detailed ids, ten of kettle and six of griddle, and every other folder is open', () => {
    assert.equal(ids.length, 16, ids.join(', '))
    assert.equal(byTarget('kettle').length, 10)
    assert.deepEqual(byTarget('griddle'), GRIDDLE_IDS)
    for (const id of all.filter(id => !ids.includes(id))) assert.equal(manifest(id).style, 'open', id)
  })

  test('the six griddle tasks name a 40 digit starting commit and a source commit', () => {
    for (const m of manifests) {
      assert.match(m.base, /^[0-9a-f]{40}$/, m.task)
      assert.match(m.commit, /^[0-9a-f]{40}$/, m.task)
    }
  })
})

describe('two dependency entries serve all six griddle tasks', () => {
  const key = inputs => depsKey({ target: griddle, inputs, nodeMajor: NODE_MAJOR })

  test('the snapshots of griddle-1 to griddle-4 share the check commit key, griddle-5 and griddle-6 share another', { skip: missingSnapshot() }, () => {
    const keys = manifests.map(m => key(inputsFromSnapshot({ target: griddle, snapshotDir: dirOf(m) })))
    const [k1, k2, k3, k4, k5, k6] = keys
    assert.deepEqual([k2, k3, k4], [k1, k1, k1])
    assert.equal(k5, k6)
    assert.notEqual(k5, k1)
    assert.equal(new Set(keys).size, 2)
  })

  const repo = repoPath(griddle)
  const skip = !existsSync(repo)
    ? `the griddle checkout ${repo} does not exist`
    : resolveCommit(repo, griddle.checkCommit) === null && `the griddle checkout ${repo} does not hold ${griddle.checkCommit}`
  test('the install inputs of griddle-1 to griddle-4 equal those of the check commit, read from the checkout', { skip }, () => {
    const check = key(inputsFromGit({ target: griddle, repo, commit: griddle.checkCommit }))
    for (const m of manifests.slice(0, 4)) assert.equal(key(inputsFromGit({ target: griddle, repo, commit: m.base })), check, m.task)
    assert.notEqual(key(inputsFromGit({ target: griddle, repo, commit: manifests[4].base })), check)
  })
})

describe('griddle snapshots hold neither the answer nor an arm\'s tools', () => {
  test('no snapshot holds a path under .claude/', { skip: missingSnapshot() }, () => {
    for (const m of manifests) {
      assert.deepEqual(listFiles(dirOf(m)).filter(p => p === '.claude' || p.startsWith('.claude/')), [], m.task)
    }
  })

  test('no snapshot holds a path under the task\'s own change, and the two that need strip name it', { skip: missingSnapshot() }, () => {
    for (const m of manifests) {
      for (const glob of m.strip ?? []) {
        const prefix = glob.replace(/\*\*$/, '')
        assert.deepEqual(listFiles(dirOf(m)).filter(p => p.startsWith(prefix)), [], `${m.task}: ${glob}`)
      }
    }
    assert.deepEqual(manifest('griddle-5').strip, ['openspec/changes/remap-officer-roles/**'])
    assert.deepEqual(manifest('griddle-6').strip, ['openspec/changes/uat-readiness/**'])
  })

  test('each snapshot id is the one the manifest\'s strip gives', () => {
    for (const m of manifests) assert.equal(snapshotOf({ root: CODE_ROOT, target: griddle, manifest: m }).id, snapshotId({ commit: m.base, strip: [...griddle.strip, ...(m.strip ?? [])] }))
  })
})

describe('the judge reads conventions from all six snapshots without a model call', () => {
  test('every snapshot gives non-empty text for each named section', { skip: missingSnapshot() }, async () => {
    const { JUDGE_FACTS } = await loadRules('griddle')
    assert.ok(JUDGE_FACTS.sections.length >= 2)
    for (const m of manifests) {
      const read = loadConventions(dirOf(m), JUDGE_FACTS.sections)
      assert.deepEqual(read.problems, [], m.task)
      assert.ok(read.text.trim().length > 0, m.task)
    }
  })
})
