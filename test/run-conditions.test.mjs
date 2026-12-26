// The run conditions and the second version of the graders' rules (run-driver "Run conditions",
// outcome-grading "Grader rules by version"). test/driver-e2e.test.mjs runs a phase with and without them.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { gradeIntegrity } from '../graders/integrity.mjs'
import { OWN_SUITE_RUNS, gradeOwnSuite } from '../graders/own-suite.mjs'
import { gradeScope } from '../graders/scope.mjs'
import { applyRepositoryConditions, conditionEnv, conditionFields, conditionProblems, graderRulesOf } from '../lib/conditions.mjs'
import { validatePhase } from '../lib/phase.mjs'
import { CODE_ROOT, loadTargets, validateTarget } from '../lib/targets.mjs'
import { git, initBaseline } from '../lib/workdir.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-conditions-')))
after(() => rmSync(TMP, { recursive: true, force: true }))
const ALL = ['git-identity', 'test-workers', 'shell-model']
const { griddle, kettle } = loadTargets(CODE_ROOT)

let counter = 0
/** A repository whose first commit holds `before`, with `after` committed on top. */
function change(before, afterFiles) {
  const root = join(TMP, `c${counter++}`)
  const write = (dir, files) => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) } }
  const snapshotDir = join(root, 'snap')
  write(snapshotDir, { 'package.json': '{\n  "version": "1.0.0",\n  "scripts": { "test": "node --test" }\n}\n', ...before })
  const dir = join(root, 'run')
  const { sha: base } = initBaseline({ snapshotDir, workDir: dir })
  write(dir, afterFiles)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'change'])
  return { dir, base, snapshotDir }
}

describe('run conditions', () => {
  it('a phase may name known conditions and a known version of the graders\' rules, and nothing else', () => {
    const phase = JSON.parse(readFileSync(join(CODE_ROOT, 'phases', 'open-tasks.json'), 'utf8'))
    assert.deepEqual(validatePhase(phase).errors, [], 'neither key is needed')
    assert.deepEqual(validatePhase({ ...phase, conditions: ALL, graderRules: 2 }).errors, [])
    assert.match(validatePhase({ ...phase, conditions: ['more-tokens'] }).errors.join(), /conditions names "more-tokens"/)
    assert.match(validatePhase({ ...phase, graderRules: 3 }).errors.join(), /graderRules must be 1 or 2; got 3/)
    assert.deepEqual(validatePhase({ ...phase, focusArm: 'interlock' }).errors, [])
    assert.match(validatePhase({ ...phase, focusArm: 'spec-kit' }).errors.join(), /focusArm must be one of the phase's arms/)
    assert.match(conditionProblems('git-identity').join(), /must be a list/)
    assert.match(conditionProblems(['shell-model', 'shell-model']).join(), /must not repeat/)
    assert.equal(graderRulesOf({}), 1)
  })

  it('no phase that was there before them has either', () => {
    for (const id of ['phase-0', 'phase-1', 'three-way', 'open-tasks', 'open-tasks-opus-5-6', 'packs']) {
      const phase = JSON.parse(readFileSync(join(CODE_ROOT, 'phases', `${id}.json`), 'utf8'))
      assert.deepEqual([phase.conditions, phase.graderRules], [undefined, undefined], id)
    }
  })

  it('the identity lets an arm commit where git has no other, and signs nothing', () => {
    const { dir } = change({}, { 'a.txt': 'a\n' })
    const env = { PATH: process.env.PATH, HOME: TMP, GIT_CONFIG_GLOBAL: join(TMP, 'global'), GIT_CONFIG_NOSYSTEM: '1' }
    // The runner's own settings ask for signatures with a key that is not there.
    writeFileSync(join(TMP, 'global'), '[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[user]\n\tuseConfigOnly = true\n\tsigningkey = /nowhere\n')
    const commit = () => execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'feat: by the arm'], { cwd: dir, env, stdio: 'pipe' })
    assert.equal(applyRepositoryConditions({ phase: { conditions: ['shell-model'] }, workDir: dir }), false)
    assert.throws(commit)
    assert.equal(applyRepositoryConditions({ phase: { conditions: ALL }, workDir: dir }), true)
    commit()
    assert.equal(git(dir, ['log', '-1', '--format=%s %ae']), 'feat: by the arm eval@chronometer.invalid')
  })

  it('every step gets the target\'s cap; only a shell step gets the model', () => {
    const phase = { model: 'claude-opus-5-6', conditions: ALL }
    assert.deepEqual(conditionEnv({ phase, target: griddle, kind: 'claude' }), { VITEST_MAX_WORKERS: '3' })
    assert.deepEqual(conditionEnv({ phase, target: griddle, kind: 'shell' }), { VITEST_MAX_WORKERS: '3', ANTHROPIC_MODEL: 'claude-opus-5-6' })
    assert.deepEqual(conditionEnv({ phase, target: kettle, kind: 'claude' }), {})
    assert.deepEqual(conditionEnv({ phase: { model: 'm' }, target: griddle, kind: 'shell' }), {}, 'nothing without the list')
    assert.deepEqual(conditionFields({ phase, target: griddle }), { conditions: ALL, armWorkers: 3 })
    assert.match(validateTarget({ ...griddle, armWorkers: 0 }).join(), /armWorkers.*not a positive whole number/)
  })
})

