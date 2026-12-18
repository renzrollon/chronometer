// lib/setup-steps.mjs: the login environment, the checked downloads, the npm tools and the profile,
// with recorded spawn calls, fixture bytes through `fetch` and a temporary home.
// Spec: guided-setup. Design: D14, D16, D22, section 4.

import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { BLOCK_OPEN, nodeArchive, platformOf, profileBlock, uvArchive } from '../lib/setup-plan.mjs'
import { BASE_PATH, StepError, childEnv, installNode, installNpmTools, installUv, parseEnv, readLoginEnv, runCommand, writeProfile } from '../lib/setup-steps.mjs'
import { archiveOf, fixtureFetch, loginShell, recordingSpawn, sha256, treeOf, write } from './fixtures/setup-world.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-setup-steps-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const newHome = () => mkdtempSync(join(TMP, 'home-'))
const zsh = path => path === '/bin/zsh'
const SECRET = 'sk-ant-oat01-SETUP-STEPS-SECRET'
const LINUX = platformOf({ system: 'Linux', machine: 'x86_64' })
const startingEnv = home => ({ HOME: home, USER: 'runner', TERM: 'dumb', PATH: '/somewhere/else:/usr/bin:/bin', CLAUDE_CODE_OAUTH_TOKEN: SECRET, ANTHROPIC_API_KEY: SECRET, KETTLE_REPO: '/k', CHRONOMETER_ROOT: '/r' })
const commandEnv = home => childEnv({ login: { HOME: home, USER: 'runner', TERM: 'dumb', PATH: BASE_PATH } })

/** A failing step as its error. */
async function failure(fn) {
  try {
    await fn()
  } catch (error) {
    assert.ok(error instanceof StepError, error.stack)
    return error
  }
  return assert.fail('the step did not fail')
}

