// The dependency cache (lib/deps.mjs) and target readiness (lib/target-readiness.mjs).
// Spec: eval-targets "Dependency cache built by one command", "Installs are offline unless asked",
// "Dependency copies are independent", "Target readiness before a paid run".
// The fixture target's install command is a script this file writes; no package manager runs.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { depsEntryDir, depsKey, inputsFromGit, inputsFromSnapshot, installDeps, nodeMajorOf, placeDeps } from '../lib/deps.mjs'
import { targetReadiness } from '../lib/target-readiness.mjs'
import { snapshotOf, validateTarget } from '../lib/targets.mjs'

const temps = []
const temp = prefix => {
  const dir = mkdtempSync(join(tmpdir(), `chronometer-deps-${prefix}-`))
  temps.push(dir)
  return dir
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
  NODE_TEST_CONTEXT: undefined
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' }).trim()

/** The fixture install: writes node_modules/dep/{index.js,env.txt}; exits 1 when the lockfile says FAIL. */
const INSTALL_SCRIPT = `
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const lock = readFileSync('lock.json', 'utf8')
if (lock.includes('FAIL')) { console.log('resolving...'); console.error('ENOTCACHED: no cached copy'); process.exit(1) }
mkdirSync('node_modules/dep', { recursive: true })
writeFileSync('node_modules/dep/index.js', 'module.exports = 1\\n')
writeFileSync('node_modules/dep/env.txt', process.env.npm_config_offline ?? 'unset')
writeFileSync('node_modules/dep/auth.txt', process.env.ANTHROPIC_API_KEY ?? 'none')
`

function fixture() {
  const root = temp('root')
  const script = join(root, 'fake-install.mjs')
  write(script, INSTALL_SCRIPT)
  const target = {
    name: 'fixture',
    repo: { env: 'FIXTURE_REPO', default: join(root, 'repo') },
    projectDir: 'app',
    node: '1.0.0',
    runner: 'node-test',
    install: {
      argv: [process.execPath, script],
      inputs: ['app/package.json', 'app/lock.json'],
      dir: 'app/node_modules',
      offlineEnv: { npm_config_offline: 'true' }
    },
    testFiles: ['app/test/**/*.test.mjs'],
    testPaths: ['app/test/**'],
    sourcePaths: ['app/src/**'],
    frozen: [],
    strip: [],
    requiredAllowed: [],
    staticTools: [],
    briefLine: 'tests required',
    checkCommit: 'a'.repeat(40)
  }
  assert.deepEqual(validateTarget(target, { dir: 'fixture' }), [])
  return { root, target }
}

/** A snapshot directory holding the two install inputs and an unrelated file. */
function snapshot(root, name, { lock = '{"v":1}\n', other = 'a\n' } = {}) {
  const dir = join(root, 'snaps', name)
  write(join(dir, 'app/package.json'), '{"name":"app"}\n')
  write(join(dir, 'app/lock.json'), lock)
  write(join(dir, 'app/src/other.js'), other)
  return dir
}

const env = { ...process.env }
const key = (target, snapshotDir, nodeMajor = 22) => depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir }), nodeMajor })

