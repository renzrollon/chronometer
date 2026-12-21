// lib/targets-repo.mjs: where the private targets repository is, the step that brings it, and the
// token passed to that one git call and nowhere else. The clone of the real URL is played by the
// spawn; the fast-forward runs for real against a local repository.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { StepError } from '../lib/setup-steps.mjs'
import { TARGETS_REPO, bundleIn, fetchTargetsRepo, targetsRepoDir, targetsRepoStep, tokenEnv } from '../lib/targets-repo.mjs'
import { git, recordingSpawn } from './fixtures/setup-world.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-targets-repo-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const TOKEN = 'github_pat_TARGETS-REPO-TEST-TOKEN'
const ENV = { HOME: TMP, PATH: process.env.PATH }

describe('Where the targets repository is', () => {
  test('the default is ~/IdeaProjects/chronometer-targets', () => {
    assert.equal(targetsRepoDir({ env: {}, home: '/home/r' }), '/home/r/IdeaProjects/chronometer-targets')
  })

  test('the variable decides, with ~/ expanded and an empty value ignored', () => {
    assert.equal(targetsRepoDir({ env: { CHRONOMETER_TARGETS: '/srv/t' }, home: '/home/r' }), '/srv/t')
    assert.equal(targetsRepoDir({ env: { CHRONOMETER_TARGETS: '~/t' }, home: '/home/r' }), '/home/r/t')
    assert.equal(targetsRepoDir({ env: { CHRONOMETER_TARGETS: '  ' }, home: '/home/r' }), '/home/r/IdeaProjects/chronometer-targets')
  })

  test('a target is read from <target>.bundle in it', () => {
    assert.equal(bundleIn('/t', 'griddle'), '/t/griddle.bundle')
  })
})

describe('The step that brings it', () => {
  test('no token: no step, whether the folder is there or not', () => {
    assert.equal(targetsRepoStep({ dir: '/t', token: null, exists: () => true }), null)
    assert.equal(targetsRepoStep({ dir: '/t', token: '', exists: () => false }), null)
  })

  test('a token and no folder: a clone; a token and a folder: a fast-forward', () => {
    const clone = targetsRepoStep({ dir: '/t', token: TOKEN, exists: () => false })
    assert.equal(clone.kind, 'targets')
    assert.equal(clone.update, false)
    assert.match(clone.label, /^clone the targets repository into \/t$/)
    const update = targetsRepoStep({ dir: '/t', token: TOKEN, exists: () => true })
    assert.equal(update.update, true)
    assert.match(update.command, /pull --ff-only/)
    for (const step of [clone, update]) assert.ok(!JSON.stringify(step).includes(TOKEN), 'the plan never holds the token')
  })
})

describe('The token reaches git for one call only, and is stored nowhere', () => {
  test('it is an auth header for the host, through GIT_CONFIG_* variables, with the helper and the prompt off', () => {
    const env = tokenEnv({ PATH: '/bin' }, TOKEN)
    assert.equal(env.PATH, '/bin')
    assert.equal(env.GIT_TERMINAL_PROMPT, '0')
    assert.equal(env.GIT_CONFIG_COUNT, '2')
    assert.deepEqual([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0], ['credential.helper', ''])
    assert.equal(env.GIT_CONFIG_KEY_1, 'http.https://github.com/.extraHeader')
    assert.equal(env.GIT_CONFIG_VALUE_1, `Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`)
    assert.ok(!Object.values(env).some(value => value.includes(TOKEN)), 'the token is never in a variable as plain text')
  })

  test('the clone: the URL is fixed, the token is on no argument, the folder is put in place whole', () => {
    const dir = join(TMP, 'clone', 'IdeaProjects', 'chronometer-targets')
    const { spawn, calls } = recordingSpawn((call, real) => {
      if (call.program !== 'git' || call.args[0] !== 'clone') return undefined
      writeFileSync(join(call.args.at(-1), 'griddle.bundle'), 'bundle bytes\n')
      return { status: 0, stdout: '', stderr: '' }
    })
    fetchTargetsRepo({ step: targetsRepoStep({ dir, token: TOKEN, exists: existsSync }), token: TOKEN, env: ENV, spawn })
    assert.equal(calls.length, 1)
    const [call] = calls
    assert.deepEqual(call.args.slice(0, 4), ['clone', '--quiet', '--', TARGETS_REPO.url])
    assert.ok(!call.args.some(arg => arg.includes(TOKEN)))
    assert.ok(call.env.GIT_CONFIG_VALUE_1.startsWith('Authorization: Basic '))
    assert.equal(readFileSync(join(dir, 'griddle.bundle'), 'utf8'), 'bundle bytes\n')
    assert.deepEqual(readdirSync(join(TMP, 'clone', 'IdeaProjects')), ['chronometer-targets'], 'no clone folder is left beside it')
  })

  test('a clone that fails leaves no folder, and its error carries no token', () => {
    const dir = join(TMP, 'failed', 'chronometer-targets')
    const { spawn } = recordingSpawn(() => ({ status: 128, stdout: '', stderr: 'fatal: Authentication failed' }))
    let error = null
    try {
      fetchTargetsRepo({ step: targetsRepoStep({ dir, token: TOKEN, exists: existsSync }), token: TOKEN, env: ENV, spawn })
    } catch (caught) {
      error = caught
    }
    assert.ok(error instanceof StepError)
    assert.ok(!`${error.message}${error.command}${error.output}`.includes(TOKEN))
    assert.deepEqual(readdirSync(join(TMP, 'failed')), [])
  })

  test('the update: a fast-forward of the folder that is there, run for real', () => {
    const origin = join(TMP, 'origin')
    mkdirSync(origin)
    git(origin, 'init', '-q', '-b', 'main')
    writeFileSync(join(origin, 'kettle.bundle'), 'one\n')
    git(origin, 'add', '-A')
    git(origin, 'commit', '-q', '-m', 'one')
    const dir = join(TMP, 'local-targets')
    git(TMP, 'clone', '-q', origin, dir)
    writeFileSync(join(origin, 'kettle.bundle'), 'two\n')
    git(origin, 'commit', '-q', '-am', 'two')
    const { spawn, calls } = recordingSpawn()
    fetchTargetsRepo({ step: targetsRepoStep({ dir, token: TOKEN, exists: existsSync }), token: TOKEN, env: ENV, spawn })
    assert.deepEqual(calls[0].args, ['-C', dir, 'pull', '--ff-only', '--quiet'])
    assert.equal(readFileSync(join(dir, 'kettle.bundle'), 'utf8'), 'two\n')
    assert.ok(!readFileSync(join(dir, '.git', 'config'), 'utf8').includes('extraHeader'), 'nothing is written to its config')
  })

  test('no token: the step refuses before any call', () => {
    const { spawn, calls } = recordingSpawn()
    assert.throws(() => fetchTargetsRepo({ step: { dir: '/t', update: false }, token: null, env: ENV, spawn }), /CHRONOMETER_TARGETS_TOKEN is not set/)
    assert.equal(calls.length, 0)
  })
})
