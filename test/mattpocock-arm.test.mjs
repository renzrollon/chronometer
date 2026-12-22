// The mattpocock recipe (change add-pack-arms, task 2.3; specs arm-recipes: Mattpocock tickets have a closed
// state, Mattpocock workflow completeness, Shared autonomy block). setup.sh runs for real against a throwaway
// git source that holds the three seed files; nothing is fetched.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

import { splitAutonomy, validateArm } from '../lib/catalog.mjs'
import { taskCounts, workflowComplete } from '../lib/fired.mjs'
import { matchGlob } from '../lib/globs.mjs'
import { decideContinuation } from '../lib/gate.mjs'
import { writeScaffold } from '../lib/scaffold.mjs'
import { git } from '../lib/workdir.mjs'

const ARM_DIR = resolve(import.meta.dirname, '..', 'arms', 'mattpocock')
const readArm = () => JSON.parse(readFileSync(join(ARM_DIR, 'arm.json'), 'utf8'))
const SEED_PATH = 'skills/engineering/setup-matt-pocock-skills'
const SEEDS = {
  'issue-tracker-local.md': '# Issue tracker: Local Markdown\n\nIssues and specs for this repo live as markdown files in `.scratch/`.\n\n## When a skill says "publish to the issue tracker"\n\nCreate a new file under `.scratch/<feature-slug>/`.\n',
  'domain.md': '# Domain docs\n\nSingle-context.\n',
  'triage-labels.md': '# Triage labels\n\nready-for-agent\n'
}
const CLOSING = [
  '',
  '## When a skill says to resolve or close a ticket',
  '',
  'Write every acceptance criterion of a ticket as a checkbox (`- [ ]`), at least one per ticket. Tick each criterion that holds (`- [x]`), then set the ticket\'s `**Status:**` line to `resolved`. Leave a criterion that does not hold unticked.',
  ''
].join('\n')

const scratch = []
const tmp = label => {
  const dir = mkdtempSync(join(tmpdir(), `chrono-mattpocock-${label}-`))
  scratch.push(dir)
  return dir
}
test.after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

/** A throwaway git repository holding the seed files, minus those named in `without`. */
function seedSource({ without = [] } = {}) {
  const dir = tmp('source')
  git(dir, ['init', '--quiet', '--initial-branch=main'])
  mkdirSync(join(dir, SEED_PATH), { recursive: true })
  for (const [name, text] of Object.entries(SEEDS)) {
    if (!without.includes(name)) writeFileSync(join(dir, SEED_PATH, name), text)
  }
  writeFileSync(join(dir, 'README.md'), 'source\n')
  git(dir, ['add', '-A'])
  git(dir, ['commit', '--quiet', '-m', 'seed'])
  return { dir, commit: git(dir, ['rev-parse', 'HEAD']) }
}

/** Run the shipped setup.sh in a work tree that holds a committed CLAUDE.md, against `source`. */
function runSetup({ source = seedSource() } = {}) {
  const holder = tmp('arm')
  const work = tmp('work')
  const copy = join(holder, 'mattpocock')
  cpSync(ARM_DIR, copy, { recursive: true })
  const arm = JSON.parse(readFileSync(join(copy, 'arm.json'), 'utf8'))
  arm.source = { url: source.dir, sha: source.commit }
  writeFileSync(join(copy, 'arm.json'), JSON.stringify(arm, null, 2))
  git(work, ['init', '--quiet', '--initial-branch=main'])
  writeFileSync(join(work, 'CLAUDE.md'), 'project rules\n')
  git(work, ['add', '-A'])
  git(work, ['commit', '--quiet', '-m', 'baseline'])
  const run = spawnSync('sh', [join(copy, 'setup.sh')], {
    cwd: work,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: work, CHRONOMETER_TASK: 'T1', CHRONOMETER_ARM_DIR: join(holder, 'clone') }
  })
  return { run, work, copy, output: `${run.stdout}${run.stderr}` }
}

// --- setup.sh ---------------------------------------------------------------------------------------------

test('the tracker document is the seed followed by the closing section, and the other seeds are copied unchanged', () => {
  const { run, work } = runSetup()
  assert.equal(run.status, 0, run.stderr)
  const tracker = readFileSync(join(work, 'docs/agents/issue-tracker.md'), 'utf8')
  assert.ok(tracker.startsWith(SEEDS['issue-tracker-local.md']), "the pack's own text comes first, unchanged")
  assert.equal(tracker, SEEDS['issue-tracker-local.md'] + CLOSING)
  assert.equal(readFileSync(join(work, 'docs/agents/domain.md'), 'utf8'), SEEDS['domain.md'])
  assert.equal(readFileSync(join(work, 'docs/agents/triage-labels.md'), 'utf8'), SEEDS['triage-labels.md'])
})

