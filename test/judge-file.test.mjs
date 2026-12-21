// Task 2.3 of measure-code-quality: the judge file reader (judged-grading "Judge file schema 2").

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { JUDGE_SCHEMA, JUDGE_SCHEMA_1, judgeFileProblem, readJudgeFile } from '../lib/judge-file.mjs'
import { DIMENSIONS } from '../judge/rubric.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-judge-file-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

let counter = 0
function dirWith(text) {
  const dir = join(TMP, `run${counter++}`)
  mkdirSync(dir, { recursive: true })
  if (text !== null) writeFileSync(join(dir, 'judge.json'), typeof text === 'string' ? text : JSON.stringify(text))
  return dir
}

describe('Judge file reader', () => {
  it('names schema 2 and the earlier schema', () => {
    assert.equal(JUDGE_SCHEMA, 'chronometer.judge/2')
    assert.equal(JUDGE_SCHEMA_1, 'chronometer.judge/1')
  })

  it('reads a schema 2 file', () => {
    const file = { schema: JUDGE_SCHEMA, runId: 'T1-vibe-1', absolute: { scores: { design: 7 } } }
    const dir = dirWith(file)
    assert.deepEqual(readJudgeFile(dir), file)
    assert.equal(judgeFileProblem(dir), null)
  })

  it('reads a schema 1 file, which holds no design score', () => {
    const scores = Object.fromEntries(DIMENSIONS.filter(d => d !== 'design').map(d => [d, 6]))
    const file = { schema: JUDGE_SCHEMA_1, runId: 'T1-vibe-1', absolute: { scores } }
    const dir = dirWith(file)
    const read = readJudgeFile(dir)
    assert.deepEqual(read, file)
    assert.equal('design' in read.absolute.scores, false)
    assert.equal(judgeFileProblem(dir), null)
  })

  it('does not use a file of an unknown schema, and says which', () => {
    const dir = dirWith({ schema: 'chronometer.judge/3' })
    assert.equal(readJudgeFile(dir), null)
    assert.match(judgeFileProblem(dir), /chronometer\.judge\/3/)
    const none = dirWith({ runId: 'x' })
    assert.equal(readJudgeFile(none), null)
    assert.match(judgeFileProblem(none), /schema missing/)
  })

  it('does not use a file that is not JSON', () => {
    const dir = dirWith('{ not json')
    assert.equal(readJudgeFile(dir), null)
    assert.match(judgeFileProblem(dir), /not JSON/)
  })

  it('does not use a JSON value that is not an object', () => {
    const dir = dirWith('[1, 2]')
    assert.equal(readJudgeFile(dir), null)
    assert.match(judgeFileProblem(dir), /not a JSON object/)
  })

  it('has no file: null, and no problem to report', () => {
    const dir = dirWith(null)
    assert.equal(readJudgeFile(dir), null)
    assert.equal(judgeFileProblem(dir), null)
    assert.equal(readJudgeFile(undefined), null)
    assert.equal(readJudgeFile(join(TMP, 'missing')), null)
  })
})