describe('readLoginEnv', () => {
  test('the shell is started with exactly HOME, USER, TERM and the default PATH, and the answer is what it prints', () => {
    const home = newHome()
    write(join(home, '.zprofile'), 'export PATH="$HOME/opt/node/bin:$PATH"\nexport DISABLE_UPDATES=1\nexport CHRONOMETER_DISPOSABLE_RUNNER=1\n')
    const { spawn, calls } = recordingSpawn((call, real, options) => loginShell(call, options, '.zprofile'))
    const read = readLoginEnv({ env: startingEnv(home), home, spawn, exists: zsh })
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].env, { HOME: home, USER: 'runner', TERM: 'dumb', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' })
    assert.equal(calls[0].program, '/bin/zsh')
    assert.deepEqual(calls[0].args, ['-l', '-c', 'exec "$0" "$@"', '/usr/bin/env'])
    assert.ok(calls[0].timeout > 0)
    assert.equal(read.problem, null)
    assert.equal(read.env.PATH, `${home}/opt/node/bin:${BASE_PATH}`)
    assert.equal(read.env.DISABLE_UPDATES, '1')
    assert.equal(read.env.CHRONOMETER_DISPOSABLE_RUNNER, '1')
    for (const name of ['KETTLE_REPO', 'CHRONOMETER_ROOT', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) assert.ok(!(name in read.env), name)
  })

  test('with no login shell the answer is the base, and nothing is started', () => {
    const home = newHome()
    const { spawn, calls } = recordingSpawn()
    const read = readLoginEnv({ env: startingEnv(home), home, spawn, exists: () => false })
    assert.deepEqual(read, { env: { HOME: home, USER: 'runner', TERM: 'dumb', PATH: BASE_PATH }, problem: null })
    assert.equal(calls.length, 0)
  })

  test('a shell that fails or hangs is a problem with the reason, not an empty environment', () => {
    const home = newHome()
    const broken = readLoginEnv({ env: startingEnv(home), home, spawn: () => ({ status: 3, stdout: '', stderr: 'boom' }), exists: zsh })
    assert.match(broken.problem, /\/bin\/zsh -l.*exited 3/)
    const hung = readLoginEnv({ env: startingEnv(home), home, spawn: () => ({ status: null, signal: 'SIGKILL', error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }), exists: zsh })
    assert.match(hung.problem, /timed out/)
    assert.equal(hung.env.PATH, BASE_PATH)
  })

  test('a token the profile exports is not carried on, the phase variable included', () => {
    const home = newHome()
    const spawn = () => ({ status: 0, stdout: `PATH=/a\nCLAUDE_CODE_OAUTH_TOKEN=${SECRET}\nANTHROPIC_BASE_URL=x\nOTHER_AUTH=${SECRET}\nKEEP=1\n`, stderr: '' })
    const read = readLoginEnv({ env: startingEnv(home), home, spawn, exists: zsh, authVars: ['OTHER_AUTH'] })
    assert.deepEqual(read.env, { PATH: '/a', KEEP: '1' })
  })

  test('parseEnv keeps values of several lines and drops an exported bash function whole', () => {
    assert.deepEqual(parseEnv('welcome\nA=1\ntwo\nBASH_FUNC_f%%=() {  echo hi\n}\nPATH=/x:/y\nB=a=b\n'), { A: '1\ntwo', PATH: '/x:/y', B: 'a=b' })
  })
})

describe('what a command receives', () => {
  test('the login environment through gradingEnv: no token, and harness variables only when they are given', () => {
    const login = { HOME: '/h', USER: 'u', TERM: 'dumb', PATH: '/p', CLAUDE_CODE_OAUTH_TOKEN: SECRET, KETTLE_REPO: '/login' }
    const plain = childEnv({ login })
    assert.equal(plain.PATH, '/p')
    for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'KETTLE_REPO', 'CHRONOMETER_ROOT']) assert.ok(!(name in plain), name)
    const harness = childEnv({ login, authVars: ['PHASE_AUTH'], runEnv: { KETTLE_REPO: '/k', CHRONOMETER_ROOT: '/r', PHASE_AUTH: SECRET } })
    assert.equal(harness.KETTLE_REPO, '/k')
    assert.equal(harness.CHRONOMETER_ROOT, '/r')
    assert.ok(!JSON.stringify(harness).includes(SECRET))
  })

  test('a command that is not there, exits non-zero or runs out of time gives the reason and the end of its output', () => {
    const env = { PATH: '/usr/bin:/bin' }
    assert.match(runCommand({ spawn: recordingSpawn().spawn, program: 'no-such-program', args: [], env, timeoutMs: 5000 }).reason, /not found on the login PATH/)
    const loud = runCommand({ spawn: recordingSpawn().spawn, program: 'sh', args: ['-c', 'i=0; while [ $i -lt 60 ]; do echo line $i; i=$((i+1)); done; echo last >&2; exit 4'], env, timeoutMs: 5000 })
    assert.equal(loud.reason, 'exited 4')
    assert.ok(loud.output.endsWith('line 59\nlast'))
    assert.ok(!loud.output.includes('line 5\n'))
    assert.match(runCommand({ spawn: recordingSpawn().spawn, program: 'sleep', args: ['5'], env, timeoutMs: 100 }).reason, /timed out/)
  })
})

