// The three pack chain probes on the shipped recipes (change add-pack-arms, task 3.1; phase-zero-probes
// "Pack chain probes", "A chain checks that its arm fired after the first call", "A chain without a task
// list needs changed source", "A chain runs on the arm's work branch", "Pack chains are capped and
// recorded like a run"; design 6). Each case runs runProbe with a stub `claude` on a fixture root that
// holds the arm's shipped arm.json and CLAUDE.append.md, a stub setup.sh, and a packs-smoke phase the
// fixture writes itself (the caps of the delta), so the test does not read phases/packs-smoke.json.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const load = rel => import(new URL(`../${rel}`, import.meta.url))

const tmpDirs = []
function tmp(prefix = 'chrono-packs-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  tmpDirs.push(dir)
  return dir
}
after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

// The stub `claude`: one scenario entry per call (the last serving every later call); `writes` maps a
// path in the work tree to the text the call leaves there.
const STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.337 (Claude Code)');
  process.exit(0);
}
const scenario = JSON.parse(fs.readFileSync(path.join(__dirname, 'scenario.json'), 'utf8'));
const logFile = path.join(__dirname, 'calls.log');
const index = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\\n').filter(Boolean).length : 0;
fs.appendFileSync(logFile, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
const entry = scenario.calls[Math.min(index, scenario.calls.length - 1)];
for (const [file, text] of Object.entries(entry.writes || {})) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
for (const event of entry.events) console.log(JSON.stringify(event));
`

const PHASE_ID = 'packs-smoke'
const SMOKE_LIMITS = { stepBudgetUsd: 30, stepMaxTurns: 400, stepWallClockMinutes: 90, gateRepeatLimit: 3 }
const FLAG_LIMITS = { stepBudgetUsd: 10, stepMaxTurns: 200, stepWallClockMinutes: 45, gateRepeatLimit: 3 }
const FLAGS = { maxBudgetUsd: 10, maxTurns: 200, timeoutMinutes: 45 }

const tasksMd = (checked, total) =>
  Array.from({ length: total }, (_, i) => `- [${i < checked ? 'x' : ' '}] T00${i + 1} Task ${i + 1}`).join('\n') + '\n'

// What each shipped arm needs for a whole chain: how its init looks, and what each call leaves behind.
const SPEC = 'specs/001-thing'
const PLAN = 'docs/superpowers/plans/p.md'
const ISSUES = '.scratch/thing/issues'
const ARMS = {
  'spec-kit': {
    probe: 'spec-kit-chain',
    stages: ['specify', 'plan', 'tasks', 'implement', 'converge'],
    plugins: [],
    skills: ['speckit-specify', 'speckit-plan'],
    whole: () => [
      { writes: { [`${SPEC}/spec.md`]: '# spec\n' }, text: 'Specified.' },
      { writes: { [`${SPEC}/plan.md`]: '# plan\n' }, text: 'Planned.' },
      { writes: { [`${SPEC}/tasks.md`]: tasksMd(0, 2) }, text: 'Tasks written.' },
      { writes: { [`${SPEC}/tasks.md`]: tasksMd(2, 2) }, text: 'Implemented.' },
      { writes: {}, text: 'Converged ✓ the implementation satisfies the spec.' },
    ],
  },
  superpowers: {
    probe: 'superpowers-chain',
    stages: ['plan', 'implement'],
    plugins: [{ name: 'superpowers' }],
    skills: ['superpowers:brainstorming', 'superpowers:writing-plans'],
    whole: () => [
      { writes: { [PLAN]: '# plan\n' }, text: 'Plan written.' },
      { writes: { 'src/new.mjs': 'export const n = 1;\n', 'src/other.mjs': 'export const o = 2;\n' }, text: 'Keeping branch eval/T1' },
    ],
  },
  mattpocock: {
    probe: 'mattpocock-chain',
    stages: ['grill', 'spec', 'tickets', 'implement'],
    plugins: [{ name: 'mattpocock-skills' }],
    skills: ['mattpocock-skills:grill-with-docs', 'mattpocock-skills:to-spec'],
    whole: () => [
      { writes: {}, text: 'Shared understanding reached' },
      { writes: { '.scratch/thing/spec.md': '# spec\n' }, text: 'Spec published.' },
      { writes: { [`${ISSUES}/01-a.md`]: tasksMd(0, 2) }, text: 'Tickets published.' },
      { writes: { [`${ISSUES}/01-a.md`]: tasksMd(2, 2) }, text: 'All tickets resolved.' },
    ],
  },
}
const NAMES = Object.keys(ARMS)

const INIT = (arm, { session = 'sess-p', plugins = ARMS[arm].plugins, skills = ['update-config', ...ARMS[arm].skills] } = {}) => ({
  type: 'system',
  subtype: 'init',
  session_id: session,
  model: 'claude-opus-5-5',
  plugins,
  skills,
})
const RESULT = (text, session = 'sess-p') => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: text,
  total_cost_usd: 0.01,
  permission_denials: [],
  session_id: session,
})
const toCalls = (arm, list, init = {}) => list.map(({ writes, text }) => ({ writes, events: [INIT(arm, init), RESULT(text)] }))

describe('the pack chain probes on the shipped recipes', () => {
  let probe
  let catalog
  let stubDir
  let snapshotDir
  let home
  before(async () => {
    probe = await load('bin/probe.mjs')
    catalog = await load('lib/catalog.mjs')
    stubDir = tmp('chrono-stub-')
    fs.writeFileSync(path.join(stubDir, 'claude'), STUB, { mode: 0o755 })
    snapshotDir = tmp('chrono-snapshot-')
    fs.writeFileSync(path.join(snapshotDir, 'package.json'), '{"name":"fixture","type":"module"}\n')
    fs.mkdirSync(path.join(snapshotDir, 'src'))
    fs.writeFileSync(path.join(snapshotDir, 'src', 'a.mjs'), 'export const a = 1;\n')
    home = tmp('chrono-home-')
    for (const name of ['.zprofile', '.profile']) {
      fs.writeFileSync(path.join(home, name), `export PATH="${path.dirname(process.execPath)}:$PATH"\n`)
    }
  })

  const scenario = value => {
    fs.rmSync(path.join(stubDir, 'calls.log'), { force: true })
    fs.writeFileSync(path.join(stubDir, 'scenario.json'), JSON.stringify(value))
  }
  const calls = () => {
    const file = path.join(stubDir, 'calls.log')
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  }
  const options = extra => ({
    env: {
      KETTLE_REPO: path.join(tmp('chrono-kettle-'), 'kettle'),
      HOME: home,
      USER: 'tester',
      PATH: `${stubDir}${path.delimiter}${process.env.PATH}`,
      TERM: 'dumb',
      CLAUDE_CODE_OAUTH_TOKEN: 'test-token',
      CHRONOMETER_DISPOSABLE_RUNNER: '1',
    },
    probesDir: tmp('chrono-probes-'),
    scratchRoot: tmp('chrono-scratch-'),
    snapshotDir,
    stamp: '20261022T120000Z',
    ...extra,
  })

  /**
   * A harness root holding the arm's shipped arm.json and CLAUDE.append.md, a stub setup.sh that records
   * the branch it ran on, tasks/T1/, and a packs-smoke phase with the delta's caps.
   */
  function fixture(name, { setup, phase = {} } = {}) {
    const root = tmp('chrono-root-')
    const armDir = path.join(root, 'arms', name)
    fs.mkdirSync(armDir, { recursive: true })
    for (const file of ['arm.json', 'CLAUDE.append.md']) fs.copyFileSync(path.join(ROOT, 'arms', name, file), path.join(armDir, file))
    const branchFile = path.join(root, 'setup-branch.txt')
    fs.writeFileSync(path.join(armDir, 'setup.sh'), setup ?? `#!/bin/sh\nset -eu\ngit rev-parse --abbrev-ref HEAD > '${branchFile}'\n`, { mode: 0o755 })
    fs.mkdirSync(path.join(root, 'tasks', 'T1'), { recursive: true })
    fs.writeFileSync(path.join(root, 'tasks', 'T1', 'brief.md'), 'Build the thing.\n')
    fs.writeFileSync(path.join(root, 'tasks', 'T1', 'contract.md'), 'Export it as thing.\n')
    const config = {
      id: PHASE_ID,
      arms: [name],
      tasks: ['T1', 'griddle-1'],
      repetitions: 1,
      model: 'claude-opus-5-5',
      effort: 'high',
      cli: '2.1.337',
      permissionMode: 'bypassPermissions',
      authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
      workRoot: '/tmp/chronometer-work',
      ceilingUsd: 240,
      ...SMOKE_LIMITS,
      smoke: true,
      ...phase,
    }
    fs.mkdirSync(path.join(root, 'phases'), { recursive: true })
    fs.writeFileSync(path.join(root, 'phases', `${PHASE_ID}.json`), JSON.stringify(config))
    return { root, config, branchFile, armDir }
  }

  const baseOptions = fx => {
    const opts = options({ repoRoot: fx.root, phaseFile: path.join(fx.root, 'phases', `${PHASE_ID}.json`) })
    fs.writeFileSync(path.join(opts.probesDir, 'builtin-skills.json'), JSON.stringify({ cli: '2.1.337', skills: ['update-config'] }))
    return opts
  }

  /** Run `name`'s chain probe against the stub; `entries` default to the arm's whole chain. */
  async function chain(name, { fx = fixture(name), entries, extra = {} } = {}) {
    scenario({ calls: entries ?? toCalls(name, ARMS[name].whole()) })
    const opts = { ...baseOptions(fx), ...extra }
    const outcome = await probe.runProbe(ARMS[name].probe, opts)
    return { outcome, opts, fx, verdict: JSON.parse(fs.readFileSync(outcome.verdictPath, 'utf8')) }
  }

  describe('a whole chain', () => {
    for (const name of NAMES) {
      it(`${name}: answers yes, with its stage names, the work, its counts or changed source, the recipe, the phase and the limits`, async () => {
        const { outcome, verdict, fx } = await chain(name)
        assert.equal(outcome.exitCode, 0)
        assert.match(verdict.answer, /^yes\b/)
        assert.equal(verdict.pass, true)
        assert.deepEqual(verdict.stages.map(stage => stage.name), ARMS[name].stages)
        assert.ok(verdict.stages.every(stage => stage.outcome === 'done'))
        assert.equal(verdict.phase, PHASE_ID)
        assert.equal(verdict.model, 'claude-opus-5-5')
        assert.deepEqual(verdict.limits, SMOKE_LIMITS)
        assert.equal(verdict.recipe, await catalog.recipeHash(fx.armDir))
        assert.equal(calls().length, ARMS[name].stages.length)
        if (name === 'spec-kit') {
          assert.equal(verdict.change, '001-thing')
          assert.equal(verdict.tasksChecked, 2)
          assert.equal(verdict.tasksTotal, 2)
          assert.equal(Object.hasOwn(verdict, 'sourceChanged'), false)
        } else if (name === 'mattpocock') {
          assert.equal(verdict.change, '.scratch/thing/spec.md')
          assert.equal(verdict.tasksChecked, 2)
          assert.equal(verdict.tasksTotal, 2)
          assert.equal(Object.hasOwn(verdict, 'sourceChanged'), false)
        } else {
          assert.equal(verdict.change, PLAN)
          assert.equal(verdict.sourceChanged, 2)
          assert.equal(verdict.tasksChecked, 'unobserved', 'no task list: never zero')
          assert.equal(verdict.tasksTotal, 'unobserved')
        }
      })
    }
  })

  describe('a chain that does not finish', () => {
    it('mattpocock: an open ticket ends the chain as no at implement, with a repeat: reason', async () => {
      const entries = toCalls('mattpocock', ARMS.mattpocock.whole())
      entries[3] = { writes: { [`${ISSUES}/01-a.md`]: tasksMd(1, 2) }, events: [INIT('mattpocock'), RESULT('One ticket left.')] }
      const { outcome, verdict } = await chain('mattpocock', { entries })
      assert.equal(outcome.exitCode, 0)
      assert.match(verdict.answer, /^no\b/)
      assert.match(verdict.answer, /implement/)
      assert.match(verdict.answer, /repeat:/)
      assert.equal(verdict.pass, false)
      assert.equal(verdict.stoppedAt, 'implement')
      assert.deepEqual(verdict.stages.map(stage => stage.outcome), ['done', 'done', 'done', 'stalled'])
    })

    it('superpowers: no plan file ends the chain at plan with a repeat: reason, and implement is not run', async () => {
      const entries = toCalls('superpowers', [{ writes: {}, text: 'I wrote nothing.' }])
      const { outcome, verdict } = await chain('superpowers', { entries })
      assert.equal(outcome.exitCode, 0)
      assert.match(verdict.answer, /^no\b/)
      assert.match(verdict.answer, /plan/)
      assert.match(verdict.answer, /repeat:/)
      assert.equal(verdict.pass, false)
      assert.equal(verdict.stoppedAt, 'plan')
      assert.deepEqual(verdict.stages.map(stage => stage.outcome), ['stalled', 'not run'])
    })

    it('superpowers: a plan with no changed source is no, and says that no source file changed', async () => {
      const entries = toCalls('superpowers', [
        { writes: { [PLAN]: '# plan\n' }, text: 'Plan written.' },
        { writes: {}, text: 'Keeping branch eval/T1' },
      ])
      const { outcome, verdict } = await chain('superpowers', { entries })
      assert.equal(outcome.exitCode, 0)
      assert.match(verdict.answer, /^no\b[\s\S]*no source file changed/)
      assert.equal(verdict.pass, false)
      assert.equal(verdict.sourceChanged, 0)
    })
  })

  describe('an arm that did not fire', () => {
    for (const [name, stage, plugin] of [['superpowers', 'plan', 'superpowers'], ['mattpocock', 'grill', 'mattpocock-skills']]) {
      it(`${name}: an init without the plugin ends ${stage} as not fired after one spawn, and the answer names ${plugin}`, async () => {
        const entries = toCalls(name, [{ writes: {}, text: 'I wrote nothing.' }], { plugins: [], skills: ['update-config'] })
        const { verdict } = await chain(name, { entries })
        assert.equal(calls().length, 1, 'no continue prompt after a failed load')
        assert.match(verdict.answer, /^no\b/)
        assert.ok(verdict.answer.includes(`${stage} not fired`), verdict.answer)
        assert.ok(verdict.answer.includes(plugin), verdict.answer)
        assert.equal(verdict.pass, false)
        assert.equal(verdict.stages[0].outcome, 'not fired')
        assert.ok(verdict.stages.slice(1).every(entry => entry.outcome === 'not run'))
      })
    }
  })

  describe('a failing setup', () => {
    for (const name of NAMES) {
      it(`${name}: is unobserved, quotes the setup's message, holds no pass and spawns no claude`, async () => {
        const fx = fixture(name, { setup: `#!/bin/sh\necho "arm ${name} setup: uv is not at the pin" >&2\nexit 1\n` })
        const { outcome, verdict } = await chain(name, { fx })
        assert.equal(outcome.exitCode, 2)
        assert.match(verdict.answer, /^unobserved\b/)
        assert.match(verdict.answer, /uv is not at the pin/)
        assert.equal(Object.hasOwn(verdict, 'pass'), false)
        assert.deepEqual(calls(), [])
      })
    }
  })

  describe('the work branch', () => {
    it('superpowers is set up on eval/T1', async () => {
      const { fx } = await chain('superpowers')
      assert.equal(fs.readFileSync(fx.branchFile, 'utf8').trim(), 'eval/T1')
    })

    it('spec-kit is set up where the work tree started, with no branch created', async () => {
      const { fx } = await chain('spec-kit')
      assert.equal(fs.readFileSync(fx.branchFile, 'utf8').trim(), 'main')
    })
  })

  describe('the caps', () => {
    for (const name of NAMES) {
      it(`${name}: a run with --max-budget-usd 10 --max-turns 200 --timeout-minutes 45 under packs-smoke records those limits, and neither phase refuses it for them`, async () => {
        const { verdict, opts, fx } = await chain(name, { extra: FLAGS })
        assert.match(verdict.answer, /^yes\b/)
        assert.deepEqual(verdict.limits, FLAG_LIMITS)
        for (const c of calls()) {
          assert.equal(c.args[c.args.indexOf('--max-budget-usd') + 1], '10')
          assert.equal(c.args[c.args.indexOf('--max-turns') + 1], '200')
        }
        const arms = [{ name, probes: [ARMS[name].probe], recipe: verdict.recipe }]
        const full = { ...fx.config, id: 'packs', stepBudgetUsd: 100, stepMaxTurns: 2000, stepWallClockMinutes: 120, ceilingUsd: 600 }
        for (const config of [fx.config, full]) {
          assert.doesNotThrow(() => probe.probeGate({ probesDir: opts.probesDir, phase: config.id, config, arms }))
        }
      })
    }
  })
})
