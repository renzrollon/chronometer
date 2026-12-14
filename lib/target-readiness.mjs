// What must be true before a target's tasks can run, in two groups. Read-only: it writes nothing.
// Spec: eval-targets "Target readiness before a paid run". Design: decision 9, D23.
//
//   targetReadiness({ root, target, manifests, env }) -> { run: Finding[], checkout: Finding[] }
//
//   Finding = { kind, task, target, message, fix }
//
// Run findings are what the driver refuses a phase on: a snapshot that is not built, a Node below
// the target's floor, a missing dependency entry. Checkout findings (a missing checkout, a ref or
// commit that does not resolve) belong to the doctor alone, so a phase whose snapshots are built
// starts from the cache without the checkout. A finding of kind `unobserved` is a run finding that
// could not be decided; its fix names the command that builds the snapshot.

import { existsSync } from 'node:fs'
import { depsEntryDir, depsKey, inputsFromGit, inputsFromSnapshot, nodeMajorOf, nodeVersionOf } from './deps.mjs'
import { gradingEnv } from './env.mjs'
import { repoPath, snapshotOf } from './targets.mjs'
import { resolveCommit } from './target-git.mjs'

const taskIdOf = manifest => manifest?.task ?? manifest?.id ?? '(unnamed)'

/** The command that builds a task's snapshot. A declared snapshot id has its target's builder; a base commit is built by the oracle check. */
function buildCommand(target, manifest, id) {
  if (manifest.snapshot !== undefined) return `node targets/${target.name}/snapshot.mjs ${id}`
  return `node bin/tasks.mjs oracle ${taskIdOf(manifest)}`
}

/** True when `have` (a dotted version) is below `floor`. Missing parts count as zero. */
function below(have, floor) {
  const a = have.split('.').map(Number)
  const b = floor.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

/**
 * @param {{ root: string, target: object, manifests: object[], env?: object }} o
 */
export function targetReadiness({ root, target, manifests, env = process.env }) {
  const run = []
  const checkout = []
  const grading = gradingEnv({ parentEnv: env })
  const repo = repoPath(target, env)
  const repoExists = existsSync(repo)

  // Checkout findings: the checkout, then the refs and commits the tasks start from.
  if (!repoExists) {
    checkout.push({
      kind: 'checkout-missing',
      task: null,
      target: target.name,
      message: `target ${target.name}: the checkout ${repo} does not exist`,
      fix: `clone it there, or set ${target.repo.env}`
    })
  } else {
    const wanted = new Map()
    for (const manifest of manifests) {
      if (typeof manifest.base === 'string') wanted.set(manifest.base, taskIdOf(manifest))
      else if (typeof manifest.snapshot === 'string') {
        const declared = target.snapshots?.[manifest.snapshot]
        for (const rev of [declared?.ref, declared?.commit]) if (rev) wanted.set(rev, taskIdOf(manifest))
      }
    }
    for (const [rev, task] of wanted) {
      if (resolveCommit(repo, rev)) continue
      checkout.push({
        kind: 'commit-unresolved',
        task,
        target: target.name,
        message: `target ${target.name}: ${rev} does not resolve to a commit in the checkout ${repo}`,
        fix: `fetch it into ${repo}`
      })
    }
  }

  // Run findings: the Node that would run the tests, once for the target.
  const version = nodeVersionOf(grading)
  if (version === null) {
    run.push({
      kind: 'node-unreadable',
      task: null,
      target: target.name,
      message: `target ${target.name}: \`node --version\` could not be read on the grading PATH`,
      fix: 'put a node on PATH'
    })
  } else if (below(version.replace(/^v/, ''), target.node)) {
    run.push({
      kind: 'node-below-floor',
      task: null,
      target: target.name,
      message: `target ${target.name}: the node that would run its tests is ${version}, below the floor ${target.node}`,
      fix: `put Node ${target.node} or newer first on PATH`
    })
  }

  for (const manifest of manifests) {
    const task = taskIdOf(manifest)
    let snapshot
    try {
      snapshot = snapshotOf({ root, target, manifest })
    } catch (error) {
      run.push({ kind: 'snapshot-unresolved', task, target: target.name, message: `task ${task}: ${error.message}`, fix: 'fix the task manifest' })
      continue
    }
    const built = existsSync(snapshot.dir)
    const fix = buildCommand(target, manifest, snapshot.id)
    if (!built) {
      run.push({
        kind: 'snapshot-missing',
        task,
        target: target.name,
        message: `task ${task}: the snapshot ${snapshot.id} of target ${target.name} is not built`,
        fix
      })
    }
    if (!target.install) continue

    // The dependency key: from the built snapshot, else from the starting commit by read-only git.
    let key = null
    let reason = null
    try {
      const nodeMajor = nodeMajorOf(grading)
      if (built) key = depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir: snapshot.dir }), nodeMajor })
      else if (repoExists && typeof manifest.base === 'string' && resolveCommit(repo, manifest.base)) {
        key = depsKey({ target, inputs: inputsFromGit({ target, repo, commit: manifest.base }), nodeMajor })
      } else reason = repoExists ? 'neither a built snapshot nor a resolvable starting commit' : 'neither a built snapshot nor the checkout'
    } catch (error) {
      reason = error.message
    }
    if (key === null) {
      run.push({
        kind: 'unobserved',
        task,
        target: target.name,
        message: `task ${task}: the dependency entry is unobserved (${reason}); build the snapshot first`,
        fix
      })
    } else if (!existsSync(depsEntryDir({ root, target, key }))) {
      run.push({
        kind: 'deps-missing',
        task,
        target: target.name,
        message: `task ${task}: no dependency entry ${key} for target ${target.name}`,
        fix: `node bin/targets.mjs install ${target.name} --task ${task}`
      })
    }
  }
  return { run, checkout }
}
