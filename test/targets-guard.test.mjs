// Keeps the target registry the only door (eval-targets: "Targets resolve in one place",
// "Dependency cache built by one command", "No target source is tracked"; design decision 2).
//
// Every check reads the files of this repository as they are on disk, so a stale reader, a removed
// export that came back, a second installer or a tracked copy of a target's file fails `npm test`.
// The checks on a target's checkout run read-only git commands against it. A checkout that is not
// on this machine, or a commit it does not hold, is reported as a skip that names what was missing.

import assert from 'node:assert/strict'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { listTaskIds } from '../lib/catalog.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { blobId, storedBytes } from '../lib/snapshot.mjs'
import { git, resolveCommit } from '../lib/target-git.mjs'
import { CODE_ROOT, loadTargets, repoPath } from '../lib/targets.mjs'

/** Every `.mjs` file under the named directories, relative to the repository. */
function sources(...dirs) {
  const out = []
  const visit = path => {
    for (const entry of readdirSync(join(CODE_ROOT, path), { withFileTypes: true })) {
      const next = `${path}/${entry.name}`
      if (entry.isDirectory()) visit(next)
      else if (entry.name.endsWith('.mjs')) out.push(next)
    }
  }
  dirs.forEach(visit)
  return out.sort()
}

const filesHolding = (files, pattern) => files.filter(path => pattern.test(readFileSync(join(CODE_ROOT, path), 'utf8')))

describe('targets resolve in one place', () => {
  const files = sources('bin', 'lib', 'graders', 'targets')

  test('the search covers all four directories', () => {
    for (const path of ['bin/run.mjs', 'lib/targets.mjs', 'lib/runners/vitest.mjs', 'graders/hidden.mjs', 'targets/kettle/snapshot.mjs']) assert.ok(files.includes(path), path)
  })

  test("no source file names kettle's checkout variable or the old path function", () => {
    assert.deepEqual(filesHolding(files, /KETTLE_REPO|kettleRepoPath/), [])
  })

  test("no source file joins '.cache' with 'kettle'", () => {
    const joined = /(['"`])\.cache\1\s*,\s*(['"`])kettle\2/
    assert.match("join(root, '.cache', 'kettle', 'x')", joined, 'the pattern reads the call it forbids')
    assert.deepEqual(filesHolding(files, joined), [])
  })

  test('the removed names are gone', async () => {
    const removed = {
      '../lib/catalog.mjs': ['TASK_IDS'],
      '../graders/hidden.mjs': ['testArgv', 'parseTapTests', 'runNodeTests'],
      '../graders/common.mjs': ['baselineTestFiles', 'baselineRunnableTests', 'isRunnableTest'],
      '../targets/kettle/materialize.mjs': ['kettleRepoPath']
    }
    for (const [path, names] of Object.entries(removed)) {
      const exported = Object.keys(await import(new URL(path, import.meta.url)))
      assert.deepEqual(names.filter(name => exported.includes(name)), [], path)
    }
    assert.ok(!existsSync(join(CODE_ROOT, 'targets', 'kettle', 'git.mjs')), 'targets/kettle/git.mjs is lib/target-git.mjs now')
    assert.doesNotMatch(readFileSync(join(CODE_ROOT, 'lib', 'scratch.mjs'), 'utf8'), /kettleRepo/, 'protectedRoots takes no kettle override')
  })
})

test("only lib/deps.mjs runs a declaration's install command", () => {
  // lib/targets.mjs validates the field and never runs it.
  assert.deepEqual(filesHolding(sources('bin', 'lib', 'graders'), /install\.argv/), ['lib/deps.mjs', 'lib/targets.mjs'])
})

describe('no target source is tracked', () => {
  const list = (...args) => git(CODE_ROOT, ['ls-files', '-z', ...args]).split('\0').filter(Boolean)

  test('no tracked path is under .cache/', () => {
    const tracked = list('--cached')
    assert.ok(tracked.includes('CLAUDE.md'), 'the list of tracked files was read')
    assert.deepEqual(tracked.filter(path => path.startsWith('.cache/')), [])
  })

  // The tracked files, plus the new ones no ignore rule covers: the next commit would track those.
  // An empty file holds nobody's source, so it is left out.
  const ours = () => {
    const ids = new Map()
    for (const path of list('--cached', '--others', '--exclude-standard')) {
      const stat = lstatSync(join(CODE_ROOT, path), { throwIfNoEntry: false })
      if (!stat || stat.isDirectory() || stat.size === 0) continue
      const bytes = storedBytes(join(CODE_ROOT, path))
      for (const like of ['0'.repeat(40), '0'.repeat(64)]) ids.set(blobId(bytes, like), path)
    }
    return ids
  }

  const manifests = listTaskIds(CODE_ROOT).map(id => JSON.parse(readFileSync(join(CODE_ROOT, 'tasks', id, 'task.json'), 'utf8')))
  for (const target of Object.values(loadTargets())) {
    const repo = repoPath(target)
    const named = manifests.filter(manifest => manifest.target === target.name).flatMap(manifest => [manifest.base, manifest.commit])
    for (const commit of new Set([target.checkCommit, ...named].filter(Boolean))) {
      const skip = !existsSync(repo)
        ? `the ${target.name} checkout ${repo} does not exist`
        : resolveCommit(repo, commit) === null && `the ${target.name} checkout ${repo} does not hold ${commit}`
      test(`no tracked file is a copy of a ${target.name} source or test file at ${commit.slice(0, 12)}`, { skip }, () => {
        const mine = ours()
        const theirs = git(repo, ['ls-tree', '-r', '-z', commit])
          .split('\0')
          .filter(Boolean)
          .map(line => ({ id: line.split('\t')[0].split(' ')[2], path: line.slice(line.indexOf('\t') + 1) }))
          .filter(({ path }) => matchesAny([...target.sourcePaths, ...target.testPaths], path))
        assert.ok(theirs.length > 0, `${target.name} has source and test files at ${commit}`)
        assert.deepEqual(theirs.filter(({ id }) => mine.has(id)).map(({ id, path }) => `${mine.get(id)} is ${target.name}'s ${path}`), [])
      })
    }
  }
})