describe('depsKey', () => {
  test('changes with the lockfile bytes and the Node major, and not with other files', () => {
    const { root, target } = fixture()
    const a = key(target, snapshot(root, 'a'))
    assert.match(a, new RegExp(`^[0-9a-f]{64}-${process.platform}-${process.arch}-node22$`))
    assert.notEqual(key(target, snapshot(root, 'b', { lock: '{"v":2}\n' })), a)
    assert.notEqual(key(target, snapshot(root, 'c'), 24), a)
    assert.equal(key(target, snapshot(root, 'd', { other: 'something else entirely\n' })), a)
  })

  test('the key from a snapshot equals the key from the same commit by git', () => {
    const { root, target } = fixture()
    const repo = join(root, 'repo')
    mkdirSync(repo)
    git(repo, 'init', '-q')
    write(join(repo, 'app/package.json'), '{"name":"app"}\n')
    write(join(repo, 'app/lock.json'), '{"v":1}\n')
    write(join(repo, 'app/src/other.js'), 'a\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'c')
    const commit = git(repo, 'rev-parse', 'HEAD')
    const fromGit = depsKey({ target, inputs: inputsFromGit({ target, repo, commit }), nodeMajor: 22 })
    assert.equal(fromGit, key(target, snapshot(root, 'a')))
  })

  test('a target with no install has no key, and a missing input is named', () => {
    const { root, target } = fixture()
    assert.equal(depsKey({ target: { ...target, install: null }, inputs: [], nodeMajor: 22 }), null)
    assert.throws(() => inputsFromSnapshot({ target, snapshotDir: join(root, 'nope') }), /app\/lock\.json|app\/package\.json/)
  })

  test('the Node major is read from the node on PATH, not from process.version', () => {
    const bin = temp('bin')
    write(join(bin, 'node'), '#!/bin/sh\necho v18.7.1\n')
    chmodSync(join(bin, 'node'), 0o755)
    assert.equal(nodeMajorOf({ PATH: bin }), 18)
    assert.throws(() => nodeMajorOf({ PATH: temp('empty') }), /node --version/)
  })
})

describe('installDeps', () => {
  test('installs once; a second install reports the entry and runs nothing', () => {
    const { root, target } = fixture()
    const snap = snapshot(root, 'a')
    const first = installDeps({ root, target, snapshotDir: snap, env })
    assert.equal(first.status, 'installed')
    assert.equal(first.dir, depsEntryDir({ root, target, key: first.key }))
    assert.ok(existsSync(join(first.dir, 'app/node_modules/dep/index.js')))
    const record = JSON.parse(readFileSync(join(first.dir, 'deps.json'), 'utf8'))
    assert.equal(record.key, first.key)
    assert.equal(record.files, 3)
    assert.deepEqual(readdirSync(join(root, '.cache/fixture/deps')), [first.key])

    rmSync(join(first.dir, 'app/node_modules/dep/index.js'))
    const second = installDeps({ root, target, snapshotDir: snapshot(root, 'same'), env })
    assert.equal(second.status, 'exists')
    assert.equal(second.key, first.key)
    assert.equal(existsSync(join(first.dir, 'app/node_modules/dep/index.js')), false, 'the existing entry was not rebuilt')
  })

  test('a failing command leaves no entry and no temporary directory, and prints the tail', () => {
    const { root, target } = fixture()
    const result = installDeps({ root, target, snapshotDir: snapshot(root, 'bad', { lock: 'FAIL' }), env })
    assert.equal(result.status, 'failed')
    assert.match(result.message, /ENOTCACHED: no cached copy/)
    assert.match(result.message, /resolving\.\.\./)
    assert.equal(existsSync(result.dir), false)
    assert.deepEqual(readdirSync(join(root, '.cache/fixture/deps')), [])
  })

  test('is offline unless online, and a failed offline install names --online', () => {
    const { root, target } = fixture()
    const offline = installDeps({ root, target, snapshotDir: snapshot(root, 'a'), env })
    assert.equal(readFileSync(join(offline.dir, 'app/node_modules/dep/env.txt'), 'utf8'), 'true')

    const online = installDeps({ root, target, snapshotDir: snapshot(root, 'b', { lock: '{"v":2}\n' }), online: true, env })
    assert.equal(readFileSync(join(online.dir, 'app/node_modules/dep/env.txt'), 'utf8'), 'unset')

    const failedOffline = installDeps({ root, target, snapshotDir: snapshot(root, 'c', { lock: 'FAIL1' }), env })
    assert.equal(failedOffline.message.trimEnd().split('\n').at(-1).includes('--online'), true)
    const failedOnline = installDeps({ root, target, snapshotDir: snapshot(root, 'd', { lock: 'FAIL2' }), online: true, env })
    assert.equal(failedOnline.message.includes('--online'), false)
  })

  test('the installer never sees an authentication variable', () => {
    const { root, target } = fixture()
    const result = installDeps({ root, target, snapshotDir: snapshot(root, 'a'), env: { ...env, ANTHROPIC_API_KEY: 'secret' } })
    assert.equal(readFileSync(join(result.dir, 'app/node_modules/dep/auth.txt'), 'utf8'), 'none')
  })

  test('a target with no install installs nothing and writes nothing', () => {
    const { root, target } = fixture()
    const result = installDeps({ root, target: { ...target, install: null }, snapshotDir: snapshot(root, 'a'), env })
    assert.equal(result.status, 'no-install')
    assert.match(result.message, /declares no install/)
    assert.equal(existsSync(join(root, '.cache')), false)
  })
})

describe('installDeps: an installer that never exits', () => {
  test('is killed at the limit, fails with the reason, and leaves no entry and no partial directory', () => {
    const { root, target } = fixture()
    const hung = { ...target, install: { ...target.install, argv: [process.execPath, '-e', "console.log('resolving...'); setInterval(() => {}, 1000)"] } }
    const result = installDeps({ root, target: hung, snapshotDir: snapshot(root, 'a'), env, timeoutMs: 1500 })
    assert.equal(result.status, 'failed')
    assert.match(result.message, /timed out after 1500 ms and was killed \(SIGKILL\)/)
    assert.doesNotMatch(result.message, /could not start/)
    assert.deepEqual(readdirSync(dirname(result.dir)), [])
  })
})

describe('placeDeps', () => {
  function installed() {
    const { root, target } = fixture()
    const snap = snapshot(root, 'a')
    const result = installDeps({ root, target, snapshotDir: snap, env })
    return { root, target, snap, result }
  }
  const tree = root => {
    const dir = temp('tree')
    execFileSync('git', ['init', '-q', '--template=', dir], { env: GIT_ENV })
    return dir
  }

  test('a write inside one placed copy changes neither the cache entry nor a second copy', () => {
    const { root, target, snap, result } = installed()
    const one = tree(root)
    const two = tree(root)
    placeDeps({ root, target, snapshotDir: snap, treeDir: one, env })
    placeDeps({ root, target, snapshotDir: snap, treeDir: two, env })
    const inOne = join(one, 'app/node_modules/dep/index.js')
    assert.equal(readFileSync(inOne, 'utf8'), 'module.exports = 1\n')
    writeFileSync(inOne, 'changed\n')
    write(join(one, 'app/node_modules/dep/new.js'), 'new\n')
    assert.equal(readFileSync(join(result.dir, 'app/node_modules/dep/index.js'), 'utf8'), 'module.exports = 1\n')
    assert.equal(readFileSync(join(two, 'app/node_modules/dep/index.js'), 'utf8'), 'module.exports = 1\n')
    assert.equal(existsSync(join(result.dir, 'app/node_modules/dep/new.js')), false)
    assert.equal(existsSync(join(two, 'app/node_modules/dep/new.js')), false)
  })

  test('creates .git/info/exclude holding the directory, once', () => {
    const { root, target, snap } = installed()
    const dir = tree(root)
    assert.equal(existsSync(join(dir, '.git/info')), false, 'the template-less repository has no info/')
    placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env })
    placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env })
    const lines = readFileSync(join(dir, '.git/info/exclude'), 'utf8').split('\n').filter(Boolean)
    assert.deepEqual(lines, ['/app/node_modules'])
    assert.equal(git(dir, 'status', '--porcelain'), '')
  })

  test('a tree that is not a repository gets the copy and no exclude file', () => {
    const { root, target, snap } = installed()
    const dir = temp('plain')
    placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env })
    assert.ok(existsSync(join(dir, 'app/node_modules/dep/index.js')))
    assert.equal(existsSync(join(dir, '.git')), false)
  })

  test('a missing entry names the target, the key and the command the caller gave, and copies nothing', () => {
    const { root, target } = fixture()
    const snap = snapshot(root, 'a')
    const dir = temp('plain')
    const command = 'node bin/targets.mjs install fixture --task F1'
    assert.throws(
      () => placeDeps({ root, target, snapshotDir: snap, treeDir: dir, command, env }),
      error => error.message.includes('fixture') && error.message.includes(key(target, snap, nodeMajorOf(env))) && error.message.includes(command)
    )
    assert.deepEqual(readdirSync(dir), [])
  })

  test('a copy that fails leaves no partial dependency directory', () => {
    const { root, target, snap } = installed()
    const dir = temp('blocked')
    write(join(dir, 'app'), 'a file where the directory should go\n')
    assert.throws(() => placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env }))
    assert.equal(readFileSync(join(dir, 'app'), 'utf8'), 'a file where the directory should go\n')
  })

  test('a link out of the tree on the way to the destination is refused, and what it points at is untouched', () => {
    const { root, target, snap } = installed()
    const dir = temp('linked')
    const outside = temp('outside')
    write(join(outside, 'node_modules/keep.txt'), 'not the harness\'s\n')
    symlinkSync(outside, join(dir, 'app'))
    assert.throws(() => placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env }), /app is a link to .*outside/)
    assert.deepEqual(readdirSync(outside), ['node_modules'])
    assert.deepEqual(readdirSync(join(outside, 'node_modules')), ['keep.txt'])
  })

  test('a link that leads nowhere is refused', () => {
    const { root, target, snap } = installed()
    const dir = temp('dangling')
    const missing = join(temp('outside'), 'missing')
    symlinkSync(missing, join(dir, 'app'))
    assert.throws(() => placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env }), /app is a link that does not resolve/)
    assert.equal(existsSync(missing), false)
  })

  test('a link that stays in the tree is followed, and a destination that is itself a link is replaced, not followed', () => {
    const { root, target, snap } = installed()
    const dir = temp('inside')
    const outside = temp('outside')
    write(join(outside, 'keep.txt'), 'kept\n')
    mkdirSync(join(dir, 'packages/app'), { recursive: true })
    symlinkSync('packages/app', join(dir, 'app'))
    symlinkSync(outside, join(dir, 'packages/app/node_modules'))
    placeDeps({ root, target, snapshotDir: snap, treeDir: dir, env })
    assert.ok(existsSync(join(dir, 'packages/app/node_modules/dep/index.js')))
    assert.equal(lstatSync(join(dir, 'packages/app/node_modules')).isSymbolicLink(), false)
    assert.deepEqual(readdirSync(outside), ['keep.txt'])
  })

  test('a target with no install is a no-op', () => {
    const { root, target } = fixture()
    const dir = temp('plain')
    assert.equal(placeDeps({ root, target: { ...target, install: null }, snapshotDir: join(root, 'x'), treeDir: dir, env }), null)
    assert.deepEqual(readdirSync(dir), [])
  })
})

