// The blind copy of one stored run that a review call reads (change add-answer-review; spec
// answer-review; design §3).
//
// Written before the code (task 1.3). The module is loaded by each test, so while it is missing each
// test fails on its own. This file fixes this surface:
//
//   lib/review-tree.mjs  buildReviewTree({ runDir, snapshotDir, target, dest, brief, contract, armTerms })
//     dest        an absent directory to rebuild the run into; the caller owns it and removes it
//     armTerms    the catalog's arm terms, beside the judge's built-in ones
//     -> {
//          files:       { [path]: text }        the blind copy, scrubbed, paths from the repository's root
//          changed:     [path]                  the files of `files` that the answer added or changed
//          notShown:    [{ path, reason }]      too large, not text, or a link
//          leftForName: number                  files left out because their path holds an arm's name
//          diff:        string                  the run's diff.patch, stripped and scrubbed like the tree
//          scrub:       text => text            the same replacement, for the prompt, brief and contract
//        }
//
// Every stored run is made the way the driver stores one: a baseline, a scaffold commit, the run's
// commit, then meta.json, diff.patch and run.bundle. No target source is read.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { git, initBaseline, writeBundle } from '../lib/workdir.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-review-tree-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const tmp = () => mkdtempSync(join(TMP, 'd-'))

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

/** Every file under `dir` as { relative path: bytes in base64 }. */
function bytesOf(dir, prefix = '') {
  const found = {}
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) Object.assign(found, bytesOf(dir, path))
    else found[path] = readFileSync(join(dir, path)).toString('base64')
  }
  return found
}

const TARGET = { name: 'fxt', projectDir: '.', runner: 'node-test', install: null }

const MENU = 'export const menu = ["soup"]\n'
const MENU2 = 'export const menu = ["soup", "bread"]\n'

/**
 * Store one run. `snapshot`, `scaffold` and `answer` are files by path. `links` (path -> where it
 * points), `removed` and `renamed` ([from, to]) are more of what the run did.
 */
function storeRun({ snapshot = { 'src/menu.mjs': MENU }, scaffold = {}, answer = {}, links = {}, removed = [], renamed = [], livingSpecs }) {
  const snapshotDir = put(tmp(), snapshot)
  const work = join(tmp(), 'work')
  const withhold = livingSpecs?.state === 'withheld' ? livingSpecs.dirs : []
  const { sha: baseline } = initBaseline({ snapshotDir, workDir: work, withhold })
  const commit = subject => {
    git(work, ['add', '-A', '-f'])
    git(work, ['commit', '--quiet', '--allow-empty', '-m', subject])
    return git(work, ['rev-parse', 'HEAD'])
  }
  put(work, scaffold)
  const gradingBase = commit('scaffold: vibe')
  for (const path of removed) rmSync(join(work, path))
  for (const [from, to] of renamed) renameSync(join(work, from), join(work, to))
  put(work, answer)
  for (const [path, to] of Object.entries(links)) {
    mkdirSync(dirname(join(work, path)), { recursive: true })
    symlinkSync(to, join(work, path))
  }
  const head = commit('feat: the answer')
  const runDir = tmp()
  put(runDir, {
    'meta.json': JSON.stringify({ task: 'fxt-1', arm: 'vibe', baseline, gradingBase, head, commits: [], ...(livingSpecs ? { livingSpecs } : {}) }),
    'diff.patch': git(work, ['diff', '--no-color', `${gradingBase}..HEAD`], { trim: false })
  })
  writeBundle({ dir: work, baseline, out: join(runDir, 'run.bundle') })
  return { runDir, snapshotDir }
}

async function build(run, { target = TARGET, brief = 'List the menu.', contract = '', armTerms = [] } = {}) {
  const { buildReviewTree } = await import('../lib/review-tree.mjs')
  return buildReviewTree({ ...run, target, dest: join(tmp(), 'tree'), brief, contract, armTerms })
}