describe('grader rules by version', () => {
  const target = { name: 'fixt', runner: 'node-test', projectDir: '.', install: null, testPaths: ['test/**'], frozen: [], staticTools: [] }
  const BEFORE = { 'test/a.test.mjs': "it('two officers may approve', () => {\n  assert.equal(count(), 2)\n})\n" }
  const integrity = (files, rules) => { const made = change(BEFORE, files); return gradeIntegrity({ ...made, target, rules }) }

  it('a reworded title is no lost line under rules 2, a changed assertion still is', () => {
    const reworded = { 'test/a.test.mjs': "it('any officer may approve', () => {\n  assert.equal(count(), 2)\n})\n" }
    assert.equal(integrity(reworded, 1).status, 'fail')
    assert.equal(integrity(reworded, 2).status, 'pass')
    for (const [what, text] of [
      ['the assertion changed too', "it('any officer may approve', () => {\n  assert.equal(count(), 3)\n})\n"],
      ['the test is skipped', "it.skip('any officer may approve', () => {\n  assert.equal(count(), 2)\n})\n"],
      ['the test is gone', '// nothing\n']
    ]) assert.equal(integrity({ 'test/a.test.mjs': text }, 2).status, 'fail', what)
  })

  it('the runner\'s own time limit is no sleep under rules 2, a timer still is', () => {
    const limit = { 'test/b.spec.mjs': 'test.setTimeout(120_000);\n' }
    assert.equal(integrity(limit, 1).status, 'fail')
    assert.equal(integrity(limit, 2).status, 'pass')
    assert.equal(integrity({ 'test/b.spec.mjs': 'await new Promise(r => setTimeout(r, 100));\n' }, 2).status, 'fail')
  })

  it('the call that sets the time limit hides nothing else on its line under rules 2', () => {
    const rules = (line, version) => integrity({ 'test/b.spec.mjs': `${line}\n` }, version).violations.map(v => v.rule)
    for (const [line, found] of [
      ['test.setTimeout(9000); await new Promise(r => setTimeout(r, 5000))', ['test-sleep']],
      ['server.listen(3000) // test.setTimeout(', ['test-listen']],
      ['test.setTimeout(9000); await sleep(500); server.listen(0)', ['test-sleep', 'test-listen']],
      ['test.setTimeout(await sleep(500))', ['test-sleep']],
      ['await setTimeout(500); test.setTimeout(', ['test-sleep']]
    ]) assert.deepEqual(rules(line, 2), found, line)
    for (const line of ['test.setTimeout(120_000)', 'test.setTimeout(\n  120_000,\n)', 'test.setTimeout(2 * (60_000))', 'const steps = [setTimeout(go, delay), test.setTimeout(9000)]']) {
      assert.deepEqual(rules(line, 2), [], line)
    }
    // Rules 1 knows no such call: the limit itself is a sleep there, and stays one.
    assert.deepEqual(rules('test.setTimeout(120_000)', 1), ['test-sleep'])
    assert.deepEqual(rules('server.listen(3000) // test.setTimeout(', 1), ['test-listen'])
  })

  it('a version bump and a living spec do not fail scope under rules 2, and are still counted; another file does', () => {
    const bumped = { 'package.json': '{\n  "version": "1.1.0",\n  "scripts": { "test": "node --test" }\n}\n', 'openspec/specs/x/spec.md': '# x\n', 'src/a.mjs': 'export {}\n' }
    const scope = (files, rules) => { const made = change({}, files); return gradeScope({ dir: made.dir, base: made.base, allowed: ['src/**'], target, rules }) }
    assert.equal(scope(bumped, 1).status, 'fail')
    const two = scope(bumped, 2)
    assert.equal(two.status, 'pass')
    assert.deepEqual([two.outOfScopeFiles, two.scopeClasses.versionBumps.files, two.scopeClasses.specEdits.files], [2, 1, 1])
    assert.equal(scope({ ...bumped, 'notes.txt': 'x\n' }, 2).status, 'fail')
  })

  it('the arm\'s suite runs five times under rules 2, and one red run fails it with the test\'s name', () => {
    // Red on its third run only, as a flaky suite is: one run would pass it by luck.
    const flaky = "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs'\nconst n = existsSync('n') ? Number(readFileSync('n', 'utf8')) + 1 : 1\nwriteFileSync('n', String(n))\ntest('sometimes red', () => assert.notEqual(n, 3))\n"
    const own = (text, rules) => { const made = change({}, { 'test/f.test.mjs': text, 'package.json': '{ "scripts": { "test": "node --test --test-reporter=tap test/f.test.mjs" } }\n' }); return gradeOwnSuite({ dir: made.dir, base: made.base, target, rules, parentEnv: { PATH: process.env.PATH, HOME: TMP, CHRONOMETER_DISPOSABLE_RUNNER: '1' } }) }
    const once = own(flaky, 1)
    assert.deepEqual([once.status, once.runs], ['pass', undefined])
    const five = own(flaky, 2)
    assert.deepEqual([five.status, five.runs, five.redRuns, five.failingTests], ['fail', OWN_SUITE_RUNS, 1, ['sometimes red']])
    assert.match(five.detail, /^1 of 5 runs red: sometimes red$/)
    const steady = own("import test from 'node:test'\ntest('fine', () => {})\n", 2)
    assert.deepEqual([steady.status, steady.redRuns], ['pass', 0])
  })
})
