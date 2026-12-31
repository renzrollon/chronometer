// Withholding a target's living specs from some arms of a phase (change withhold-living-specs; specs:
// run-driver, run-isolation, eval-targets, arm-recipes). test/driver-e2e.test.mjs runs phases that do it.
//
// Written before the code (task 1.1). No module of this repository is imported at the top: each test
// loads what it needs, so a missing module or export fails its own tests only. Only the tests marked
// (guard) pass before the code. It fixes these surfaces:
//
//   lib/living-specs.mjs  livingSpecsOf({ phase, target, arm, snapshotDir }) -> { state, dirs } | null
//                         withheldDirs(livingSpecs) -> string[]
//   lib/targets.mjs       validateTarget checks livingSpecDirs; loadTargets sets target.withheldNote
//   lib/workdir.mjs       initBaseline({ snapshotDir, workDir, withhold })
//                         createWorkdir({ snapshotDir, dir, withhold }); rebuildRun reads meta.livingSpecs
//   lib/scaffold.mjs      writeScaffold({ workDir, armDir, armName, target, withheld })
//   lib/ledger.mjs        assertLivingSpecsFrozen({ rows, phase /* id */, arm, task, livingSpecs })
//   bin/run.mjs           checkLivingSpecs({ phase, tasks, rows }) -> { [arm]: { [task]: livingSpecs } }
//
// Every fixture is written by the test into a temporary directory. No target source is read.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const load = rel => import(new URL(rel, import.meta.url))
const REPO = fileURLToPath(new URL('..', import.meta.url))

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-living-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

/** A new empty directory. */
const tmp = () => mkdtempSync(join(TMP, 'd-'))

/** Write `files` (relative path -> text) under `dir`. */
function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

/** Every file under `dir`, `.git` aside, as { relative path: text }. */
function filesOf(dir, prefix = '') {
  const found = {}
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (path === '.git') continue
    if (entry.isDirectory()) Object.assign(found, filesOf(dir, path))
    else found[path] = readFileSync(join(dir, path), 'utf8')
  }
  return found
}

/** A function export, checked before use: a missing one must not satisfy an expected throw. */
function exported(module, name) {
  assert.equal(typeof module[name], 'function', `${name} is exported`)
  return module[name]
}

/** assert.rejects that also accepts a function that throws synchronously. */
const rejects = (fn, expected) => assert.rejects(async () => fn(), expected)

/** A matcher for an error whose message holds every one of `parts`. */
const saying = (...parts) => error => {
  for (const part of parts) {
    if (part instanceof RegExp) assert.match(error.message, part)
    else assert.ok(error.message.includes(part), `the message holds ${JSON.stringify(part)}: ${error.message}`)
  }
  return true
}

const SNAPSHOT = {
  'CLAUDE.md': 'project rules\n',
  'src/a.mjs': 'export const a = 1\n',
  'openspec/specs/x/spec.md': '# x\n',
  'openspec/changes/archive/old/proposal.md': '# old\n'
}
const snapshot = (files = SNAPSHOT) => put(tmp(), files)

const kept = (...dirs) => ({ state: 'kept', dirs })
const withheld = (...dirs) => ({ state: 'withheld', dirs })