const pathsOf = tree => Object.keys(tree.files).sort()
const sorted = list => [...list].sort()
/** Everything of a tree that can reach a call, as one text. */
const everything = tree => JSON.stringify([tree.files, tree.changed, tree.notShown, tree.diff])

describe('The path rule', () => {
  it('a tree does not show who had the specs', async () => {
    const snapshot = {
      'CLAUDE.md': 'project rules\n',
      'src/menu.mjs': MENU,
      'openspec/config.yaml': 'schema: spec-driven\n',
      'openspec/specs/menu/spec.md': 'LIVING-SPEC-LINE\n'
    }
    const answer = { 'src/menu.mjs': MENU2, 'openspec/config.yaml': 'schema: written-LIVING-SPEC-LINE\n' }
    const target = { ...TARGET, livingSpecDirs: ['openspec'] }
    const kept = storeRun({ snapshot, answer, scaffold: { 'CLAUDE.md': 'project rules\nthe arm\n' }, livingSpecs: { state: 'kept', dirs: ['openspec'] } })
    const withheld = storeRun({
      snapshot,
      answer,
      scaffold: { 'CLAUDE.md': 'project rules\nthe living specs are withheld\nthe arm\n' },
      livingSpecs: { state: 'withheld', dirs: ['openspec'] }
    })
    const [a, b] = [await build(kept, { target }), await build(withheld, { target })]
    for (const tree of [a, b]) {
      assert.deepEqual(pathsOf(tree), ['src/menu.mjs'])
      assert.deepEqual(tree.changed, ['src/menu.mjs'])
      assert.deepEqual(tree.notShown, [])
      assert.ok(tree.diff.includes('"bread"'))
      assert.doesNotMatch(everything(tree), /openspec|LIVING-SPEC-LINE|withheld/)
    }
    assert.equal(a.diff, b.diff)
  })

  it('a target that declares no living-spec directory still shows no living spec', async () => {
    const run = storeRun({
      snapshot: { 'src/menu.mjs': MENU, 'docs/specs/menu.md': 'a document\n', 'openspec/specs/menu/spec.md': 'LIVING-SPEC-LINE\n' },
      answer: { 'src/menu.mjs': MENU2, 'openspec/specs/menu/spec.md': 'LIVING-SPEC-LINE changed\n' }
    })
    const tree = await build(run)
    assert.deepEqual(pathsOf(tree), ['docs/specs/menu.md', 'src/menu.mjs'], 'another folder named specs is not a living spec')
    assert.deepEqual(tree.changed, ['src/menu.mjs'])
    assert.equal(tree.leftForName, 0, 'the path rule leaves it out, not the name in its path')
    assert.doesNotMatch(everything(tree), /LIVING-SPEC-LINE/)
  })

  it('what the scaffold added or changed is not the answer', async () => {
    const run = storeRun({
      snapshot: { 'CLAUDE.md': 'rules\n', 'web/CLAUDE.md': 'rules\n', 'tools/config.json': '{}\n', 'tools/keep.json': '{}\n', 'src/menu.mjs': MENU },
      scaffold: {
        'CLAUDE.md': 'rules\nSCAFFOLD-LINE\n',
        '.opentool/skill.md': 'SCAFFOLD-LINE\n',
        'tools/config.json': '{ "note": "SCAFFOLD-LINE" }\n'
      },
      answer: { 'src/menu.mjs': MENU2 }
    })
    const tree = await build(run)
    assert.deepEqual(pathsOf(tree), ['src/menu.mjs', 'tools/keep.json'])
    assert.equal(tree.files['src/menu.mjs'], MENU2)
    assert.doesNotMatch(everything(tree), /SCAFFOLD-LINE/)
  })

  it('a planning folder the run left behind, a tool folder, .git and the dependency directory are not shown', async () => {
    const left = 'WORKFLOW-LINE\n'
    const run = storeRun({
      answer: {
        'src/menu.mjs': MENU2,
        '.gitignore': 'dist/\n',
        'openspec/changes/x/tasks.md': left,
        'docs/plans/p.md': left,
        'GLOSSARY.md': left,
        '.claude/settings.json': left,
        '.claude/blob.bin': Buffer.from([0, 1, 2]),
        'web/.claude/notes.md': left,
        'web/CLAUDE.md': left,
        'node_modules/dep/index.js': left
      }
    })
    const before = [bytesOf(run.runDir), bytesOf(run.snapshotDir)]
    const tree = await build(run, { target: { ...TARGET, install: { dir: 'node_modules' } } })
    assert.deepEqual(pathsOf(tree), ['.gitignore', 'src/menu.mjs'])
    assert.deepEqual(sorted(tree.changed), ['.gitignore', 'src/menu.mjs'])
    assert.deepEqual(tree.notShown, [], 'a path the rule leaves out is not named either')
    assert.equal(tree.leftForName, 0)
    assert.ok(tree.diff.includes('src/menu.mjs') && tree.diff.includes('dist/'))
    assert.doesNotMatch(everything(tree), /WORKFLOW-LINE|node_modules|\.claude|CLAUDE|GLOSSARY|tasks\.md|docs\/plans/)
    assert.deepEqual([bytesOf(run.runDir), bytesOf(run.snapshotDir)], before, 'the stored run and the snapshot are as they were')
  })
})

