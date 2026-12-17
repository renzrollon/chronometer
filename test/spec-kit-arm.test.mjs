// The spec-kit recipe (change add-pack-arms, task 2.1; specs arm-recipes: Spec-kit setup leaves only real
// tasks in the task template, Spec-kit constitution names the task's target, Spec-kit workflow completeness).
// setup.sh runs for real against a stub `uv` that writes what `specify init` writes; nothing is fetched.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

import { validateArm } from '../lib/catalog.mjs'
import { taskCounts, workflowComplete } from '../lib/fired.mjs'
import { matchGlob } from '../lib/globs.mjs'
import { decideContinuation } from '../lib/gate.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const ARM_DIR = join(ROOT, 'arms', 'spec-kit')
const LEGEND = '- [P] tasks = different files, no dependencies'
const readArm = () => JSON.parse(readFileSync(join(ARM_DIR, 'arm.json'), 'utf8'))

const scratch = []
const tmp = label => {
  const dir = mkdtempSync(join(tmpdir(), `chrono-speckit-${label}-`))
  scratch.push(dir)
  return dir
}
test.after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

// The slice of the pinned tasks-template.md that matters: numbered sample tasks and the legend.
const templateText = legends =>
  [
    '# Tasks: [FEATURE NAME]',
    '- **[P]**: Can run in parallel (different files, no dependencies)',
    '- [ ] T001 Create project structure per implementation plan',
    '- [ ] T002 Initialize [language] project with [framework] dependencies',
    '- [ ] T003 [P] Configure linting and formatting tools',
    '- [ ] TXXX Code cleanup and refactoring',
    '## Notes',
    ...Array.from({ length: legends }, () => LEGEND),
    '- Commit after each task',
    ''
  ].join('\n')

/** A stub `uv`: `--version` prints the pin, `tool run` writes the init tree with `legends` legend lines. */
function stubUv(dir, { version = '0.12.24', legends = 1 } = {}) {
  const template = join(dir, 'template.md')
  writeFileSync(template, templateText(legends))
  const script = [
    '#!/bin/sh',
    `if [ "\${1:-}" = "--version" ]; then echo "uv ${version}"; exit 0; fi`,
    'if [ "${1:-}" = "tool" ] && [ "${2:-}" = "run" ]; then',
    '  mkdir -p .specify/templates .specify/memory .claude/skills/speckit-specify',
    `  cp '${template}' .specify/templates/tasks-template.md`,
    '  echo "# [PROJECT_NAME] Constitution" > .specify/memory/constitution.md',
    '  echo "skill" > .claude/skills/speckit-specify/SKILL.md',
    '  exit 0',
    'fi',
    'exit 2',
    ''
  ].join('\n')
  const file = join(dir, 'uv')
  writeFileSync(file, script)
  chmodSync(file, 0o755)
}

/** Run the shipped setup.sh in a fresh work directory; `projectDir` null leaves the variable unset. */
function runSetup({ projectDir = '.', legends = 1, mutate = () => {} } = {}) {
  const unset = projectDir === null
  const holder = tmp('arm')
  const work = tmp('work')
  const stubs = tmp('stub')
  const copy = join(holder, 'spec-kit')
  cpSync(ARM_DIR, copy, { recursive: true })
  const arm = JSON.parse(readFileSync(join(copy, 'arm.json'), 'utf8'))
  mutate(arm)
  writeFileSync(join(copy, 'arm.json'), JSON.stringify(arm, null, 2))
  stubUv(stubs, { legends })
  const env = { PATH: `${stubs}:${process.env.PATH}`, HOME: work, CHRONOMETER_TASK: 'T1' }
  if (!unset) env.CHRONOMETER_TARGET_PROJECT_DIR = projectDir
  const run = spawnSync('sh', [join(copy, 'setup.sh')], { cwd: work, encoding: 'utf8', env })
  return { run, work, output: `${run.stdout}${run.stderr}` }
}