describe('The state', () => {
  const ARMS = ['vibe', 'openspec', 'interlock']
  const phase = livingSpecsFor => ({ id: 'p', arms: ARMS, graderRules: 2, ...(livingSpecsFor ? { livingSpecsFor } : {}) })
  const TARGET = { name: 'alpha', livingSpecDirs: ['openspec'] }
  const stateOf = async o => exported(await load('../lib/living-specs.mjs'), 'livingSpecsOf')(o)

  it('an arm on the list keeps the specs and another arm has them withheld', async () => {
    const snapshotDir = snapshot()
    const of = arm => stateOf({ phase: phase(['openspec']), target: TARGET, arm, snapshotDir })
    assert.deepEqual(await of('openspec'), kept('openspec'))
    assert.deepEqual(await of('vibe'), withheld('openspec'))
  })

  it('there is no state without the phase key, without declared directories, or without them in the snapshot', async () => {
    const snapshotDir = snapshot()
    assert.equal(await stateOf({ phase: phase(), target: TARGET, arm: 'vibe', snapshotDir }), null)
    assert.equal(await stateOf({ phase: phase(['openspec']), target: { name: 'beta' }, arm: 'vibe', snapshotDir }), null)
    const bare = snapshot({ 'src/a.mjs': 'export {}\n' })
    assert.equal(await stateOf({ phase: phase(['openspec']), target: TARGET, arm: 'vibe', snapshotDir: bare }), null)
  })

  it('only the directories the snapshot holds are listed, in the order the target declares them', async () => {
    const snapshotDir = snapshot({ 'a-specs/x.md': 'x\n', 'b-specs/y.md': 'y\n' })
    const target = { name: 'alpha', livingSpecDirs: ['b-specs', 'missing', 'a-specs'] }
    assert.deepEqual(await stateOf({ phase: phase([]), target, arm: 'vibe', snapshotDir }), withheld('b-specs', 'a-specs'))
  })

  it('an empty list withholds from every arm and a list of every arm from none', async () => {
    const snapshotDir = snapshot()
    for (const arm of ARMS) {
      assert.deepEqual(await stateOf({ phase: phase([]), target: TARGET, arm, snapshotDir }), withheld('openspec'), arm)
      assert.deepEqual(await stateOf({ phase: phase(ARMS), target: TARGET, arm, snapshotDir }), kept('openspec'), arm)
    }
  })

  it('a declared path that is a file or a symbolic link is refused, naming the path', async () => {
    const livingSpecsOf = exported(await load('../lib/living-specs.mjs'), 'livingSpecsOf')
    const target = { name: 'alpha', livingSpecDirs: ['living-docs'] }
    const file = snapshot({ 'living-docs': 'not a directory\n' })
    const link = snapshot({ 'elsewhere/x.md': 'x\n' })
    symlinkSync('elsewhere', join(link, 'living-docs'))
    for (const snapshotDir of [file, link]) {
      assert.throws(() => livingSpecsOf({ phase: phase(['openspec']), target, arm: 'vibe', snapshotDir }), saying('living-docs'))
    }
  })

  it('the directories to remove are those of a withheld record, and none for a kept or a null one', async () => {
    const withheldDirs = exported(await load('../lib/living-specs.mjs'), 'withheldDirs')
    assert.deepEqual(withheldDirs(withheld('openspec', 'docs/specs')), ['openspec', 'docs/specs'])
    assert.deepEqual(withheldDirs(kept('openspec')), [])
    assert.deepEqual(withheldDirs(null), [])
  })

  it('a malformed record is refused, naming livingSpecs', async () => {
    const withheldDirs = exported(await load('../lib/living-specs.mjs'), 'withheldDirs')
    for (const record of [
      { state: 'gone', dirs: ['openspec'] },
      { state: 'withheld', dirs: 'openspec' },
      { state: 'withheld', dirs: [1] },
      { state: 'withheld', dirs: [] },
      { state: 'kept', dirs: [] },
      'withheld'
    ]) assert.throws(() => withheldDirs(record), saying('livingSpecs'), JSON.stringify(record))
  })
})

describe('The phase key', () => {
  const PHASE = {
    id: 'p',
    arms: ['vibe', 'plan-mode', 'openspec'],
    tasks: ['a'],
    repetitions: 1,
    model: 'm',
    cli: '1.0.0',
    permissionMode: 'bypassPermissions',
    authVar: 'CLAUDE_CODE_OAUTH_TOKEN',
    workRoot: '/nowhere',
    ceilingUsd: 1,
    stepBudgetUsd: 1,
    stepMaxTurns: 1,
    stepWallClockMinutes: 1,
    gateRepeatLimit: 0,
    graderRules: 2
  }
  const errorsOf = async extra => {
    const { validatePhase } = await load('../lib/phase.mjs')
    return validatePhase({ ...PHASE, ...extra }).errors
  }
  const refusal = async (extra, ...patterns) => {
    const errors = (await errorsOf(extra)).join('\n')
    for (const pattern of [/livingSpecsFor/, ...patterns]) assert.match(errors, pattern, JSON.stringify(extra))
  }

  it('a list of some arms, of every arm or of none is accepted, and an arm outside the phase is not', async () => {
    for (const list of [['openspec'], PHASE.arms, []]) assert.deepEqual(await errorsOf({ livingSpecsFor: list }), [], JSON.stringify(list))
    await refusal({ livingSpecsFor: ['openspec', 'interlock'] }, /interlock/)
  })

  it('a value that is not a list is refused', async () => {
    for (const value of ['openspec', { openspec: true }, null, true]) await refusal({ livingSpecsFor: value })
  })

  it('a repeated name is refused', async () => {
    await refusal({ livingSpecsFor: ['openspec', 'openspec'] })
  })

  it('the key without version 2 of the graders\' rules is refused', async () => {
    await refusal({ livingSpecsFor: ['openspec'], graderRules: undefined }, /\b2\b/)
    await refusal({ livingSpecsFor: ['openspec'], graderRules: 1 }, /\b2\b/)
    await refusal({ livingSpecsFor: [], graderRules: 1 }, /\b2\b/)
  })

  // Until the spec-backed phases this pinned that no shipped phase held the key. It now pins which do
  // (run-driver "Living specs for named arms"; change add-spec-backed-griddle-task, D19): every other
  // phase still runs with the whole snapshot for every arm.
  it('only the spec-backed phases of both comparisons hold the key', () => {
    const files = readdirSync(join(REPO, 'phases')).filter(name => name.endsWith('.json'))
    assert.ok(files.length > 0)
    const holding = files.filter(file => Object.hasOwn(JSON.parse(readFileSync(join(REPO, 'phases', file), 'utf8')), 'livingSpecsFor'))
    assert.deepEqual(holding.sort(), ['spec-backed-4-control.json', 'spec-backed-4.json', 'spec-backed-control.json', 'spec-backed-pilot.json', 'spec-backed.json'])
  })
})