describe('checked downloads', () => {
  const UV = uvArchive('0.12.24', LINUX)
  const uvBytes = archiveOf(TMP, 'uv-x86_64-unknown-linux-gnu', { uv: ['#!/bin/sh\necho uv 0.12.24\n', 0o755], uvx: ['#!/bin/sh\n', 0o755] })
  const NODE = nodeArchive('26.0.0', LINUX)
  const nodeBytes = archiveOf(TMP, 'node-v26.0.0-linux-x64', { 'bin/node': ['#!/bin/sh\necho v26.0.0\n', 0o755], LICENSE: ['x\n', 0o644] })
  const served = (archive, bytes, list = `${sha256(bytes)}  ${archive.file}\n`) => ({ [archive.url]: bytes, [archive.listUrl]: list })
  const uv = (home, { fetch, spawn }) => installUv({ version: '0.12.24', home, platform: LINUX, fetch, spawn, env: commandEnv(home) })
  const node = (home, { fetch, spawn }) => installNode({ version: '26.0.0', home, platform: LINUX, fetch, spawn, env: commandEnv(home) })

  test('A list with no line for the file: the step stops, names the archive, and uv is not there', async () => {
    const home = newHome()
    const { fetch } = fixtureFetch(served(UV, uvBytes, `${'0'.repeat(64)}  other.tar.gz\n`))
    const { spawn, calls } = recordingSpawn()
    const error = await failure(() => uv(home, { fetch, spawn }))
    assert.ok(error.message.includes(UV.file), error.message)
    assert.equal(calls.length, 0, 'tar was never started')
    assert.equal(existsSync(join(home, '.local', 'bin', 'uv')), false)
    assert.deepEqual(readdirSync(join(home, '.local')), [], 'the download is gone')
  })

  test('a sum that does not match, and a download that fails, unpack nothing', async () => {
    const home = newHome()
    const wrong = recordingSpawn()
    const error = await failure(() => node(home, { fetch: fixtureFetch(served(NODE, nodeBytes, `${'0'.repeat(64)}  ${NODE.file}\n`)).fetch, spawn: wrong.spawn }))
    assert.match(error.message, /the published one is 0{64}/)
    const missing = await failure(() => node(home, { fetch: fixtureFetch({}).fetch, spawn: wrong.spawn }))
    assert.match(missing.message, /HTTP 404/)
    assert.ok(missing.command.includes(NODE.url))
    assert.equal(wrong.calls.length, 0)
    assert.deepEqual(readdirSync(join(home, 'opt')), [])
  })

  test('A tool at another version: the pinned uv is installed in its place', async () => {
    const home = newHome()
    write(join(home, '.local', 'bin', 'uv'), '#!/bin/sh\necho uv 0.1.0\n', 0o755)
    write(join(home, '.local', 'bin', 'mine'), 'mine\n')
    const { spawn, calls } = recordingSpawn()
    await uv(home, { fetch: fixtureFetch(served(UV, uvBytes, `${sha256(uvBytes)} *${UV.file}\n`)).fetch, spawn })
    const said = runCommand({ spawn, program: join(home, '.local', 'bin', 'uv'), args: ['--version'], env: commandEnv(home), timeoutMs: 5000 })
    assert.equal(said.output, 'uv 0.12.24')
    assert.deepEqual(readdirSync(join(home, '.local', 'bin')).sort(), ['mine', 'uv', 'uvx'])
    assert.deepEqual(readdirSync(join(home, '.local')), ['bin'])
    assert.equal(calls[0].program, 'tar')
    assert.ok(calls[0].timeout > 0)
  })

  test('Node 26.0.0 is unpacked under ~/opt/node26, and a folder that exists is never replaced', async () => {
    const home = newHome()
    const { fetch, urls } = fixtureFetch(served(NODE, nodeBytes))
    const { spawn } = recordingSpawn()
    await node(home, { fetch, spawn })
    assert.deepEqual(urls, [`GET ${NODE.url}`, `GET ${NODE.listUrl}`])
    assert.equal(readFileSync(join(home, 'opt', 'node26', 'bin', 'node'), 'utf8'), '#!/bin/sh\necho v26.0.0\n')
    assert.deepEqual(readdirSync(join(home, 'opt')), ['node26'])
    assert.equal(statSync(join(home, 'opt', 'node26')).mode, statSync(join(home, 'opt')).mode, 'the mode of any new folder, not that of mkdtemp')
    const before = treeOf(home)
    assert.match((await failure(() => node(home, { fetch, spawn }))).message, /never replaced/)
    assert.equal(urls.length, 2, 'nothing more was downloaded')
    assert.deepEqual(treeOf(home), before)
  })

  test('An unpack that fails part-way leaves no uv, names tar and leaves no folder behind', async () => {
    const home = newHome()
    const { spawn } = recordingSpawn(call => {
      const dir = call.args[call.args.indexOf('-C') + 1]
      writeFileSync(join(dir, 'uv'), 'half')
      return { status: 2, stdout: '', stderr: 'tar: Unexpected EOF in archive' }
    })
    const error = await failure(() => uv(home, { fetch: fixtureFetch(served(UV, uvBytes)).fetch, spawn }))
    assert.equal(error.message, 'exited 2')
    assert.match(error.command, /^tar /)
    assert.ok(error.output.endsWith('Unexpected EOF in archive'))
    assert.equal(existsSync(join(home, '.local', 'bin', 'uv')), false)
    assert.deepEqual(readdirSync(join(home, '.local')), [])
  })

  test('A token in the environment stays there: tar gets no token, root or checkout variable', async () => {
    const home = newHome()
    const { spawn, calls } = recordingSpawn()
    const login = readLoginEnv({ env: startingEnv(home), home, spawn: () => ({ status: 0, stdout: `HOME=${home}\nPATH=${BASE_PATH}\nCLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n` }), exists: zsh }).env
    await installUv({ version: '0.12.24', home, platform: LINUX, fetch: fixtureFetch(served(UV, uvBytes)).fetch, spawn, env: childEnv({ login }) })
    assert.ok(calls.length > 0)
    for (const call of calls) {
      for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'KETTLE_REPO', 'CHRONOMETER_ROOT']) assert.ok(!(name in call.env), name)
    }
  })

  test('a system with no archive is named', async () => {
    const error = await failure(() => installNode({ version: '26.0.0', home: newHome(), platform: null, fetch: null, spawn: null, env: {} }))
    assert.match(error.message, /macOS or Linux/)
  })
})

