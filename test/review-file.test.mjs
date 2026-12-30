// review.json (answer-review: Each reply is stored when its call returns; A write replaces only its
// own pass). The names this file fixes for lib/review-file.mjs:
//
//   REVIEW_SCHEMA, REVIEW_STATUSES
//   readReviewFile(dir)                  the parsed `<dir>/review.json`, or null when absent or unusable
//   reviewFileProblem(dir)               null when usable or absent, else `review.json unreadable: <why>`
//   writeReviewPass(dir, pass, record)   puts `record` at `passes[String(pass)]`; throws on an unusable file

import assert from 'node:assert/strict'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { REVIEW_SCHEMA, REVIEW_STATUSES, readReviewFile, reviewFileProblem, writeReviewPass } from '../lib/review-file.mjs'

const root = mkdtempSync(join(tmpdir(), 'review-file-'))
after(() => rmSync(root, { recursive: true, force: true }))

let counter = 0
const runDir = () => {
  counter += 1
  const dir = join(root, `run-${counter}`)
  mkdirSync(dir)
  return dir
}
const textOf = dir => readFileSync(join(dir, 'review.json'), 'utf8')
const record = tag => ({
  checklist: { sha256: tag },
  calls: { review: { status: 'ok', nonce: tag, model: 'm', costUsd: 1, raw: tag } },
  items: [{ id: 'C1', verdict: 'met' }],
  problems: []
})

test('the schema is chronometer.review/1 and there are six statuses', () => {
  assert.equal(REVIEW_SCHEMA, 'chronometer.review/1')
  assert.deepEqual([...REVIEW_STATUSES].sort(), ['dropped', 'not-shown', 'read-only', 'refuted', 'shown', 'undecided'])
})

test('a directory without a file reads as absent, and the first write makes one', () => {
  const dir = runDir()
  assert.equal(readReviewFile(dir), null)
  assert.equal(reviewFileProblem(dir), null)
  writeReviewPass(dir, 1, record('a'))
  assert.deepEqual(JSON.parse(textOf(dir)), { schema: REVIEW_SCHEMA, passes: { 1: record('a') } })
  assert.deepEqual(readReviewFile(dir), JSON.parse(textOf(dir)))
  assert.equal(reviewFileProblem(dir), null)
})

test('a write is a whole new file that takes the old one\'s place, with nothing left beside it', () => {
  const dir = runDir()
  writeReviewPass(dir, 1, record('a'))
  const before = textOf(dir)
  const kept = join(root, `kept-${counter}.json`)
  linkSync(join(dir, 'review.json'), kept)
  writeReviewPass(dir, 1, record('b'))
  assert.equal(readFileSync(kept, 'utf8'), before, 'the old file was written in place')
  assert.deepEqual(readReviewFile(dir).passes['1'], record('b'))
  assert.deepEqual(readdirSync(dir), ['review.json'])
})

test('a write that fails leaves the old file', { skip: process.getuid?.() === 0 && 'root writes into a read-only directory' }, () => {
  const dir = runDir()
  writeReviewPass(dir, 1, record('a'))
  const before = textOf(dir)
  // The file stays writable, so only a writer that needs a new file in the directory fails here.
  chmodSync(dir, 0o500)
  try {
    assert.throws(() => writeReviewPass(dir, 1, record('b')))
  } finally {
    chmodSync(dir, 0o700)
  }
  assert.equal(textOf(dir), before)
})

for (const [label, body, why] of [
  ['not JSON', '{"schema":"chronometer.review/1",', /not JSON/],
  ['of another schema', JSON.stringify({ schema: 'chronometer.review/2', passes: {} }), /chronometer\.review\/2/],
  ['not an object', '[1]', /object/]
]) {
  test(`a file that is ${label} reads as a problem with its reason and is not overwritten`, () => {
    const dir = runDir()
    writeFileSync(join(dir, 'review.json'), body)
    assert.equal(readReviewFile(dir), null)
    const problem = reviewFileProblem(dir)
    assert.match(problem, /^review\.json unreadable: /)
    assert.match(problem, why)
    assert.throws(() => writeReviewPass(dir, 1, record('a')), why)
    assert.equal(textOf(dir), body)
    assert.deepEqual(readdirSync(dir), ['review.json'])
  })
}

test('two passes are kept side by side, and writing pass 2 leaves pass 1 as it was', () => {
  const dir = runDir()
  writeReviewPass(dir, 1, record('a'))
  writeReviewPass(dir, 2, record('b'))
  assert.deepEqual(readReviewFile(dir).passes, { 1: record('a'), 2: record('b') })
  writeReviewPass(dir, 2, record('c'))
  assert.deepEqual(readReviewFile(dir).passes, { 1: record('a'), 2: record('c') })
})

// answer-review: Two passes at the same time
test('two writers that each read the file before the other wrote keep both passes', () => {
  const dir = runDir()
  writeReviewPass(dir, 3, record('earlier'))
  const first = readReviewFile(dir)
  const second = readReviewFile(dir)
  writeReviewPass(dir, 2, record('second'))
  writeReviewPass(dir, 1, record('first'))
  assert.deepEqual(first, second)
  assert.deepEqual(readReviewFile(dir).passes, { 1: record('first'), 2: record('second'), 3: record('earlier') })
})