describe('The target', () => {
  const INSTALL = { argv: ['npm', 'ci'], inputs: ['package.json'], dir: 'node_modules' }
  const declaration = (overrides = {}) => ({
    name: 'alpha',
    repo: { env: 'ALPHA_REPO', default: '~/alpha' },
    projectDir: '.',
    node: '22.0.0',
    runner: 'node-test',
    install: null,
    testFiles: ['test/**/*.test.mjs'],
    testPaths: ['test/**'],
    sourcePaths: ['src/**'],
    frozen: [],
    strip: [],
    requiredAllowed: ['test/**'],
    staticTools: [],
    briefLine: 'tests required',
    checkCommit: 'a'.repeat(40),
    ...overrides
  })
  const problemsOf = async overrides => {
    const { validateTarget } = await load('../lib/targets.mjs')
    return validateTarget(declaration(overrides), { dir: 'alpha' })
  }
  /** One problem must name the field and every one of `parts`. */
  const refusal = async (overrides, ...parts) => {
    const problems = await problemsOf(overrides)
    assert.ok(
      problems.some(problem => ['livingSpecDirs', ...parts].every(part => problem.includes(part))),
      `${JSON.stringify(overrides)} is refused, naming ${parts.join(' and ')}; got ${JSON.stringify(problems)}`
    )
  }
  /** A harness root that declares the target `alpha`, with a second note beside it. */
  const rootWith = (overrides, note) => put(tmp(), {
    'targets/alpha/target.json': JSON.stringify(declaration(overrides)),
    'targets/alpha/CLAUDE.withheld.md': note
  })

  it('griddle declares openspec alone', async () => {
    const { loadTargets } = await load('../lib/targets.mjs')
    assert.deepEqual(loadTargets(REPO).griddle.livingSpecDirs, ['openspec'])
  })

  it('a directory that holds a source, test, frozen, required-allowed or install-input path is refused', async () => {
    for (const [overrides, path] of [
      [{ sourcePaths: ['src/**', 'specdir/tool/**'] }, 'specdir/tool/**'],
      [{ testPaths: ['specdir/test/**'] }, 'specdir/test/**'],
      [{ testFiles: ['specdir/**/*.test.mjs'] }, 'specdir/**/*.test.mjs'],
      [{ frozen: ['specdir/lock.json'] }, 'specdir/lock.json'],
      [{ frozen: ['specdir'] }, 'specdir'],
      [{ requiredAllowed: ['specdir/**'] }, 'specdir/**'],
      [{ install: { ...INSTALL, inputs: ['specdir/package.json'] } }, 'specdir/package.json']
    ]) await refusal({ ...overrides, livingSpecDirs: ['specdir'] }, 'specdir', path)
    // the other way round: the path's leading folder holds the living-spec directory
    await refusal({ sourcePaths: ['hub/**'], livingSpecDirs: ['hub/specdir'] }, 'hub/specdir', 'hub/**')
  })

  it('a path that begins with a wildcard is refused', async () => {
    await refusal({ testPaths: ['**/*.test.mjs'], livingSpecDirs: ['specdir'] }, '**/*.test.mjs')
  })

  it('a directory that is or holds the dependency directory is refused', async () => {
    await refusal({ install: { ...INSTALL, dir: 'docs' }, livingSpecDirs: ['docs'] }, 'docs')
    await refusal({ install: { ...INSTALL, dir: 'docs/node_modules' }, livingSpecDirs: ['docs'] }, 'docs/node_modules')
  })

  it('a project at the checkout root may declare openspec, and a directory that is or holds the project is refused', async () => {
    assert.deepEqual(await problemsOf({ livingSpecDirs: ['openspec'] }), [])
    await refusal({ projectDir: 'docs/app', livingSpecDirs: ['docs'] }, 'docs/app')
    await refusal({ projectDir: 'docs', livingSpecDirs: ['docs'] }, 'docs')
  })

  it('an unusable entry is refused, naming it', async () => {
    for (const entry of ['/abs/specs', '../specs', 'a/../specs', 'spec*', '.']) await refusal({ livingSpecDirs: [entry] }, entry)
    await refusal({ livingSpecDirs: ['notes', 'notes/specs'] }, 'notes/specs')
    await refusal({ livingSpecDirs: ['notes/specs', 'notes'] }, 'notes/specs')
  })

  it('the second note is loaded as withheldNote', async () => {
    const { loadTargets } = await load('../lib/targets.mjs')
    const root = rootWith({ livingSpecDirs: ['openspec'] }, 'second note\n')
    assert.equal(loadTargets(root).alpha.withheldNote, 'second note\n')
  })

  it('a second note for a target with no living-spec directory is refused, naming the file', async () => {
    const { loadTargets } = await load('../lib/targets.mjs')
    const root = rootWith({}, 'second note\n')
    assert.throws(() => loadTargets(root), saying('CLAUDE.withheld.md'))
  })

  it('kettle declares no living-spec directory and has no second note (guard)', async () => {
    const { loadTargets } = await load('../lib/targets.mjs')
    const { kettle } = loadTargets(REPO)
    assert.ok(!Object.hasOwn(kettle, 'livingSpecDirs'))
    assert.ok(!Object.hasOwn(kettle, 'withheldNote'))
    assert.ok(!existsSync(join(REPO, 'targets', 'kettle', 'CLAUDE.withheld.md')))
  })
})