test('a missing seed still refuses setup and names it', () => {
  const { run, output } = runSetup({ source: seedSource({ without: ['triage-labels.md'] }) })
  assert.notEqual(run.status, 0)
  assert.match(output, /triage-labels\.md/)
})

test('after writeScaffold the tracker document is in the scaffold commit and the graded diff is empty', () => {
  const { run, work, copy } = runSetup()
  assert.equal(run.status, 0, run.stderr)
  const { gradingBase } = writeScaffold({ workDir: work, armDir: copy, armName: 'mattpocock', target: { name: 'plain' } })
  const inScaffold = git(work, ['show', `${gradingBase}:docs/agents/issue-tracker.md`], { trim: false })
  assert.ok(inScaffold.endsWith(CLOSING))
  assert.equal(git(work, ['diff', gradingBase, 'HEAD'], { trim: false }), '')
})

// arm-recipes: The packs that commit have a git identity
test('after setup a plain git commit works on a machine with no git identity', () => {
  const { run, work } = runSetup()
  assert.equal(run.status, 0, run.stderr)
  const env = { PATH: process.env.PATH, HOME: tmp('home'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const commit = spawnSync('git', ['-c', 'user.useConfigOnly=true', 'commit', '--allow-empty', '-m', 'feat: a ticket'], { cwd: work, encoding: 'utf8', env })
  assert.equal(commit.status, 0, commit.stderr)
  assert.equal(git(work, ['log', '-1', '--format=%an <%ae>']), 'chronometer <eval@chronometer.invalid>')
})

// --- the recipe ---------------------------------------------------------------------------------------------

test('the recipe is a valid arm and declares the design-5 keys', () => {
  const arm = readArm()
  assert.deepEqual(validateArm(arm, { name: 'mattpocock' }), [])
  assert.deepEqual(arm.steps.map(s => s.stage), ['grill', 'spec', 'tickets', 'implement'])
  assert.equal(arm.commits, true)
  assert.deepEqual(arm.probes, ['plugin-slash-user-only', 'mattpocock-chain'])
  assert.equal(arm.bootstrapMarker, null)
  assert.deepEqual(arm.discover, { specFile: { glob: '.scratch/*/spec.md' } })
  assert.deepEqual(arm.evidence, ['.scratch/*/spec.md', '.scratch/*/issues/*.md'])
})

test('the task list is the implement predicate, and the implement step runs in place in a fresh session', () => {
  const arm = readArm()
  const implement = arm.steps.find(s => s.stage === 'implement')
  assert.equal(arm.taskList, '.scratch/*/issues/*.md')
  assert.equal(implement.repeatUntil.tasksChecked, arm.taskList)
  assert.equal(implement.repeatUntil.max, 3)
  assert.equal(implement.resume, 'none')
  assert.match(implement.prompt, /^\/mattpocock-skills:implement \{specFile\} and every ticket in the issues folder beside it, blockers first\./)
  assert.equal(matchGlob(arm.taskList, '.scratch/menu-notes/issues/01-add-notes.md'), true)
  assert.equal(matchGlob(arm.taskList, '.scratch/menu-notes/spec.md'), false)
  const open = decideContinuation({ stepIndex: 3, step: implement, resultText: 'x', treeChanged: true, predicateMet: false, repeatsDone: 0, gatesDone: 0 })
  assert.equal(open.action, 'resume')
})

test('no step names implement-spec or GLOSSARY.md', () => {
  const text = JSON.stringify(readArm().steps)
  assert.doesNotMatch(text, /implement-spec/)
  assert.doesNotMatch(text, /GLOSSARY\.md/)
})

test('the grill repeat reads the closing line the autonomy block asks for, and not a looser phrase', () => {
  const grill = readArm().steps[0]
  const pattern = new RegExp(grill.repeatUntil.resultPattern)
  assert.equal(grill.repeatUntil.max, 3)
  const { specific } = splitAutonomy(readFileSync(join(ARM_DIR, 'CLAUDE.append.md'), 'utf8'))
  const grilling = specific.split('\n').find(line => line.startsWith('Grilling:'))
  const asked = /the line: (.+)$/.exec(grilling)?.[1]
  assert.equal(asked, 'Shared understanding reached.')
  assert.match(asked, pattern)
  assert.match('Shared understanding reached', pattern)
  assert.doesNotMatch('Go on until we reach a shared understanding.', pattern)
  assert.match(grill.repeatUntil.continuePrompt, /Shared understanding reached/)
})

test('the --append-system-prompt flag on every step equals no-human.txt', () => {
  const expected = readFileSync(join(ARM_DIR, 'no-human.txt'), 'utf8').trimEnd()
  for (const [i, step] of readArm().steps.entries()) {
    assert.deepEqual(step.flags, ['--append-system-prompt', expected], `step ${i + 1}`)
  }
})

test('the code-review line asks for the commit before the review, and NOTES.md names the departure and its reason', () => {
  const { specific } = splitAutonomy(readFileSync(join(ARM_DIR, 'CLAUDE.append.md'), 'utf8'))
  const review = specific.split('\n').find(line => line.startsWith('Code review:'))
  assert.match(review, /mattpocock-skills:code-review/)
  assert.match(review, /fixed point is the commit the branch was on when the implementation started/)
  assert.match(review, /commit the work before the review/)
  assert.doesNotMatch(specific, /Integration branch/)
  const notes = readFileSync(join(ARM_DIR, 'NOTES.md'), 'utf8')
  assert.match(notes, /commit before the code review/i)
  assert.match(notes, /compares it with `HEAD`/)
  assert.match(notes, /empty diff/)
})

test("taskCounts counts the pack's ticket template as two open tasks", () => {
  const template = [
    '# <NN>: <Ticket title>',
    '',
    '**What to build:** the end-to-end behaviour this ticket makes work.',
    '',
    '**Blocked by:** None (can start immediately).',
    '',
    '**Status:** ready-for-agent',
    '',
    '- [ ] Acceptance criterion 1',
    '- [ ] Acceptance criterion 2',
    ''
  ].join('\n')
  assert.deepEqual(taskCounts(template), { checked: 0, total: 2 })
})

// --- workflowComplete with the shipped evidence and task list ---------------------------------------------------

const ticket = ({ n, ticks, status = 'resolved' }) =>
  [`# ${n}: ticket`, '', `**Status:** ${status}`, '', ...ticks.map((t, i) => `- [${t ? 'x' : ' '}] Criterion ${i + 1}`), ''].join('\n')

function finishedRun(tickets) {
  const work = tmp('run')
  const cfg = tmp('cfg')
  const dir = join(work, '.scratch', 'menu-notes')
  mkdirSync(join(dir, 'issues'), { recursive: true })
  writeFileSync(join(dir, 'spec.md'), '# Spec\n')
  for (const [name, text] of Object.entries(tickets)) writeFileSync(join(dir, 'issues', name), text)
  const { evidence, taskList } = readArm()
  return workflowComplete({ evidence, taskList, workDir: work, cfgDir: cfg })
}

test('every criterion of three tickets ticked completes the workflow', () => {
  const result = finishedRun({
    '01-a.md': ticket({ n: '01', ticks: [true, true] }),
    '02-b.md': ticket({ n: '02', ticks: [true] }),
    '03-c.md': ticket({ n: '03', ticks: [true, true, true] })
  })
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.tasks, { checked: 6, total: 6 })
})

test('one unticked criterion fails and names that ticket and its counts', () => {
  const result = finishedRun({
    '01-a.md': ticket({ n: '01', ticks: [true, true] }),
    '02-b.md': ticket({ n: '02', ticks: [true, false] }),
    '03-c.md': ticket({ n: '03', ticks: [true] })
  })
  assert.equal(result.status, 'fail')
  assert.match(result.detail, /\.scratch\/menu-notes\/issues\/02-b\.md: 1\/2 tasks checked/)
  assert.doesNotMatch(result.detail, /01-a\.md|03-c\.md/)
})

test('the status line is not read: ticked criteria with ready-for-agent still pass', () => {
  const result = finishedRun({
    '01-a.md': ticket({ n: '01', ticks: [true], status: 'ready-for-agent' }),
    '02-b.md': ticket({ n: '02', ticks: [true] })
  })
  assert.equal(result.status, 'pass')
})

test('a ticket with no checkbox fails', () => {
  const result = finishedRun({
    '01-a.md': ticket({ n: '01', ticks: [true] }),
    '02-b.md': '# 02: ticket\n\n**Status:** resolved\n\nDone, no criteria listed.\n'
  })
  assert.equal(result.status, 'fail')
  assert.match(result.detail, /02-b\.md holds no task/)
})