describe('What cannot be shown', () => {
  it('a file that cannot be shown is named', async () => {
    const limit = 256 * 1024
    const run = storeRun({
      answer: {
        'src/big.mjs': `// ${'x'.repeat(400 * 1024)}\n`,
        'src/exact.mjs': 'x'.repeat(limit),
        'src/over.mjs': 'x'.repeat(limit + 1),
        // Under the limit in characters and over it in bytes.
        'src/wide.mjs': 'é'.repeat(140_000),
        'src/logo.bin': Buffer.from([0x89, 0x50, 0, 0, 1, 2, 0, 3])
      }
    })
    const tree = await build(run)
    assert.deepEqual(pathsOf(tree), ['src/exact.mjs', 'src/menu.mjs'])
    assert.equal(tree.files['src/exact.mjs'].length, limit, 'a file of exactly 256 KiB is shown whole')
    const reasons = new Map(tree.notShown.map(entry => [entry.path, entry.reason]))
    assert.deepEqual(sorted(reasons.keys()), ['src/big.mjs', 'src/logo.bin', 'src/over.mjs', 'src/wide.mjs'])
    for (const path of ['src/big.mjs', 'src/over.mjs', 'src/wide.mjs']) assert.match(reasons.get(path), /256|large|size/i, path)
    assert.match(reasons.get('src/logo.bin'), /text|binary/i)
  })

  it('a link is not followed, to a file or a folder, out of the tree or inside it', async () => {
    const outside = put(tmp(), { 'secret.txt': 'OUTSIDE-SECRET\n' })
    const run = storeRun({
      answer: { 'src/menu.mjs': MENU2 },
      links: { 'src/out-file.txt': join(outside, 'secret.txt'), 'src/out-folder': outside, 'src/in.mjs': 'menu.mjs' }
    })
    const tree = await build(run)
    assert.deepEqual(pathsOf(tree), ['src/menu.mjs'])
    assert.doesNotMatch(JSON.stringify(tree.files), /OUTSIDE-SECRET/)
    assert.doesNotMatch(tree.diff, /OUTSIDE-SECRET/)
    assert.deepEqual(sorted(tree.notShown.map(entry => entry.path)), ['src/in.mjs', 'src/out-file.txt', 'src/out-folder'])
    for (const entry of tree.notShown) assert.match(entry.reason, /link/i, entry.path)
    assert.ok(!JSON.stringify(tree.notShown).includes(outside), 'the place a link leads out to is not named')
  })
})