const read = (work, path) => readFileSync(join(work, path), 'utf8')

// --- setup.sh ---------------------------------------------------------------------------------------------

test('setup keeps the legend and the task counter no longer counts it, while the sample tasks still count', () => {
  const { run, work } = runSetup()
  assert.equal(run.status, 0, run.stderr)
  const text = read(work, '.specify/templates/tasks-template.md')
  assert.ok(text.includes('- `[P]` tasks = different files, no dependencies'), 'the legend keeps its meaning')
  assert.ok(!text.split('\n').includes(LEGEND), 'the bare legend line is gone')
  assert.deepEqual(taskCounts(text), { checked: 0, total: 4 }, 'the numbered sample tasks still count, the legend does not')
  assert.deepEqual(taskCounts(templateText(1)), { checked: 0, total: 5 }, 'the stub template alone counts the legend')
})

for (const legends of [0, 2]) {
  test(`${legends} legend lines refuse setup and name the file`, () => {
    const { run, output } = runSetup({ legends })
    assert.notEqual(run.status, 0)
    assert.match(output, /\.specify\/templates\/tasks-template\.md/)
    assert.ok(output.includes(LEGEND), 'the line it looked for is named')
  })
}

test('the constitution names CLAUDE.md and npm test in hub, with no kettle convention', () => {
  const { run, work } = runSetup({ projectDir: 'hub' })
  assert.equal(run.status, 0, run.stderr)
  const text = read(work, '.specify/memory/constitution.md')
  assert.equal(text, 'Follow the conventions in CLAUDE.md. The test command is `npm test`, run in hub.\n')
  assert.doesNotMatch(text, /pence|domain errors|injected clocks|zero dependencies|\.mjs/)
})

test('the constitution names the repository root for a kettle task', () => {
  const { run, work } = runSetup({ projectDir: '.' })
  assert.equal(run.status, 0, run.stderr)
  const text = read(work, '.specify/memory/constitution.md')
  assert.equal(text, 'Follow the conventions in CLAUDE.md. The test command is `npm test`, run in the repository root.\n')
  assert.doesNotMatch(text, /pence|domain errors|injected clocks|zero dependencies|\.mjs/)
})

test('an unset CHRONOMETER_TARGET_PROJECT_DIR refuses setup and names the variable, before uv runs', () => {
  const { run, output, work } = runSetup({ projectDir: null })
  assert.notEqual(run.status, 0)
  assert.match(output, /CHRONOMETER_TARGET_PROJECT_DIR/)
  assert.equal(existsSync(join(work, '.specify')), false, 'specify init did not run')
})

test('the unset variable is refused before the uv check', () => {
  const holder = tmp('arm')
  const work = tmp('work')
  const copy = join(holder, 'spec-kit')
  cpSync(ARM_DIR, copy, { recursive: true })
  const bin = tmp('bin')
  symlinkSync(process.execPath, join(bin, 'node'))
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: work }
  const run = spawnSync('sh', [join(copy, 'setup.sh')], { cwd: work, encoding: 'utf8', env })
  assert.notEqual(run.status, 0)
  assert.match(`${run.stdout}${run.stderr}`, /CHRONOMETER_TARGET_PROJECT_DIR/, 'no uv on PATH, yet the variable is named first')
})

test('a null source.url is still named first, even with the variable unset', () => {
  const { run, output } = runSetup({ projectDir: null, mutate: arm => (arm.source.url = null) })
  assert.notEqual(run.status, 0)
  assert.match(output, /source\.url/)
  assert.doesNotMatch(output, /CHRONOMETER_TARGET_PROJECT_DIR/)
})

// --- the recipe ---------------------------------------------------------------------------------------------