describe('the npm tools', () => {
  const packages = ['@anthropic-ai/claude-code@2.1.337', 'eslint@10.12.0']

  test("npm's configuration is untouched: one install with the prefix on the command line", () => {
    const home = newHome()
    const { spawn, calls } = recordingSpawn(() => ({ status: 0, stdout: '', stderr: '' }))
    installNpmTools({ packages, home, spawn, env: commandEnv(home) })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].program, 'npm')
    assert.deepEqual(calls[0].args, ['install', '--global', '--prefix', join(home, '.npm-global'), ...packages])
    assert.ok(calls[0].timeout > 0)
    assert.equal(existsSync(join(home, '.npmrc')), false)
  })

  test('the lint packages go in the one install, under the prefix of the other tools, each at the pin it was given', () => {
    const home = newHome()
    const { spawn, calls } = recordingSpawn(() => ({ status: 0, stdout: '', stderr: '' }))
    const lint = ['eslint-plugin-sonarjs@4.2.3', '@typescript-eslint/parser@8.76.0', 'typescript@6.0.3']
    installNpmTools({ packages: [...packages, ...lint], home, spawn, env: commandEnv(home) })
    assert.equal(calls.length, 1, 'one command')
    assert.deepEqual(calls[0].args, ['install', '--global', '--prefix', join(home, '.npm-global'), ...packages, ...lint])
  })

  test('npm gets no checkout variable, no harness root and no token', () => {
    const home = newHome()
    const { spawn, calls } = recordingSpawn(() => ({ status: 0, stdout: '', stderr: '' }))
    installNpmTools({ packages, home, spawn, env: childEnv({ login: startingEnv(home) }) })
    for (const name of ['KETTLE_REPO', 'CHRONOMETER_ROOT', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) assert.ok(!(name in calls[0].env), name)
  })

  test('a failing install is a StepError that carries the command and ends with the output of npm', async () => {
    const home = newHome()
    const error = await failure(() => installNpmTools({ packages, home, spawn: () => ({ status: 1, stdout: 'some', stderr: 'npm error code E404' }), env: commandEnv(home) }))
    assert.match(error.command, /^npm install --global --prefix /)
    assert.ok(error.output.endsWith('npm error code E404'))
  })
})