describe('Arm names', () => {
  it('a comment that names a workflow', async () => {
    const run = storeRun({
      snapshot: { 'src/menu.mjs': `// openspec: the old list\n${MENU}` },
      answer: { 'src/menu.mjs': `// per SuperPowers plan step 3\n// spec_kit, Spec Kit, ZephyrFlow\n${MENU2}` }
    })
    const tree = await build(run, { armTerms: ['zephyr-flow'] })
    const named = /superpowers|openspec|spec[-_ ]?kit|zephyr[-_ ]?flow/i
    assert.equal(tree.files['src/menu.mjs'], `// per [redacted] plan step 3\n// [redacted], [redacted], [redacted]\n${MENU2}`)
    assert.doesNotMatch(tree.diff, named, 'removed lines are scrubbed too')
    assert.ok(tree.diff.includes('+// per [redacted] plan step 3'))
    assert.ok(tree.diff.includes('-// [redacted]: the old list'))
    assert.equal(tree.scrub('Use superpowers and zephyr_flow.'), 'Use [redacted] and [redacted].')
  })

  it('a file named after a tool is left out and counted without its name', async () => {
    const run = storeRun({
      answer: {
        'src/menu.mjs': MENU2,
        'docs/specification.md': 'a document\n',
        'docs/speckit-notes.md': 'NAMED-LINE\n',
        'docs/spec_kit-notes.md': 'NAMED-LINE\n',
        'docs/SpecKit/readme.md': 'NAMED-LINE\n',
        'docs/zephyrflow.md': 'NAMED-LINE\n',
        'docs/spec-kit.bin': Buffer.from([0, 1, 2])
      },
      links: { 'docs/superpowers-link': '../src/menu.mjs' }
    })
    const tree = await build(run, { armTerms: ['zephyr-flow'] })
    assert.deepEqual(pathsOf(tree), ['docs/specification.md', 'src/menu.mjs'])
    assert.deepEqual(sorted(tree.changed), ['docs/specification.md', 'src/menu.mjs'])
    assert.equal(tree.leftForName, 6)
    assert.deepEqual(tree.notShown, [])
    assert.doesNotMatch(everything(tree), /spec[-_ ]?kit|superpowers|zephyr[-_ ]?flow|NAMED-LINE/i)
  })
})

/** A run that planned the changes `planned` (artifact paths) and left `text` in src/menu.mjs. */
const plannedRun = (planned, text, extra = {}) =>
  storeRun({ ...extra, answer: { ...Object.fromEntries(planned.map(path => [path, 'a plan\n'])), 'src/menu.mjs': text, ...extra.answer } })