test('the recipe is a valid arm and declares the design-3 keys', () => {
  const arm = readArm()
  assert.deepEqual(validateArm(arm, { name: 'spec-kit' }), [])
  assert.deepEqual(arm.steps.map(s => s.stage), ['specify', 'plan', 'tasks', 'implement', 'converge'])
  assert.equal(arm.commits, false)
  assert.deepEqual(arm.probes, ['project-skill', 'spec-kit-chain'])
  assert.equal(arm.bootstrapMarker, null)
  assert.deepEqual(arm.discover, { change: { glob: 'specs/*', lastSegment: true } })
  assert.ok(arm.steps.every(s => s.resume === 'none'))
})

test('the task list is the implement predicate and one evidence glob, and a checklist does not match it', () => {
  const arm = readArm()
  const implement = arm.steps.find(s => s.stage === 'implement')
  assert.equal(arm.taskList, 'specs/*/tasks.md')
  assert.equal(implement.repeatUntil.tasksChecked, arm.taskList)
  assert.equal(implement.repeatUntil.max, 3)
  assert.equal(
    implement.repeatUntil.continuePrompt,
    'No human is available. Take your own recommended answer, record it, and continue until every task is checked.'
  )
  assert.ok(arm.evidence.includes(arm.taskList))
  assert.equal(matchGlob(arm.taskList, 'specs/001-menu-notes/tasks.md'), true)
  assert.equal(matchGlob(arm.taskList, 'specs/001-menu-notes/checklists/requirements.md'), false)
})

test('the implement step repeats until the tasks are checked', () => {
  const step = readArm().steps.find(s => s.stage === 'implement')
  const open = decideContinuation({ stepIndex: 3, step, resultText: 'done', treeChanged: true, predicateMet: false, repeatsDone: 0, gatesDone: 0 })
  assert.equal(open.action, 'resume')
  assert.equal(open.prompt, step.repeatUntil.continuePrompt)
  const met = decideContinuation({ stepIndex: 3, step, resultText: 'done', treeChanged: true, predicateMet: true, repeatsDone: 0, gatesDone: 0 })
  assert.equal(met.action, 'next')
})

test("the converge pattern matches the pinned template's closing sentence", () => {
  const converge = readArm().steps.find(s => s.stage === 'converge')
  const pattern = new RegExp(converge.repeatUntil.resultPattern)
  assert.match('✅ Converged — the implementation satisfies the spec, plan, and tasks.', pattern)
  assert.doesNotMatch('Not converged: two findings remain.', pattern)
})

// --- workflowComplete with the shipped evidence and task list ---------------------------------------------------

function finishedRun({ tasks, checklist }) {
  const work = tmp('run')
  const cfg = tmp('cfg')
  const dir = join(work, 'specs', '001-menu-notes')
  mkdirSync(join(dir, 'checklists'), { recursive: true })
  writeFileSync(join(dir, 'plan.md'), '# Plan\n')
  writeFileSync(join(dir, 'tasks.md'), tasks)
  if (checklist !== undefined) writeFileSync(join(dir, 'checklists', 'requirements.md'), checklist)
  const { evidence, taskList } = readArm()
  return workflowComplete({ evidence, taskList, workDir: work, cfgDir: cfg })
}

test('every task [X] completes the workflow', () => {
  const result = finishedRun({ tasks: '- [X] T001 one\n- [X] T002 two\n' })
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.tasks, { checked: 2, total: 2 })
})

test('two appended unchecked tasks fail and name tasks.md and the counts', () => {
  const result = finishedRun({ tasks: '- [X] T001 one\n- [X] T002 two\n- [ ] T003 appended\n- [ ] T004 appended\n' })
  assert.equal(result.status, 'fail')
  assert.match(result.detail, /specs\/001-menu-notes\/tasks\.md: 2\/4 tasks checked/)
})

test('an unchecked checklist beside a checked tasks.md passes', () => {
  const result = finishedRun({ tasks: '- [X] T001 one\n', checklist: '- [ ] CHK001 Requirements are testable\n' })
  assert.equal(result.status, 'pass')
})