describe('The second note\'s text', () => {
  const noteOf = async () => {
    const { loadTargets } = await load('../lib/targets.mjs')
    const note = loadTargets(REPO).griddle.withheldNote
    assert.equal(typeof note, 'string', 'griddle has a second note')
    return note
  }

  it('it says what is missing and that every other rule applies, and nothing else', async () => {
    assert.equal((await noteOf()).replace(/\n$/, ''), [
      '## This copy of the repository',
      '',
      'The specs and the change history that this file describes are not part of this copy.',
      '',
      '- Every other rule in this file still applies.'
    ].join('\n'))
  })

  it('it names no arm and no command of an arm\'s steps', async () => {
    const note = (await noteOf()).toLowerCase()
    const arms = readdirSync(join(REPO, 'arms')).filter(name => !name.startsWith('_'))
    const commands = arms.flatMap(arm => JSON.parse(readFileSync(join(REPO, 'arms', arm, 'arm.json'), 'utf8')).steps.flatMap(step => {
      if (step.kind === 'shell') return [step.command.trim().split(/\s+/)[0]]
      return String(step.prompt ?? '').split(/\s+/).filter(word => word.startsWith('/'))
    }))
    assert.ok(commands.length > 0, 'the arms\' steps hold commands')
    for (const name of [...arms, ...commands]) assert.ok(!note.includes(name.toLowerCase()), `the note names ${name}`)
  })
})