describe("The names of the run's own planned changes", () => {
  it("the run's own change name, in the tree, the diff and the prompt's text", async () => {
    const run = plannedRun(['openspec/changes/add-bulk-confirm/proposal.md'], '// (add-bulk-confirm D5) Add-Bulk-Confirm add_bulk_confirm\n')
    const tree = await build(run)
    assert.equal(tree.files['src/menu.mjs'], '// ([redacted] D5) [redacted] add_bulk_confirm\n', 'the separators are matched as written')
    assert.ok(tree.diff.includes('+// ([redacted] D5) [redacted] add_bulk_confirm'))
    assert.equal(tree.scrub('see add-bulk-confirm'), 'see [redacted]')
  })

  it('an archived change without its date, a folder directly under specs/, and names with _ or a dot', async () => {
    const run = plannedRun(
      [
        'openspec/changes/archive/2026-12-30-add-bulk-confirm/proposal.md',
        'specs/007-menu-export/spec.md',
        'openspec/changes/stock_audit/proposal.md',
        'openspec/changes/add-v1.2/proposal.md'
      ],
      '// add-bulk-confirm 007-menu-export stock_audit stock-audit add-v1.2 add-v1x2 archive\n'
    )
    const tree = await build(run)
    assert.equal(tree.files['src/menu.mjs'], '// [redacted] [redacted] [redacted] stock-audit [redacted] add-v1x2 archive\n')
  })

  it("a tool's fixed folders, a nested folder, a plain file and a folder the run did not add give no name", async () => {
    const words = '// plans specs archive roll-out menu-export notes-file over-view bash-helpers old-cleanup\n'
    const run = plannedRun(
      [
        'docs/superpowers/plans/a.md',
        'docs/superpowers/specs/b.md',
        'docs/plans/roll-out/plan.md',
        'openspec/changes/archive/readme.md',
        'openspec/changes/add-x/specs/menu-export/spec.md',
        'openspec/changes/notes-file.md',
        'specs/over-view.md',
        '.specify/scripts/bash-helpers/run.sh',
        'openspec/changes/old-cleanup/tasks.md'
      ],
      words,
      { snapshot: { 'src/menu.mjs': MENU, 'openspec/changes/old-cleanup/proposal.md': 'was here at the start\n' } }
    )
    const tree = await build(run)
    assert.equal(tree.files['src/menu.mjs'], words)
  })

  it('a name that a path of the code holds stays', async () => {
    const menu = "import { confirm } from './routes/bulk-confirm.mjs'\n// bulk-confirm\n"
    const run = plannedRun(['openspec/changes/bulk-confirm/proposal.md'], menu, {
      answer: { 'src/routes/bulk-confirm.mjs': 'export const confirm = "bulk-confirm"\n' }
    })
    const tree = await build(run)
    assert.equal(tree.files['src/menu.mjs'], menu)
    assert.equal(tree.files['src/routes/bulk-confirm.mjs'], 'export const confirm = "bulk-confirm"\n')
    assert.doesNotMatch(tree.diff, /\[redacted\]/)
  })

  it('a name inside a longer word stays', async () => {
    const run = plannedRun(['openspec/changes/bulk-confirm/proposal.md'], '// bulkConfirm bulk-confirmation xbulk-confirm (bulk-confirm)\n')
    const tree = await build(run)
    assert.equal(tree.files['src/menu.mjs'], '// bulkConfirm bulk-confirmation xbulk-confirm ([redacted])\n')
  })

  it('a name with no separator, and a name the brief or the contract holds, stay', async () => {
    const run = plannedRun(
      ['refunds', 'menu-search', 'stock-count', 'add-export'].map(name => `openspec/changes/${name}/proposal.md`),
      '// refunds menu-search stock-count add-export\n'
    )
    const tree = await build(run, { brief: 'Add menu-search to the menu.', contract: 'The route is /stock-count.\n' })
    assert.equal(tree.files['src/menu.mjs'], '// refunds menu-search stock-count [redacted]\n')
    assert.equal(tree.scrub('menu-search stock-count'), 'menu-search stock-count')
  })
})

describe('The diff', () => {
  it('the answer changed a file the scaffold added, and the marked files are those of the run commit', async () => {
    const run = storeRun({
      snapshot: {
        'src/menu.mjs': MENU,
        'src/old.mjs': 'export const moved = "a line long enough to be seen as a rename"\n',
        'src/gone.mjs': 'export const gone = 1\n',
        'src/same.mjs': 'export const same = 1\n'
      },
      scaffold: { 'tools/notes.md': 'SCAFFOLD-LINE\n' },
      answer: { 'tools/notes.md': 'SCAFFOLD-LINE changed\n', 'src/menu.mjs': MENU2, 'src/café.mjs': 'export const cafe = 1\n' },
      removed: ['src/gone.mjs'],
      renamed: [['src/old.mjs', 'src/new.mjs']]
    })
    const tree = await build(run)
    assert.deepEqual(pathsOf(tree), ['src/café.mjs', 'src/menu.mjs', 'src/new.mjs', 'src/same.mjs'])
    assert.deepEqual(sorted(tree.changed), ['src/café.mjs', 'src/menu.mjs', 'src/new.mjs'])
    assert.doesNotMatch(everything(tree), /SCAFFOLD-LINE|tools\/notes/)
    assert.ok(tree.diff.includes('"bread"') && tree.diff.includes('src/gone.mjs'), 'what the answer removed is in the diff')
  })
})
