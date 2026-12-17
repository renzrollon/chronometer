// Pins the driver code the chain probe shares (change add-openspec-arm, task 1.6): the scaffold commit,
// the tree helpers, the phase helpers and the protected roots now live in lib/. No `claude` call is made.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { normalizePhase, PHASE_KEY_ALIASES, phasePathOf, phaseRefOf } from '../lib/phase.mjs'
import { writeScaffold } from '../lib/scaffold.mjs'
import { runProtectedRoots } from '../lib/scratch.mjs'
import { CODE_ROOT } from '../lib/targets.mjs'
import { commitTree, git, treeState, withoutDeps } from '../lib/workdir.mjs'

const scratch = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'chrono-driver-lib-'))
  scratch.push(dir)
  return dir
}
test.after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

const NO_INSTALL = { name: 'plain' }
const WITH_INSTALL = { name: 'deps', install: { dir: 'app/node_modules' } }

/** A work tree with one baseline commit holding the given files. */
function workTree(files = { 'README.md': 'base\n' }) {
  const dir = tempDir()
  git(dir, ['init', '--quiet', '--initial-branch=main'])
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  git(dir, ['add', '-A'])
  git(dir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'baseline'])
  return dir
}

function armDir(append) {
  const dir = tempDir()
  writeFileSync(join(dir, 'CLAUDE.append.md'), append)
  return dir
}

