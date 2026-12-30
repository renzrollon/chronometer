// The review lines of bin/summary.mjs (results-summary: Review lines; A problem's line says why; An
// unusable review file is said to be so; An absent value never prints as null). The stored runs are
// written by hand, so the shape of a pass of `review.json` is fixed here:
//
//   passes.<n> = { checklist: { sha256 },
//                  calls: { review: { status, reason?, nonce, model, costUsd, costReason?, raw }, secondReader? },
//                  items: [{ id, verdict, note? }],
//                  problems: [{ id, claim, item? | basis?, place: { path, line }, status, reason?,
//                               refutation?: { path, line }, probe?: { path, text, result? } }] }

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SUMMARY = join(dirname(dirname(fileURLToPath(import.meta.url))), 'bin', 'summary.mjs')
const scratch = mkdtempSync(join(tmpdir(), 'summary-review-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const RUN_DIR = 'runs/s1/T1/vibe/1'
const ROW = {
  schema: 'chronometer.run/1',
  phase: 'rev-phase',
  task: 'T1',
  arm: 'vibe',
  rep: 1,
  runId: 'T1-vibe-1',
  runDir: RUN_DIR,
  status: 'ok',
  reason: null
}

const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

let counter = 0
/** The lines the summary prints for the one run of a root whose run directory holds `review`. */
function summaryOf(review) {
  counter += 1
  const root = join(scratch, `root-${counter}`)
  mkdirSync(join(root, RUN_DIR), { recursive: true })
  put(join(root, 'results', 'runs.jsonl'), `${JSON.stringify(ROW)}\n`)
  if (review !== undefined) put(join(root, RUN_DIR, 'review.json'), typeof review === 'string' ? review : JSON.stringify(review))
  const run = spawnSync(process.execPath, [SUMMARY, 'rev-phase'], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: root, CHRONOMETER_ROOT: root },
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000
  })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout.split('\n').filter(line => line !== '')
}

const call = (extra = {}) => ({ status: 'ok', nonce: 'n', model: 'm', costUsd: 1.25, raw: 'r', ...extra })
const items = (...verdicts) => verdicts.map((verdict, i) => ({ id: `C${i + 1}`, verdict }))
const problem = (id, status, extra = {}) => ({ id, status, claim: `claim of ${id}`, item: 'C1', place: { path: `src/${id}.mjs`, line: 12 }, ...extra })
const pass = (extra = {}) => ({ checklist: { sha256: 'a'.repeat(64) }, calls: { review: call(), secondReader: call({ costUsd: 0.5 }) }, items: items('met'), problems: [], ...extra })
const file = (...passes) => ({ schema: 'chronometer.review/1', passes: Object.fromEntries(passes.map((entry, i) => [String(i + 1), entry])) })

/** `<n> <word>` or `<word> <n>`, where `word` is not the tail of a longer one (`met` in `unmet`). */
const counted = (word, n) => new RegExp(`(?<![\\w.$-])${n} ${word}(?![\\w-])|(?<![\\w-])${word}:? ${n}(?![\\w.])`)
const oneLine = (lines, part) => {
  const found = lines.filter(line => line.includes(part))
  assert.equal(found.length, 1, `one line with ${part} in:\n${lines.join('\n')}`)
  return found[0]
}
const passLine = lines => {
  const found = lines.filter(line => /(?<![\w-])unmet(?![\w-])/.test(line))
  assert.equal(found.length, 1, `one line of counts in:\n${lines.join('\n')}`)
  return found[0]
}

// The guard: the five lines of a run as they print today.
test('a run that was never reviewed prints as before', () => {
  assert.deepEqual(summaryOf(undefined), [
    'T1-vibe-1: ok',
    '  outcome: hidden tests unobserved; criteria unobserved',
    '  process: cost unobserved, wall unobserved, steps unobserved (the row records no steps), gate resumes unobserved, permission denials unobserved',
    '  quality: not measured (the row was graded before the measures existed, and no regrade stands beside it (the row holds no quality field and grades.json holds no regrade of this measure))',
    '  judge: not judged (ok)'
  ])
})

test('a reviewed run prints its counts and cost, then the problems a reader must look at', () => {
  const lines = summaryOf(file(pass({
    items: items('met', 'met', 'met', 'met', 'met', 'met', 'unmet', 'unclear'),
    problems: [
      problem('P1', 'shown'),
      problem('P2', 'refuted', { reason: 'the guard is there', refutation: { path: 'src/guard.mjs', line: 4 } }),
      problem('P3', 'read-only', { reason: 'two copies of one rule', item: undefined, basis: { kind: 'request', quote: 'q' } }),
      problem('P4', 'not-shown'),
      problem('P5', 'dropped', { reason: 'outside the change' })
    ]
  })))
  const counts = passLine(lines)
  for (const [word, n] of [['met', 6], ['unmet', 1], ['unclear', 1], ['shown', 1], ['refuted', 1], ['read-only', 1], ['not-shown', 1], ['dropped', 1]]) {
    assert.match(counts, counted(word, n))
  }
  assert.match(counts, /\$1\.75/)
  for (const [id, status, source] of [['P1', 'shown', 'C1'], ['P2', 'refuted', 'C1'], ['P3', 'read-only', 'request']]) {
    const line = oneLine(lines, `claim of ${id}`)
    for (const part of [id, status, source, `src/${id}.mjs:12`]) assert.ok(line.includes(part), `${part} in: ${line}`)
  }
  assert.ok(!lines.some(line => line.includes('claim of P4') || line.includes('claim of P5')), lines.join('\n'))
})