describe('the profile', () => {
  const block = profileBlock()

  test('a second write changes nothing, and the lines of the person stay in place', () => {
    const home = newHome()
    write(join(home, '.zprofile'), "# mine\nalias ll='ls -l'\n")
    assert.deepEqual(writeProfile({ home, file: '.zprofile', block }), ['.zprofile'])
    const first = readFileSync(join(home, '.zprofile'), 'utf8')
    assert.ok(first.startsWith("# mine\nalias ll='ls -l'\n"))
    assert.deepEqual(writeProfile({ home, file: '.zprofile', block }), [])
    assert.equal(readFileSync(join(home, '.zprofile'), 'utf8'), first)
  })

  for (const [title, file] of [['bash with a bash profile', '.bash_profile'], ['bash with a bash login file only', '.bash_login']]) {
    test(`${title}: the block goes to ~/.profile and ~/${file} gains one line that sources it`, () => {
      const home = newHome()
      write(join(home, file), 'export A=1\n')
      assert.deepEqual(writeProfile({ home, file: '.profile', sourceFrom: file, block }), ['.profile', file])
      assert.equal(readFileSync(join(home, '.profile'), 'utf8'), `${block}\n`)
      assert.equal(readFileSync(join(home, file), 'utf8'), 'export A=1\n. ~/.profile\n')
      assert.deepEqual(writeProfile({ home, file: '.profile', sourceFrom: file, block }), [])
    })
  }

  test('half a block: the step stops, names the file, and writes neither file', async () => {
    const home = newHome()
    const half = `alias a=1\n${BLOCK_OPEN}\nexport X=1\n`
    write(join(home, '.profile'), half)
    write(join(home, '.bash_profile'), 'export A=1\n')
    const error = await failure(() => writeProfile({ home, file: '.profile', sourceFrom: '.bash_profile', block }))
    assert.match(error.message, /~\/\.profile has the opening marker line/)
    assert.equal(readFileSync(join(home, '.profile'), 'utf8'), half)
    assert.equal(readFileSync(join(home, '.bash_profile'), 'utf8'), 'export A=1\n')
  })

  test('A write that fails: the profile is as it was, and no temporary file is left', { skip: process.geteuid?.() === 0 && 'root writes into a read-only folder' }, () => {
    const home = newHome()
    write(join(home, '.zprofile'), 'alias a=1\n')
    chmodSync(home, 0o555)
    try {
      assert.throws(() => writeProfile({ home, file: '.zprofile', block }), /EACCES/)
      assert.equal(readFileSync(join(home, '.zprofile'), 'utf8'), 'alias a=1\n')
      assert.deepEqual(readdirSync(home), ['.zprofile'])
    } finally {
      chmodSync(home, 0o755)
    }
  })

  test('a profile that is a link stays one, and the file it leads to keeps its mode', () => {
    const home = newHome()
    const kept = join(home, 'dotfiles', 'zprofile')
    write(kept, 'alias a=1\n', 0o600)
    symlinkSync(join('dotfiles', 'zprofile'), join(home, '.zprofile'))
    assert.deepEqual(writeProfile({ home, file: '.zprofile', block }), ['.zprofile'])
    assert.ok(lstatSync(join(home, '.zprofile')).isSymbolicLink())
    assert.equal(readFileSync(kept, 'utf8'), `alias a=1\n\n${block}\n`)
    assert.equal(statSync(kept).mode & 0o777, 0o600)
    assert.deepEqual(readdirSync(join(home, 'dotfiles')), ['zprofile'])
  })

  test('a profile that cannot be read is an error, never an empty file', () => {
    const home = newHome()
    mkdirSync(join(home, '.zprofile'))
    assert.throws(() => writeProfile({ home, file: '.zprofile', block }), /EISDIR/)
  })
})