describe('targetReadiness', () => {
  /** A fixture checkout with the two inputs, one commit, and a manifest that starts from it. */
  function ready() {
    const { root, target } = fixture()
    const repo = join(root, 'repo')
    mkdirSync(repo)
    git(repo, 'init', '-q')
    write(join(repo, 'app/package.json'), '{"name":"app"}\n')
    write(join(repo, 'app/lock.json'), '{"v":1}\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'c')
    const base = git(repo, 'rev-parse', 'HEAD')
    return { root, target, repo, base, manifest: { task: 'F1', target: 'fixture', base } }
  }
  const run = (root, target, manifest, extra = {}) => targetReadiness({ root, target, manifests: [manifest], env: { ...env, ...extra } })
  const kinds = findings => findings.map(finding => finding.kind).sort()

  test('an unbuilt snapshot with a checkout: the missing snapshot and the missing entry, as run findings', () => {
    const { root, target, manifest } = ready()
    const found = run(root, target, manifest)
    assert.deepEqual(kinds(found.run), ['deps-missing', 'snapshot-missing'])
    assert.deepEqual(found.checkout, [])
    const missing = found.run.find(finding => finding.kind === 'snapshot-missing')
    assert.equal(missing.task, 'F1')
    assert.match(missing.fix, /\S/)
    assert.equal(found.run.find(finding => finding.kind === 'deps-missing').fix, 'node bin/targets.mjs install fixture --task F1')
  })

  test('a built snapshot and an installed entry leave no finding, and no checkout is needed', () => {
    const { root, target, manifest } = ready()
    const { dir } = snapshotOf({ root, target, manifest })
    cpFixtureInputs(dir)
    assert.equal(installDeps({ root, target, snapshotDir: dir, env }).status, 'installed')
    const found = run(root, target, manifest, { FIXTURE_REPO: join(root, 'no-such-checkout') })
    assert.deepEqual(found.run, [])
    assert.deepEqual(kinds(found.checkout), ['checkout-missing'])
  })

  function cpFixtureInputs(dir) {
    write(join(dir, 'app/package.json'), '{"name":"app"}\n')
    write(join(dir, 'app/lock.json'), '{"v":1}\n')
  }

  test('a missing entry alone is one run finding naming the install command', () => {
    const { root, target, manifest } = ready()
    cpFixtureInputs(snapshotOf({ root, target, manifest }).dir)
    const found = run(root, target, manifest)
    assert.deepEqual(kinds(found.run), ['deps-missing'])
    assert.deepEqual(found.checkout, [])
  })

  test('a node below the floor names both versions', () => {
    const { root, target, manifest } = ready()
    const found = run(root, { ...target, install: null, node: '999.0.0' }, manifest)
    const finding = found.run.find(item => item.kind === 'node-below-floor')
    assert.ok(finding)
    assert.ok(finding.message.includes('999.0.0') && finding.message.includes(process.version.slice(0, 3)))
  })

  test('a checkout that is missing, and a commit that does not resolve, are checkout findings only', () => {
    const { root, target, manifest } = ready()
    const missing = run(root, { ...target, install: null }, manifest, { FIXTURE_REPO: join(root, 'gone') })
    assert.deepEqual(kinds(missing.checkout), ['checkout-missing'])
    assert.deepEqual(kinds(missing.run), ['snapshot-missing'])

    const unresolved = run(root, { ...target, install: null }, { ...manifest, base: 'e'.repeat(40) })
    assert.deepEqual(kinds(unresolved.checkout), ['commit-unresolved'])
    assert.ok(unresolved.checkout[0].message.includes('e'.repeat(40)))
    assert.ok(!kinds(unresolved.run).includes('commit-unresolved'))
  })

  test('with neither a snapshot nor a checkout the entry is unobserved and names the build command', () => {
    const { root, target, manifest } = ready()
    const found = run(root, target, manifest, { FIXTURE_REPO: join(root, 'gone') })
    const unobserved = found.run.find(finding => finding.kind === 'unobserved')
    assert.ok(unobserved)
    assert.equal(unobserved.fix, found.run.find(finding => finding.kind === 'snapshot-missing').fix)
    assert.ok(!kinds(found.run).includes('deps-missing'))
  })

  test('every finding carries argv: the fixing command as a list, or null when a person must act', () => {
    const { root, target, manifest } = ready()
    const found = run(root, target, manifest)
    const install = found.run.find(finding => finding.kind === 'deps-missing')
    assert.deepEqual(install.argv, ['bin/targets.mjs', 'install', 'fixture', '--task', 'F1'])
    const builder = found.run.find(finding => finding.kind === 'snapshot-missing')
    assert.deepEqual(builder.argv, ['bin/tasks.mjs', 'oracle', 'F1'])
    for (const finding of found.run) assert.equal(finding.fix, ['node', ...finding.argv].join(' '))
  })

  test('a declared snapshot is built by its target builder, named in argv', () => {
    const { root, target, manifest } = ready()
    const declared = { ...target, install: null, snapshots: { s1: { ref: 'v1', commit: manifest.base } } }
    const found = run(root, declared, { task: 'F2', target: 'fixture', snapshot: 's1' })
    const missing = found.run.find(finding => finding.kind === 'snapshot-missing')
    assert.deepEqual(missing.argv, ['targets/fixture/snapshot.mjs', 's1'])
    assert.equal(missing.fix, 'node targets/fixture/snapshot.mjs s1')
  })

  test('an unobserved entry takes the builder argv, and the checkout findings and node findings take null', () => {
    const { root, target, manifest } = ready()
    const gone = run(root, target, manifest, { FIXTURE_REPO: join(root, 'gone') })
    const unobserved = gone.run.find(finding => finding.kind === 'unobserved')
    assert.deepEqual(unobserved.argv, ['bin/tasks.mjs', 'oracle', 'F1'])
    assert.equal(unobserved.fix, 'node bin/tasks.mjs oracle F1')
    assert.equal(gone.checkout.find(finding => finding.kind === 'checkout-missing').argv, null)
    const unresolved = run(root, { ...target, install: null }, { ...manifest, base: 'e'.repeat(40) })
    assert.equal(unresolved.checkout[0].argv, null)
    const low = run(root, { ...target, install: null, node: '999.0.0' }, manifest)
    assert.equal(low.run.find(finding => finding.kind === 'node-below-floor').argv, null)
  })

  test('it writes nothing', () => {
    const { root, target, manifest } = ready()
    run(root, target, manifest)
    assert.equal(existsSync(join(root, '.cache')), false)
  })
})