test('a refuted problem shows the second reader\'s reason and place', () => {
  const lines = summaryOf(file(pass({ problems: [problem('P1', 'refuted', { reason: 'line 40 checks it', refutation: { path: 'src/menu.mjs', line: 40 } })] })))
  const line = oneLine(lines, 'claim of P1')
  assert.match(line, /line 40 checks it/)
  assert.match(line, /src\/menu\.mjs:40/)
})

test('a problem that waits for its probe says undecided and why', () => {
  const lines = summaryOf(file(pass({ problems: [problem('P1', 'undecided', { reason: 'the probe was not run', probe: { path: 'test/probe-p1.test.mjs', text: 't' } })] })))
  const line = oneLine(lines, 'claim of P1')
  assert.match(line, /undecided/)
  assert.match(line, /the probe was not run/)
})

test('two passes print their counts and problems under their numbers', () => {
  const lines = summaryOf(file(
    pass({ items: items('met', 'unmet'), problems: [problem('P1', 'shown')] }),
    pass({ items: items('unclear', 'unclear', 'unmet'), problems: [problem('P2', 'shown')] })
  ))
  const at = pattern => lines.findIndex(line => pattern.test(line))
  const first = at(/pass 1(?!\d).*unmet/)
  const second = at(/pass 2(?!\d).*unmet/)
  assert.ok(first >= 0 && second > first, lines.join('\n'))
  assert.match(lines[first], counted('met', 1))
  assert.match(lines[second], counted('unclear', 2))
  const one = at(/claim of P1/)
  const two = at(/claim of P2/)
  assert.ok(first < one && one < second && second < two, lines.join('\n'))
})

test('a review call that gave no reply prints its reason and no counts', () => {
  const reason = 'the call reached its turn bound'
  const lines = summaryOf(file(pass({ calls: { review: call({ status: 'unobserved', reason }) }, items: [] })))
  const line = oneLine(lines, 'review unobserved')
  assert.match(line, /pass 1(?!\d)/)
  assert.ok(line.includes(reason), line)
  assert.ok(!lines.some(text => /(?<![\w-])unmet(?![\w-])/.test(text)), lines.join('\n'))
})

test('a second reader that gave no reply is said beside the counts and the problems', () => {
  const reason = 'the call hit its wall-clock limit'
  const lines = summaryOf(file(pass({
    calls: { review: call(), secondReader: call({ status: 'unobserved', reason }) },
    items: items('unmet'),
    problems: [problem('P1', 'undecided', { reason }), problem('P2', 'undecided', { reason })]
  })))
  assert.match(passLine(lines), counted('unmet', 1))
  for (const id of ['P1', 'P2']) assert.match(oneLine(lines, `claim of ${id}`), /undecided/)
  assert.ok(oneLine(lines, 'second reader unobserved').includes(reason))
})

for (const [label, body, why] of [
  ['is not valid JSON', '{"schema":', /not JSON/],
  ['is of another schema', '{"schema":"chronometer.review/9","passes":{}}', /chronometer\.review\/9/]
]) {
  test(`a review.json that ${label} is said to be unreadable`, () => {
    const line = oneLine(summaryOf(body), 'review unobserved (review.json unreadable: ')
    assert.match(line, why)
  })
}

test('a cost that was not observed reads unobserved on the pass line', () => {
  const lines = summaryOf(file(pass({ calls: { review: call({ costUsd: null, costReason: 'no result envelope' }) } })))
  assert.match(passLine(lines), /cost:? unobserved/)
  assert.ok(!lines.some(line => /\bnull\b|\bundefined\b/.test(line)), lines.join('\n'))
})

test('a claim that names a value prints as stored, and a place with no line is its path alone', () => {
  const claim = 'the total is null when the order is empty'
  const lines = summaryOf(file(pass({ problems: [problem('P1', 'shown', { claim, place: { path: 'src/total.mjs', line: null } })] })))
  const line = oneLine(lines, claim)
  assert.match(line, /src\/total\.mjs(?![:\w])/)
  assert.doesNotMatch(line.replace(claim, ''), /null|undefined/)
})
