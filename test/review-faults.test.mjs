// The frozen list of faults found in review (change decide-on-quality, eval-report: "Faults found in
// review come from a frozen list"; design D7). Each test writes the three files of the folder.

import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { REVIEW_FAULTS_SCHEMA, readReviewFaults } from '../lib/review-faults.mjs'

const roots = []
afterEach(() => {
  while (roots.length) rmSync(roots.pop(), { recursive: true, force: true })
})

const hashOf = text => createHash('sha256').update(text).digest('hex')
/** What `shasum -a 256 faults.json key.json` writes. */
const shasum = (list, key) => `${hashOf(list)}  faults.json\n${hashOf(key)}  key.json\n`

const COUNTS = { a1: 2, b2: 0, c3: 5 }
const PLANTED = { bugs: 6, found: 4 }
const KEY = {
  a1: { phase: 'p', runId: 'griddle-8-openspec-1' },
  b2: { phase: 'p-control', runId: 'griddle-8-openspec-1' },
  c3: { planted: true }
}
/** The runs that have a row, in the phase and in its control. */
const RUNS = { p: ['griddle-8-openspec-1', 'griddle-8-vibe-1'], 'p-control': ['griddle-8-openspec-1'] }

const asText = value => (typeof value === 'string' || value === null ? value : JSON.stringify(value))

/** The folder as it stands when the review is done. A file given as null is left out. */
function folder({ answers = COUNTS, planted = PLANTED, list = { schema: REVIEW_FAULTS_SCHEMA, answers, planted }, key = KEY, hash } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'review-faults-'))
  roots.push(root)
  const dir = join(root, 'review-faults')
  mkdirSync(dir)
  const [listText, keyText] = [asText(list), asText(key)]
  for (const [name, text] of [['faults.json', listText], ['faults.sha256', hash === undefined ? shasum(listText ?? '', keyText ?? '') : hash], ['key.json', keyText]]) {
    if (text !== null) writeFileSync(join(dir, name), text)
  }
  return dir
}

const refusal = options => {
  try {
    readReviewFaults(folder(options), RUNS)
  } catch (error) {
    return error.message
  }
  return assert.fail('the list is refused')
}