describe('The baseline', () => {
  const build = async (snapshotDir, extra = {}, workDir = join(tmp(), 'run')) => {
    const workdir = await load('../lib/workdir.mjs')
    const { sha } = workdir.initBaseline({ snapshotDir, workDir, ...extra })
    return { sha, workDir, git: args => workdir.git(workDir, args) }
  }

  it('a withheld directory is in no file and no commit, and the snapshot keeps every file', async () => {
    const snapshotDir = snapshot()
    const run = await build(snapshotDir, { withhold: ['openspec'] })
    assert.ok(!existsSync(join(run.workDir, 'openspec')))
    assert.deepEqual(run.git(['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').sort(), ['CLAUDE.md', 'src/a.mjs'])
    assert.equal(run.git(['log', '--all', '--format=%s']), 'baseline')
    assert.deepEqual(filesOf(snapshotDir), SNAPSHOT)

    const { createWorkdir } = await load('../lib/workdir.mjs')
    const dir = join(tmp(), 'run')
    assert.equal(createWorkdir({ snapshotDir, dir, withhold: ['openspec'] }).baseline, run.sha)
    assert.ok(!existsSync(join(dir, 'openspec')))
  })

  it('a withheld baseline is reproducible and differs from the whole one', async () => {
    const snapshotDir = snapshot()
    const first = await build(snapshotDir, { withhold: ['openspec'] })
    const second = await build(snapshotDir, { withhold: ['openspec'] })
    const whole = await build(snapshotDir)
    assert.equal(first.sha, second.sha)
    assert.notEqual(first.sha, whole.sha)
  })

  it('an entry that leaves the work directory is refused before anything is written there', async () => {
    const snapshotDir = snapshot()
    const root = tmp()
    put(root, { 'other/keep.txt': 'keep\n' })
    for (const entry of ['../other', join(root, 'other')]) {
      const workDir = join(root, 'run')
      await rejects(() => build(snapshotDir, { withhold: ['openspec', entry] }, workDir), saying(entry))
      assert.deepEqual(existsSync(workDir) ? readdirSync(workDir) : [], [], entry)
      assert.equal(readFileSync(join(root, 'other', 'keep.txt'), 'utf8'), 'keep\n', entry)
    }
  })

  it('an empty list builds the baseline that no list builds (guard)', async () => {
    const snapshotDir = snapshot()
    assert.equal((await build(snapshotDir, { withhold: [] })).sha, (await build(snapshotDir)).sha)
  })

  it('the oracle run starts from the whole snapshot (guard)', async () => {
    const { buildOracleRun } = await load('../lib/grade-run.mjs')
    const snapshotDir = snapshot()
    const loaded = {
      task: 'a-task',
      target: { name: 'alpha', livingSpecDirs: ['openspec'], install: null },
      snapshotDir,
      oracleDir: put(tmp(), { 'src/a.mjs': 'export const a = 2\n' }),
      oraclePaths: ['src/a.mjs'],
      hiddenDir: put(tmp(), { 'test/a.test.mjs': 'export {}\n' }),
      hiddenPaths: ['test/a.test.mjs']
    }
    const { baseline } = buildOracleRun({ loaded, outDir: join(tmp(), 'run'), workRoot: tmp(), repoRoot: tmp() })
    assert.equal(baseline, (await build(snapshotDir)).sha)
  })
})

describe('The rebuild', () => {
  /** A stored run: built with `withhold`, one commit on top, and `record` as meta.json's livingSpecs. */
  async function storedRun({ withhold, record } = {}) {
    const workdir = await load('../lib/workdir.mjs')
    const root = tmp()
    const snapshotDir = snapshot()
    const work = join(root, 'work')
    const { sha } = workdir.initBaseline({ snapshotDir, workDir: work, withhold })
    put(work, { 'src/b.mjs': 'export const b = 1\n' })
    workdir.git(work, ['add', '-A'])
    workdir.git(work, ['commit', '-q', '-m', 'change'])
    const head = workdir.git(work, ['rev-parse', 'HEAD'])
    const runDir = join(root, 'stored')
    workdir.writeBundle({ dir: work, baseline: sha, out: join(runDir, 'run.bundle') })
    const write = livingSpecs => put(runDir, { 'meta.json': JSON.stringify({ baseline: sha, head, livingSpecs }) })
    write(record)
    const dest = join(root, 'rebuilt')
    const rebuild = () => workdir.rebuildRun({ snapshotDir, runDir, dest })
    return { root, snapshotDir, runDir, dest, sha, head, write, rebuild }
  }

  it('a withheld run rebuilds to its recorded baseline without the directory', async () => {
    const run = await storedRun({ withhold: ['openspec'], record: withheld('openspec') })
    const rebuilt = run.rebuild()
    assert.deepEqual([rebuilt.baseline, rebuilt.head], [run.sha, run.head])
    assert.ok(!existsSync(join(run.dest, 'openspec')))
    assert.ok(existsSync(join(run.dest, 'src', 'b.mjs')))
  })

  it('a withheld run whose record says kept is refused with both SHAs', async () => {
    const run = await storedRun({ withhold: ['openspec'], record: withheld('openspec') })
    const { initBaseline } = await load('../lib/workdir.mjs')
    const { sha: whole } = initBaseline({ snapshotDir: run.snapshotDir, workDir: join(tmp(), 'run') })
    run.write(kept('openspec'))
    await rejects(run.rebuild, saying(/baseline mismatch/, run.sha, whole))
  })

  it('a recorded directory that leaves the work directory is refused, and nothing is created or removed', async () => {
    for (const relative of [true, false]) {
      const run = await storedRun()
      const entry = relative ? '../other' : join(run.root, 'other')
      put(run.root, { 'other/keep.txt': 'keep\n' })
      run.write(withheld(entry))
      await rejects(run.rebuild, saying(entry))
      assert.ok(!existsSync(run.dest), entry)
      assert.equal(readFileSync(join(run.root, 'other', 'keep.txt'), 'utf8'), 'keep\n', entry)
    }
  })

  it('a malformed record is refused, naming livingSpecs, before the destination is created', async () => {
    const run = await storedRun()
    for (const record of [
      { state: 'gone', dirs: ['openspec'] },
      { state: 'withheld', dirs: 'openspec' },
      { state: 'withheld', dirs: [1] },
      { state: 'withheld', dirs: [] },
      'withheld'
    ]) {
      run.write(record)
      await rejects(run.rebuild, saying('livingSpecs'))
      assert.ok(!existsSync(run.dest), JSON.stringify(record))
    }
  })

  it('a run without the field rebuilds from the whole snapshot (guard)', async () => {
    const run = await storedRun()
    assert.ok(!Object.hasOwn(JSON.parse(readFileSync(join(run.runDir, 'meta.json'), 'utf8')), 'livingSpecs'))
    const rebuilt = run.rebuild()
    assert.deepEqual([rebuilt.baseline, rebuilt.head], [run.sha, run.head])
    assert.ok(existsSync(join(run.dest, 'openspec', 'specs', 'x', 'spec.md')))
  })
})

describe('The grade and the judge\'s input of a withheld run', () => {
  // What the OpenSpec CLI writes when it starts a change in a tree without its folder.
  const CREATED = { 'openspec/config.yaml': 'schema: x\n', 'openspec/changes/x/tasks.md': '- [x] 1\n' }
  const target = { name: 'fixt', runner: 'node-test', projectDir: '.', install: null, testPaths: ['test/**'], frozen: [], staticTools: [] }

  /** Grade a run that adds CREATED and one allowed file. `record` is meta.json's livingSpecs; undefined leaves the field out. */
  async function graded(record) {
    const workdir = await load('../lib/workdir.mjs')
    const { gradeRun } = await load('../lib/grade-run.mjs')
    const root = tmp()
    const snapshotDir = snapshot({ ...SNAPSHOT, 'package.json': '{ "scripts": { "test": "node --test" } }\n' })
    const work = join(root, 'work')
    const { sha } = workdir.initBaseline({ snapshotDir, workDir: work, withhold: record?.state === 'withheld' ? record.dirs : [] })
    put(work, { ...CREATED, 'src/b.mjs': 'export const b = 1\n' })
    workdir.git(work, ['add', '-A'])
    workdir.git(work, ['commit', '-q', '-m', 'feat: change'])
    const head = workdir.git(work, ['rev-parse', 'HEAD'])
    const runDir = join(root, 'stored')
    workdir.writeBundle({ dir: work, baseline: sha, out: join(runDir, 'run.bundle') })
    put(runDir, { 'meta.json': JSON.stringify({ arm: 'vibe', baseline: sha, gradingBase: sha, head, commits: [{ sha: head, subject: 'feat: change' }, { sha, subject: 'baseline' }], graderRules: 2, livingSpecs: record }) })
    const { criteria } = gradeRun({ runDir, snapshotDir, hiddenDir: tmp(), hiddenPaths: [], allowed: ['src/**'], target, workRoot: join(root, 'checkouts'), repoRoot: tmp(), parentEnv: { PATH: '/usr/bin:/bin', HOME: root } })
    const of = id => criteria.find(c => c.id === id)
    return { scope: of('scope'), artifacts: of('artifacts') }
  }

  it('every file a withheld run adds under the withheld directory is an artifact, and scope passes under rules 2', async () => {
    const { scope, artifacts } = await graded(withheld('openspec'))
    assert.equal(scope.status, 'pass', scope.detail)
    assert.deepEqual(scope.artifactPaths, ['openspec/changes/x/tasks.md', 'openspec/config.yaml'])
    assert.deepEqual([scope.files, scope.added, scope.outOfScopeFiles, scope.scopeClasses.otherEdits.files], [1, 1, 0, 0])
    assert.deepEqual(artifacts.files, scope.artifactPaths)
    assert.equal(artifacts.bytes, Object.values(CREATED).join('').length)
  })

  it('the same files fail scope for a run that kept the specs, and for a run without the record (guard)', async () => {
    for (const record of [kept('openspec'), null, undefined]) {
      const { scope, artifacts } = await graded(record)
      const what = JSON.stringify(record)
      assert.equal(scope.status, 'fail', what)
      assert.deepEqual(scope.outOfScopePaths, ['openspec/config.yaml'], what)
      assert.equal(scope.scopeClasses.otherEdits.files, 1, what)
      assert.deepEqual(artifacts.files, ['openspec/changes/x/tasks.md'], what)
    }
  })

  it('only a path inside a withheld directory is an artifact for it', async () => {
    const { isArtifactPath } = await load('../lib/artifact-paths.mjs')
    assert.equal(isArtifactPath('living/specs/a.md', ['docs', 'living/specs']), true)
    for (const path of ['living/specs-old/a.md', 'living/other.md', 'src/living/specs/a.md']) assert.equal(isArtifactPath(path, ['living/specs']), false, path)
    assert.equal(isArtifactPath('living/specs/a.md'), false)
  })

  /** One added file, as a stored diff.patch holds it. */
  const added = (path, line) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`
  const edited = path => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`

  it('the stripped diff of a withheld run holds none of them, and that of another run is as before', async () => {
    const { prepareDiff, stripArtifactHunks } = await load('../lib/judge-prep.mjs')
    const source = added('src/b.mjs', 'export const b = 1')
    const config = added('openspec/config.yaml', 'schema: x')
    const diff = config + added('openspec/changes/x/tasks.md', '- [x] 1') + source
    assert.equal(stripArtifactHunks(diff, { withheldDirs: ['openspec'] }), source)
    assert.equal(prepareDiff(diff, { withheldDirs: ['openspec'] }), source)
    for (const options of [undefined, {}, { withheldDirs: [] }]) assert.equal(stripArtifactHunks(diff, options), config + source)
  })

  it('a withheld run gives the judge no original from the withheld directory', async () => {
    const { originalPolicy } = await load('../lib/judge-prep.mjs')
    const { readOriginals } = await load('../bin/judge.mjs')
    const snapshotDir = snapshot({ 'openspec/tool.mjs': 'old\n', 'src/a.mjs': 'old\n' })
    const diff = edited('openspec/tool.mjs') + edited('src/a.mjs')
    assert.deepEqual(readOriginals({ snapshotDir, diff, withheldDirs: ['openspec'] }), { 'src/a.mjs': 'old\n' })
    assert.deepEqual(readOriginals({ snapshotDir, diff }), { 'openspec/tool.mjs': 'old\n', 'src/a.mjs': 'old\n' })
    assert.deepEqual(originalPolicy('openspec/tool.mjs', { withheldDirs: ['openspec'] }), { include: false, reason: 'stripped' })
    assert.deepEqual(originalPolicy('openspec/tool.mjs'), { include: true })
  })

  it('the judge reads the record from the row, and from meta.json when the row has none', async () => {
    const { loadRun } = await load('../bin/judge.mjs')
    const row = { runId: 'r', task: 't', arm: 'vibe', rep: 1, status: 'ok' }
    const dirsOf = (rowRecord, metaRecord) => {
      const runDir = put(tmp(), metaRecord === undefined ? { 'diff.patch': '' } : { 'diff.patch': '', 'meta.json': JSON.stringify({ livingSpecs: metaRecord }) })
      return loadRun({ ...row, runDir, ...(rowRecord === undefined ? {} : { livingSpecs: rowRecord }) }).withheldDirs
    }
    assert.deepEqual(dirsOf(withheld('openspec')), ['openspec'])
    assert.deepEqual(dirsOf(undefined, withheld('openspec')), ['openspec'])
    for (const record of [kept('openspec'), null, undefined]) {
      assert.deepEqual(dirsOf(record), [], JSON.stringify(record))
      assert.deepEqual(dirsOf(undefined, record), [], JSON.stringify(record))
    }
    assert.throws(() => dirsOf({ state: 'gone', dirs: ['openspec'] }), saying('livingSpecs'))
  })
})

describe('The scaffold', () => {
  const TARGET = { name: 'plain', install: null, sessionNote: '## Session\n', withheldNote: '## Second\n' }
  const PLAIN = 'project rules\n\n## Session\n\narm block\n'

  /** The committed CLAUDE.md after a scaffold with `extra` on top of the usual arguments. */
  async function claudeMd(extra) {
    const { initBaseline, git } = await load('../lib/workdir.mjs')
    const { writeScaffold } = await load('../lib/scaffold.mjs')
    const workDir = join(tmp(), 'run')
    initBaseline({ snapshotDir: snapshot(), workDir })
    const armDir = put(tmp(), { 'CLAUDE.append.md': 'arm block\n' })
    writeScaffold({ workDir, armDir, armName: 'demo', target: TARGET, ...extra })
    return git(workDir, ['show', 'HEAD:CLAUDE.md'], { trim: false })
  }

  it('a withheld run gets the second note after the session note and before the arm\'s block', async () => {
    assert.equal(await claudeMd({ withheld: true }), 'project rules\n\n## Session\n\n## Second\n\narm block\n')
    const { withheldNote, ...noteless } = TARGET
    assert.equal(await claudeMd({ withheld: true, target: noteless }), PLAIN)
  })

  it('without the flag the file is what it was (guard)', async () => {
    assert.equal(await claudeMd({}), PLAIN)
    assert.equal(await claudeMd({ withheld: false }), PLAIN)
  })
})

describe('The freeze', () => {
  const freeze = async () => exported(await load('../lib/ledger.mjs'), 'assertLivingSpecsFrozen')
  const CELL = { phase: 'p1', arm: 'vibe', task: 'task-9' }
  const row = (livingSpecs, overrides = {}) => ({ ...CELL, rep: 1, livingSpecs, ...overrides })
  const check = (assertFrozen, rows, livingSpecs) => () => assertFrozen({ rows, ...CELL, livingSpecs })

  it('another state is refused, naming the arm, the task and both values', async () => {
    const assertFrozen = await freeze()
    assert.throws(
      check(assertFrozen, [row(withheld('openspec'))], kept('openspec')),
      saying('vibe', 'task-9', 'withheld', 'kept', /new phase id/)
    )
    assert.throws(check(assertFrozen, [row(withheld('openspec'))], null), saying('vibe', 'task-9', 'withheld', 'null'))
  })

  it('another directory list is refused', async () => {
    const assertFrozen = await freeze()
    assert.throws(
      check(assertFrozen, [row(withheld('openspec'))], withheld('openspec', 'more-specs')),
      saying('vibe', 'task-9', 'openspec', 'more-specs', /new phase id/)
    )
  })

  it('a row without the field counts as null', async () => {
    const assertFrozen = await freeze()
    const old = { ...CELL, rep: 1 }
    assert.doesNotThrow(check(assertFrozen, [old], null))
    assert.throws(check(assertFrozen, [old], withheld('openspec')), saying('vibe', 'task-9', 'null', 'withheld'))
  })

  it('an equal value and a row of another cell pass, and a later row of this cell is still compared', async () => {
    const assertFrozen = await freeze()
    const others = [{ phase: 'p2' }, { arm: 'openspec' }, { task: 'task-10' }].map(other => row(kept('openspec'), other))
    const same = row({ dirs: ['openspec'], state: 'withheld' })
    assert.doesNotThrow(check(assertFrozen, [...others, same], withheld('openspec')))
    assert.throws(check(assertFrozen, [same, row(kept('openspec'), { rep: 2 })], withheld('openspec')), saying('kept', 'withheld'))
  })
})

describe('The precondition', () => {
  const TASKS = ['task-with', 'task-without']
  const phase = (overrides = {}) => ({ id: 'p1', arms: ['vibe', 'openspec'], tasks: TASKS, graderRules: 2, livingSpecsFor: ['openspec'], ...overrides })
  const loaded = (task, target, snapshotDir) => ({ task, target, snapshotDir })
  const tasksWith = (snapshotDir = snapshot({ 'living-docs/x.md': 'x\n' })) => ({
    'task-with': loaded('task-with', { name: 'alpha', livingSpecDirs: ['living-docs'] }, snapshotDir),
    'task-without': loaded('task-without', { name: 'beta' }, snapshot())
  })
  const precondition = async () => exported(await load('../bin/run.mjs'), 'checkLivingSpecs')
  const refusedAt7 = (...parts) => error => {
    assert.deepEqual([error.name, error.step], ['Refusal', 7], error.message)
    return saying('livingSpecsFor', ...parts)(error)
  }

  it('it answers the state for each arm and task, and null for each in a phase without the key', async () => {
    const checkLivingSpecs = await precondition()
    const tasks = tasksWith()
    const answer = await checkLivingSpecs({ phase: phase(), tasks, rows: [] })
    assert.deepEqual(answer.vibe, { 'task-with': withheld('living-docs'), 'task-without': null })
    assert.deepEqual(answer.openspec, { 'task-with': kept('living-docs'), 'task-without': null })

    const { livingSpecsFor, ...unkeyed } = phase()
    const rows = [{ phase: 'p1', arm: 'vibe', task: 'task-with', rep: 1 }]
    const without = await checkLivingSpecs({ phase: unkeyed, tasks, rows })
    for (const arm of unkeyed.arms) assert.deepEqual(without[arm], { 'task-with': null, 'task-without': null }, arm)
  })

  it('a phase in which no task has a living-spec directory is refused', async () => {
    const checkLivingSpecs = await precondition()
    const tasks = { 'task-without': loaded('task-without', { name: 'beta' }, snapshot()) }
    await rejects(
      () => checkLivingSpecs({ phase: phase({ tasks: ['task-without'] }), tasks, rows: [] }),
      refusedAt7(/no task of the phase has a living-spec directory/)
    )
  })

  it('a declared path that is a symbolic link is refused, naming the path', async () => {
    const checkLivingSpecs = await precondition()
    const snapshotDir = snapshot({ 'elsewhere/x.md': 'x\n' })
    symlinkSync('elsewhere', join(snapshotDir, 'living-docs'))
    await rejects(() => checkLivingSpecs({ phase: phase(), tasks: tasksWith(snapshotDir), rows: [] }), refusedAt7('living-docs'))
  })

  it('an earlier row with another value is refused, and one with the same value is not', async () => {
    const checkLivingSpecs = await precondition()
    const tasks = tasksWith()
    const row = livingSpecs => ({ phase: 'p1', arm: 'vibe', task: 'task-with', rep: 1, livingSpecs })
    const answer = await checkLivingSpecs({ phase: phase(), tasks, rows: [row(withheld('living-docs'))] })
    assert.deepEqual(answer.vibe['task-with'], withheld('living-docs'))
    await rejects(
      () => checkLivingSpecs({ phase: phase(), tasks, rows: [row(kept('living-docs'))] }),
      refusedAt7('vibe', 'task-with', 'kept', 'withheld')
    )
  })
})
