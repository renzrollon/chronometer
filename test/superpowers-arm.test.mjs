// The superpowers recipe (change add-pack-arms, task 2.2; specs arm-recipes: Arm-specific recipe facts,
// Superpowers workflow completeness covers the plan only; process-capture: Proof the arm fired).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { splitAutonomy, validateArm } from '../lib/catalog.mjs'
import { checkFired, workflowComplete } from '../lib/fired.mjs'
import { decideContinuation } from '../lib/gate.mjs'
import { git } from '../lib/workdir.mjs'

const ARM_DIR = resolve(import.meta.dirname, '..', 'arms', 'superpowers')
const readArm = () => JSON.parse(readFileSync(join(ARM_DIR, 'arm.json'), 'utf8'))

const scratch = []
const tmp = label => {
  const dir = mkdtempSync(join(tmpdir(), `chrono-superpowers-${label}-`))
  scratch.push(dir)
  return dir
}
test.after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

test('the recipe is a valid arm and names its stages, commit and probes', () => {
  const arm = readArm()
  assert.deepEqual(validateArm(arm, { name: 'superpowers' }), [])
  assert.deepEqual(arm.steps.map(s => s.stage), ['plan', 'implement'])
  assert.equal(arm.commits, true)
  assert.deepEqual(arm.probes, ['plugin-slash', 'superpowers-chain'])
  assert.equal(arm.taskList, undefined, 'the executors never tick the plan')
  assert.equal(arm.branch, 'eval/{task}')
})

// arm-recipes: The packs that commit have a git identity. setup.sh runs for real against a throwaway source.
test('after setup a plain git commit works on a machine with no git identity', () => {
  const source = tmp('source')
  git(source, ['init', '--quiet', '--initial-branch=main'])
  git(source, ['commit', '--quiet', '--allow-empty', '-m', 'seed'])
  const holder = tmp('arm')
  const copy = join(holder, 'superpowers')
  cpSync(ARM_DIR, copy, { recursive: true })
  writeFileSync(join(copy, 'arm.json'), JSON.stringify({ ...readArm(), source: { url: source, sha: git(source, ['rev-parse', 'HEAD']) } }))
  const work = tmp('work')
  git(work, ['init', '--quiet', '--initial-branch=eval/T1'])
  git(work, ['commit', '--quiet', '--allow-empty', '-m', 'baseline'])
  const env = { PATH: process.env.PATH, HOME: tmp('home'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const run = spawnSync('sh', [join(copy, 'setup.sh')], { cwd: work, encoding: 'utf8', env: { ...env, CHRONOMETER_TASK: 'T1', CHRONOMETER_ARM_DIR: join(holder, 'clone') } })
  assert.equal(run.status, 0, run.stderr)
  const commit = spawnSync('git', ['-c', 'user.useConfigOnly=true', 'commit', '--allow-empty', '-m', 'feat: a task'], { cwd: work, encoding: 'utf8', env })
  assert.equal(commit.status, 0, commit.stderr)
  assert.equal(git(work, ['log', '-1', '--format=%an <%ae>']), 'chronometer <eval@chronometer.invalid>')
  assert.equal(git(work, ['status', '--porcelain']), '')
})

test('the marker is null and checkFired passes on an init with the plugin, its skills and the built-ins, with no Skill call', () => {
  const arm = readArm()
  assert.equal(arm.bootstrapMarker, null)
  const builtinSkills = ['update-config', 'simplify']
  const events = [
    {
      type: 'system',
      subtype: 'init',
      plugins: [{ name: 'superpowers' }],
      skills: [...builtinSkills, 'superpowers:brainstorming', 'superpowers:writing-plans', 'superpowers:using-superpowers'],
      session_id: 's'
    },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Starting the design.' }] } }
  ]
  const result = checkFired({ events, arm, builtinSkills })
  assert.equal(result.fired, true, result.reason ?? '')
})

test('the plan step calls brainstorming by name and repeats to the plan file, at most six times', () => {
  const [plan] = readArm().steps
  assert.equal(plan.prompt, '/superpowers:brainstorming {brief}')
  assert.equal(plan.resume, 'none')
  assert.equal(plan.repeatUntil.glob, 'docs/superpowers/plans/*.md')
  assert.equal(plan.repeatUntil.max, 6)
})

test('the implement step resumes the last session, names the plan and repeats until Keeping branch', () => {
  const implement = readArm().steps[1]
  assert.equal(implement.resume, 'last')
  assert.match(implement.prompt, /\{planFile\}/)
  assert.equal(implement.repeatUntil.max, 3)
  const pattern = new RegExp(implement.repeatUntil.resultPattern)
  assert.match('Keeping branch eval/T5. Worktree preserved at /w.', pattern)
  const menu = ['1. Merge back to main locally', '2. Push and create a Pull Request', '3. Keep the branch as-is (I\'ll handle it later)']
  for (const line of menu) assert.doesNotMatch(line, pattern)
  assert.doesNotMatch(menu.join('\n'), pattern, 'the finish menu alone does not end the step')
})

test('the arm-specific section has one line for each gate and none on what to build', () => {
  const text = readFileSync(join(ARM_DIR, 'CLAUDE.append.md'), 'utf8')
  const { specific } = splitAutonomy(text)
  const lines = specific.split('\n').filter(line => line.trim() !== '')
  const labels = lines.map(line => line.split(':')[0])
  assert.deepEqual(labels, [
    'Design approval',
    'Visual companion',
    'Plan review',
    'Worktree preference',
    'Execution method',
    'Baseline tests',
    'Finish menu'
  ])
  assert.match(lines[1], /declined/)
  assert.match(lines[2], /End the turn once the plan is saved|end the turn once the plan is saved/)
  assert.match(lines[6], /option 3/)
  assert.match(lines[6], /Keeping branch <name>\./)
  assert.doesNotMatch(specific, /\b(implement the|build the|add a|write the code|feature|endpoint)\b/i)
})

test('workflowComplete with the shipped evidence passes on a plan whose boxes are unticked', () => {
  const work = tmp('work')
  const cfg = tmp('cfg')
  mkdirSync(join(work, 'docs', 'superpowers', 'plans'), { recursive: true })
  const steps = Array.from({ length: 30 }, (_, i) => `- [ ] **Step ${i + 1}:** do it`).join('\n')
  writeFileSync(join(work, 'docs', 'superpowers', 'plans', '2026-12-17-menu.md'), `# Plan\n\n${steps}\n`)
  const { evidence, taskList } = readArm()
  const result = workflowComplete({ evidence, taskList, workDir: work, cfgDir: cfg })
  assert.equal(result.status, 'pass')
  assert.equal(result.tasks, undefined, 'no task list is read')
})

test('decideContinuation on step 1 moves on at once when the plan exists, and resumes while it does not', () => {
  const [plan] = readArm().steps
  const base = { stepIndex: 0, step: plan, resultText: 'Plan written.', treeChanged: true, repeatsDone: 0, gatesDone: 0 }
  assert.equal(decideContinuation({ ...base, predicateMet: true }).action, 'next')
  const open = decideContinuation({ ...base, predicateMet: false })
  assert.equal(open.action, 'resume')
  assert.equal(open.prompt, plan.repeatUntil.continuePrompt)
  const spent = decideContinuation({ ...base, predicateMet: false, repeatsDone: 6 })
  assert.equal(spent.action, 'stalled')
})