describe('readReviewFaults', () => {
  it('gives each run its count, with both hashes and the planted bugs', () => {
    const list = JSON.stringify({ schema: REVIEW_FAULTS_SCHEMA, frozenOn: '2027-01-20', answers: COUNTS, planted: PLANTED }, null, 2)
    assert.deepEqual(readReviewFaults(folder({ list }), RUNS), {
      sha256: { list: hashOf(list), key: hashOf(JSON.stringify(KEY)) },
      planted: PLANTED,
      counts: { p: { 'griddle-8-openspec-1': 2 }, 'p-control': { 'griddle-8-openspec-1': 0 } }
    })
  })

  it('is null without the folder', () => {
    assert.equal(readReviewFaults(join(folder(), 'nowhere'), RUNS), null)
  })

  it('A list that was changed after it was frozen', () => {
    const list = answers => JSON.stringify({ schema: REVIEW_FAULTS_SCHEMA, answers, planted: PLANTED })
    const [frozen, changed] = [list(COUNTS), list({ ...COUNTS, a1: 1 })]
    const message = refusal({ list: changed, hash: shasum(frozen, JSON.stringify(KEY)) })
    assert.match(message, /faults\.json was changed after it was frozen/)
    assert.ok(message.includes(hashOf(frozen)) && message.includes(hashOf(changed)), message)
  })

  it('A key that was changed after it was frozen', () => {
    const swapped = JSON.stringify({ ...KEY, a1: KEY.b2, b2: KEY.a1 })
    const list = JSON.stringify({ schema: REVIEW_FAULTS_SCHEMA, answers: COUNTS, planted: PLANTED })
    const message = refusal({ list, key: swapped, hash: shasum(list, JSON.stringify(KEY)) })
    assert.match(message, /key\.json was changed after it was frozen/)
    assert.ok(message.includes(hashOf(swapped)) && message.includes(hashOf(JSON.stringify(KEY))), message)
  })

  it('checks both hashes before it reads anything from the key', () => {
    const list = JSON.stringify({ schema: REVIEW_FAULTS_SCHEMA, answers: COUNTS, planted: PLANTED })
    assert.match(refusal({ list, key: 'no JSON', hash: shasum('other', 'no JSON') }), /faults\.json was changed/)
    assert.match(refusal({ list, key: 'no JSON', hash: shasum(list, 'other') }), /key\.json was changed/)
  })

  it('refuses a file of hashes that does not hold one of each file', () => {
    const [one, two] = shasum('a', 'b').split('\n')
    for (const [hash, message] of [
      [`${one}\n`, /faults\.sha256 must hold one hash of faults\.json and one of key\.json/],
      [`${one}\n${one}\n`, /must hold one hash/],
      [`${one}\n${two}\n${hashOf('c')}  other.json\n`, /must hold one hash/],
      [`${hashOf('a')}\n`, /no line of shasum/],
      ['no hash at all', /no line of shasum/]
    ]) assert.match(refusal({ hash }), message, hash)
  })

  it('A phase and its control hold the same run id', () => {
    const { counts } = readReviewFaults(folder(), RUNS)
    assert.deepEqual([counts.p['griddle-8-openspec-1'], counts['p-control']['griddle-8-openspec-1']], [2, 0])
  })

  it('A control answer with planted bugs', () => {
    const { counts } = readReviewFaults(folder(), RUNS)
    assert.deepEqual(Object.values(counts).flatMap(Object.values), [2, 0], 'the 5 of the planted answer is in no count')
  })

  it('refuses a list that does not say how many planted bugs were found', () => {
    for (const planted of [undefined, null, 4, {}, { bugs: 6 }, { found: 1 }, { bugs: 0, found: 0 }, { bugs: 6, found: 7 }, { bugs: 6, found: -1 }, { bugs: 1.5, found: 1 }, { bugs: '6', found: 1 }]) {
      assert.match(refusal({ list: { schema: REVIEW_FAULTS_SCHEMA, answers: COUNTS, planted } }), /faults\.json (does not say under "planted"|holds "planted" with)/, JSON.stringify(planted))
    }
    assert.deepEqual(readReviewFaults(folder({ planted: { bugs: 1, found: 0 } }), RUNS).planted, { bugs: 1, found: 0 })
  })

  it('refuses a count that is not a whole number of at least 0', () => {
    for (const count of [-1, 1.5, '2', null, true]) {
      const message = refusal({ answers: { ...COUNTS, a1: count } })
      assert.match(message, /faults\.json gives "a1" the count /, JSON.stringify(count))
    }
  })

  it('refuses a blind id that stands twice, in either file', () => {
    const list = `{"schema":"${REVIEW_FAULTS_SCHEMA}","answers":{"a1":2,"b2":0,"c3":5,"a1":0},"planted":{"bugs":6,"found":4}}`
    assert.match(refusal({ list }), /faults\.json holds "a1" twice/)
    const key = `{"a1":{"phase":"p","runId":"griddle-8-vibe-1"},${JSON.stringify(KEY).slice(1)}`
    assert.match(refusal({ key }), /key\.json holds "a1" twice/)
    assert.match(refusal({ list: list.replace('"a1":0', '"\\u00611":0') }), /holds "a1" twice/, 'an escape hides nothing')
    assert.match(refusal({ key: '{"a1":{"planted":true},"b2":{"phase":"p","phase":"p-control","runId":"x"},"c3":{}}' }), /key\.json holds "phase" twice/)
  })

  it('takes names that stand in two objects, or as a value, for what they are', () => {
    const list = { schema: REVIEW_FAULTS_SCHEMA, note: ['a1', 'a1', { a1: 'answers: {"a1"' }, { a1: 1 }], answers: COUNTS, planted: PLANTED }
    assert.equal(readReviewFaults(folder({ list }), RUNS).counts.p['griddle-8-openspec-1'], 2)
  })

  it('refuses an answer without a key, and a key without a count', () => {
    const { a1, ...rest } = KEY
    assert.match(refusal({ key: rest }), /key\.json has no entry for "a1"/)
    assert.match(refusal({ key: { ...KEY, d4: { phase: 'p', runId: 'griddle-8-vibe-1' } } }), /key\.json names "d4", which faults\.json does not count/)
    assert.match(refusal({ key: { ...KEY, d4: { planted: true } } }), /"d4"/, 'a planted answer has a count too')
  })

  it('refuses a run that two answers name', () => {
    const message = refusal({ key: { ...KEY, b2: { ...KEY.a1 } } })
    assert.match(message, /names the run griddle-8-openspec-1 of p twice, for "a1", "b2"/)
  })

  it('refuses a key entry that names no run', () => {
    for (const entry of [{}, null, { phase: 'p' }, { runId: 'griddle-8-openspec-1' }]) {
      assert.match(refusal({ key: { ...KEY, a1: entry } }), /key\.json gives "a1" neither/, JSON.stringify(entry))
    }
  })

  it('refuses a key without a control answer, although the list counts planted bugs', () => {
    const { c3, ...counts } = COUNTS
    const { c3: planted, ...key } = KEY
    assert.match(refusal({ answers: counts, key }), /key\.json marks no answer as "planted": true/)
  })

  it('refuses an entry that is a planted answer and a run at once', () => {
    for (const entry of [{ planted: true, ...KEY.a1 }, { planted: true, runId: 'griddle-8-openspec-1' }, { planted: true, phase: 'p' }, { planted: false, ...KEY.a1 }, { planted: 'yes' }]) {
      assert.match(refusal({ key: { ...KEY, a1: entry } }), /key\.json gives "a1" "planted" beside a phase or a run, or not as true/, JSON.stringify(entry))
    }
  })

  it('refuses another phase, and a run without a row in its phase', () => {
    assert.match(refusal({ key: { ...KEY, a1: { phase: 'spec-backed', runId: 'griddle-8-openspec-1' } } }), /gives "a1" the phase "spec-backed", which is not one of "p", "p-control"/)
    // The run has a row in the phase, and none in the control.
    assert.match(refusal({ key: { ...KEY, b2: { phase: 'p-control', runId: 'griddle-8-vibe-1' } } }), /gives "b2" the run "griddle-8-vibe-1" of p-control, which has no row there/)
  })

  it('refuses a folder with a file missing or unreadable, and names the file', () => {
    assert.match(refusal({ list: null }), /faults\.json is missing/)
    assert.match(refusal({ hash: null }), /faults\.sha256 is missing/)
    assert.match(refusal({ key: null }), /key\.json is missing/)
    assert.match(refusal({ list: 'no JSON' }), /faults\.json is not JSON/)
    assert.match(refusal({ list: '[]' }), /faults\.json is not a JSON object/)
    assert.match(refusal({ key: 'no JSON' }), /key\.json is not JSON/)
  })

  it('refuses another schema and a list without answers', () => {
    assert.match(refusal({ list: { schema: 'chronometer.grid/1', answers: COUNTS, planted: PLANTED } }), /schema "chronometer\.grid\/1"/)
    assert.match(refusal({ list: { schema: REVIEW_FAULTS_SCHEMA, planted: PLANTED } }), /holds no answers/)
  })
})