test('writeScaffold commits scaffold: <arm> with the arm block after one blank line', () => {
  const workDir = workTree({ 'CLAUDE.md': 'project rules\n', 'src/a.mjs': 'export {}\n' })
  const result = writeScaffold({ workDir, armDir: armDir('arm block\n'), armName: 'demo', target: NO_INSTALL })
  assert.equal(git(workDir, ['log', '-1', '--format=%s']), 'scaffold: demo')
  assert.equal(git(workDir, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'project rules\n\narm block\n')
  assert.equal(result.gradingBase, git(workDir, ['rev-parse', 'HEAD']))
})

test('writeScaffold separates a CLAUDE.md with no final newline by one blank line, and creates a missing one', () => {
  const noNewline = workTree({ 'CLAUDE.md': 'project rules', 'x.txt': 'x\n' })
  writeScaffold({ workDir: noNewline, armDir: armDir('arm block\n'), armName: 'demo', target: NO_INSTALL })
  assert.equal(git(noNewline, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'project rules\n\narm block\n')

  const missing = workTree({ 'x.txt': 'x\n' })
  writeScaffold({ workDir: missing, armDir: armDir('arm block\n'), armName: 'demo', target: NO_INSTALL })
  assert.equal(git(missing, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'arm block\n')
})

test('writeScaffold puts the target note between the repository text and the arm block, one blank line each', () => {
  const target = { name: 'plain', sessionNote: '## Note\n\nbody\n' }
  const tree = workTree({ 'CLAUDE.md': 'project rules\n' })
  writeScaffold({ workDir: tree, armDir: armDir('arm block\n'), armName: 'demo', target })
  assert.equal(git(tree, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'project rules\n\n## Note\n\nbody\n\narm block\n')
})

test('writeScaffold handles a note with a CLAUDE.md that has no final newline, a note with none, and a missing CLAUDE.md', () => {
  const target = { name: 'plain', sessionNote: 'note' }
  const noNewline = workTree({ 'CLAUDE.md': 'project rules', 'x.txt': 'x\n' })
  writeScaffold({ workDir: noNewline, armDir: armDir('arm block\n'), armName: 'demo', target })
  assert.equal(git(noNewline, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'project rules\n\nnote\n\narm block\n')

  const missing = workTree({ 'x.txt': 'x\n' })
  writeScaffold({ workDir: missing, armDir: armDir('arm block\n'), armName: 'demo', target })
  assert.equal(git(missing, ['show', 'HEAD:CLAUDE.md'], { trim: false }), 'note\n\narm block\n')
})

test('writeScaffold gives every arm the same note text, outside the graded diff', () => {
  const target = { name: 'plain', sessionNote: '## Note\n' }
  const texts = ['a block\n', 'b block\n'].map(block => {
    const tree = workTree({ 'CLAUDE.md': 'rules\n' })
    const { gradingBase } = writeScaffold({ workDir: tree, armDir: armDir(block), armName: 'demo', target })
    assert.equal(git(tree, ['diff', gradingBase, 'HEAD'], { trim: false }), '')
    return git(tree, ['show', 'HEAD:CLAUDE.md'], { trim: false })
  })
  assert.ok(texts.every(text => text.startsWith('rules\n\n## Note\n\n')))
})

test('writeScaffold returns a base tree that lists directories as well as files', () => {
  const workDir = workTree({ 'src/deep/a.mjs': 'export {}\n' })
  const { baseTree } = writeScaffold({ workDir, armDir: armDir('arm block\n'), armName: 'demo', target: NO_INSTALL })
  assert.ok(baseTree instanceof Set)
  for (const entry of ['CLAUDE.md', 'src', 'src/deep', 'src/deep/a.mjs']) assert.ok(baseTree.has(entry), `${entry} is in the base tree`)
})

test('writeScaffold keeps the target dependency copy out of the commit', () => {
  const workDir = workTree({ 'app/package.json': '{}\n' })
  mkdirSync(join(workDir, 'app/node_modules/dep'), { recursive: true })
  writeFileSync(join(workDir, 'app/node_modules/dep/index.mjs'), 'export const dep = 1\n')
  mkdirSync(join(workDir, 'app/src'), { recursive: true })
  writeFileSync(join(workDir, 'app/src/new.mjs'), 'export {}\n')
  const { baseTree } = writeScaffold({ workDir, armDir: armDir('arm block\n'), armName: 'demo', target: WITH_INSTALL })
  const committed = git(workDir, ['ls-tree', '-r', '--name-only', 'HEAD'], { trim: false }).split('\n')
  assert.ok(committed.includes('app/src/new.mjs'))
  assert.ok(!committed.some(path => path.startsWith('app/node_modules')), 'no dependency file is committed')
  assert.ok(![...baseTree].some(path => path.startsWith('app/node_modules')))
})

test('withoutDeps is empty without an install and excludes the dependency directory with one', () => {
  assert.deepEqual(withoutDeps(NO_INSTALL), [])
  assert.deepEqual(withoutDeps(WITH_INSTALL), ['--', '.', ':(exclude,literal)app/node_modules'])
})

test('treeState changes with an untracked file and with a commit, and not otherwise', () => {
  const dir = workTree()
  const clean = treeState(dir)
  assert.equal(treeState(dir), clean)
  writeFileSync(join(dir, 'new.txt'), 'n\n')
  const dirty = treeState(dir)
  assert.notEqual(dirty, clean)
  commitTree({ dir, target: NO_INSTALL, subject: 'add' })
  assert.notEqual(treeState(dir), dirty)
  assert.notEqual(treeState(dir), clean)
})

test('phaseRefOf returns the id for a phase file in phases/ and the path for any other', () => {
  const root = tempDir()
  const phase = { id: 'phase-9' }
  assert.equal(phaseRefOf({ root, path: join(root, 'phases', 'phase-9.json'), phase }), 'phase-9')
  const elsewhere = join(root, 'tmp', 'phase-9.json')
  assert.equal(phaseRefOf({ root, path: elsewhere, phase }), elsewhere)
  const renamed = join(root, 'phases', 'other-name.json')
  assert.equal(phaseRefOf({ root, path: renamed, phase }), renamed)
  const nested = join(root, 'phases', 'sub', 'phase-9.json')
  assert.equal(phaseRefOf({ root, path: nested, phase }), nested)
})

test('phasePathOf and normalizePhase behave as they did in the driver', () => {
  assert.equal(phasePathOf('/r', 'phase-1'), join('/r', 'phases', 'phase-1.json'))
  assert.equal(phasePathOf('/r', 'x/y.json'), resolve('x/y.json'))
  assert.throws(() => phasePathOf('/r', ''), /usage/)
  assert.deepEqual(Object.keys(PHASE_KEY_ALIASES).sort(), ['authVariable', 'stepMinutes', 'stepTurns'])
  assert.deepEqual(normalizePhase({ authVariable: 'T', stepTurns: 5 }), { authVar: 'T', stepMaxTurns: 5 })
  assert.throws(() => normalizePhase({ authVar: 'A', authVariable: 'B' }), /both authVar/)
  assert.throws(() => normalizePhase([]), /JSON object/)
})

test('runProtectedRoots adds this repository to a different harness root, and nothing for its own', () => {
  const own = runProtectedRoots({ root: CODE_ROOT, env: {} })
  const other = tempDir()
  const roots = runProtectedRoots({ root: other, env: {} })
  assert.ok(roots.length >= own.length)
  for (const root of own) assert.ok(roots.includes(root), `${root} stays protected`)
  assert.equal(new Set(roots).size, roots.length)
})

test('bin/run.mjs still exports the four names its importers use', async () => {
  const run = await import('../bin/run.mjs')
  const phase = await import('../lib/phase.mjs')
  const scratchLib = await import('../lib/scratch.mjs')
  assert.equal(run.PHASE_KEY_ALIASES, phase.PHASE_KEY_ALIASES)
  assert.equal(run.normalizePhase, phase.normalizePhase)
  assert.equal(run.phasePathOf, phase.phasePathOf)
  assert.equal(run.runProtectedRoots, scratchLib.runProtectedRoots)
})

test('git kills a call that outlives timeoutMs and says so', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chrono-git-timeout-'))
  try {
    git(dir, ['init', '--quiet'])
    const started = Date.now()
    assert.throws(() => git(dir, ['-c', 'alias.hang=!sleep 3', 'hang'], { timeoutMs: 300 }), /did not finish within 300 ms/)
    assert.ok(Date.now() - started < 2500, 'the call was not cut short')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
