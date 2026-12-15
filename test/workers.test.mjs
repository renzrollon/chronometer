// A target's `workers` cap reaches every command that runs its tests (README "Commands"): the
// adapter-built command as a flag (hidden and pass-to-pass through runTargetTests), and the arm's own
// `scripts.test` through the environment only (own-suite), its command unchanged.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runTargetTests } from '../graders/hidden.mjs'
import { gradeOwnSuite } from '../graders/own-suite.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-workers-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const ARGV_LOG = join(TMP, 'argv.json')

/** A checkout with a stub vitest entry that records its argv and writes one passing test. */
function checkout(name, { workers } = {}) {
  const dir = join(TMP, name)
  const vitest = join(dir, 'app', 'node_modules', 'vitest')
  mkdirSync(vitest, { recursive: true })
  mkdirSync(join(dir, 'app', 'test'), { recursive: true })
  writeFileSync(join(dir, 'app', 'test', 'a.test.ts'), '')
  writeFileSync(join(vitest, 'package.json'), JSON.stringify({ name: 'vitest', version: '5.0.3', bin: { vitest: './vitest.mjs' } }))
  writeFileSync(join(vitest, 'vitest.mjs'), [
    "import { writeFileSync } from 'node:fs'",
    "import { resolve } from 'node:path'",
    'const args = process.argv.slice(2)',
    `writeFileSync(${JSON.stringify(ARGV_LOG)}, JSON.stringify(args))`,
    "const out = args.find(a => a.startsWith('--outputFile='))?.slice('--outputFile='.length)",
    "const files = args.filter(a => !a.startsWith('-') && a !== 'run')",
    "writeFileSync(out, JSON.stringify({ testResults: files.map(f => ({ name: resolve(f), status: 'passed', assertionResults: [{ status: 'passed', fullName: 'works' }] })) }))"
  ].join('\n'))
  const target = { name: 'fixt', runner: 'vitest', projectDir: 'app', install: { dir: 'app/node_modules' }, ...(workers === undefined ? {} : { workers }) }
  return { dir, target }
}

describe('a declared workers cap', () => {
  it('reaches the hidden and pass-to-pass command as --maxWorkers', () => {
    const { dir, target } = checkout('hidden', { workers: 2 })
    const run = runTargetTests({ target, dir, files: ['app/test/a.test.ts'], parentEnv: { PATH: process.env.PATH, HOME: TMP } })
    assert.equal(run.tests.length, 1)
    assert.ok(JSON.parse(readFileSync(ARGV_LOG, 'utf8')).includes('--maxWorkers=2'))
  })

  it('leaves the command uncapped when the target declares none', () => {
    const { dir, target } = checkout('uncapped')
    runTargetTests({ target, dir, files: ['app/test/a.test.ts'], parentEnv: { PATH: process.env.PATH, HOME: TMP } })
    assert.ok(!JSON.parse(readFileSync(ARGV_LOG, 'utf8')).some(a => a.startsWith('--maxWorkers')))
  })

  it('reaches the arm\'s own scripts.test as VITEST_MAX_WORKERS, the command unchanged', () => {
    for (const [workers, expected] of [[2, '2'], [undefined, 'unset']]) {
      const { dir, target } = checkout(`own-${expected}`, { workers })
      const command = 'node -e "process.stdout.write(process.env.VITEST_MAX_WORKERS ?? \'unset\'); process.exit(process.env.VITEST_MAX_WORKERS === \'2\' ? 0 : 1)"'
      writeFileSync(join(dir, 'app', 'package.json'), JSON.stringify({ scripts: { test: command } }))
      const result = gradeOwnSuite({ dir, base: 'x', target, diff: [], parentEnv: { PATH: process.env.PATH, HOME: TMP, CHRONOMETER_DISPOSABLE_RUNNER: '1' } })
      assert.equal(result.command, command)
      assert.equal(result.status, expected === '2' ? 'pass' : 'fail', `${expected}: ${result.detail}`)
    }
  })
})
