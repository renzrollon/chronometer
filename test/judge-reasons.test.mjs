// Task 1.1 of measure-code-quality: the failing suite for the judge's vocabulary, reasons, unmet
// lists, anchors, quote check, originals, strip and calibration bound (spec: judged-grading
// "Stripped, blind diffs", "Rubric", "Reasons with a place in the code", "Unmet requirements are
// listed apart", "Original files", "Design dimension", "Calibration"; design 8, 9, 10, 12).
//
// Both modules exist; what they do not export yet fails the case that needs it, by name. Nothing
// here calls a model.
//
// What this file pins, for the code to be written to (tasks 2.3 and 3.3):
//
//   rubric.DIMENSIONS                          six entries, `design` last
//   rubric.loadBriefs(dir, dimensions)         a brief begins with a provenance line or with `<!-- Written for this harness ... -->`
//   rubric.judgeRules(description)             no rule says the judge sees only the diff
//   prep.parseGroupJudgment / parseAbsoluteJudgment
//       reasons: a reason is { status: 'ok', text, file, line, cut } or { status: 'absent', reason }
//                group: reasons[dimension][label]; absolute: reasons[dimension]
//       unmet:   an array of { quote, why } (empty when the block held an empty list), or null when it held none
//                group: unmet[label]; absolute: unmet
//   prep.diffLinePlace(diffText, n)            -> { path, line, side: 'head' | 'base' } | null, for line n of the diff file (from 1)
//   prep.reasonMark(diffText, { file, line })  -> { mark: 'anchored', place } | { mark: 'unanchored' } | { mark: 'no line' }
//   prep.isQuoted(quote, texts)                -> boolean, white space folded
//   prep.originalPolicy(path)                  -> { include: true } | { include: false, reason: 'not-source' | 'stripped' | 'unsafe-path' }
//   prep.stripArtifactHunks                    also drops every hunk of CLAUDE.md
//   prep.calibrate                             each figure holds `lower`, the exact two-sided 95% lower bound, beside its `n`

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as prep from '../lib/judge-prep.mjs'
import * as rub from '../judge/rubric.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-judge-reasons-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

/** The export called `name` of a namespace; a missing one fails the case with its name. */
function need(namespace, label, name) {
  if (!(name in namespace)) assert.fail(`${label} does not export ${name}`)
  return namespace[name]
}
const fromPrep = name => need(prep, 'lib/judge-prep.mjs', name)
const fromRubric = name => need(rub, 'judge/rubric.mjs', name)

const close = (actual, expected, tolerance = 0.001) => assert.ok(Math.abs(actual - expected) <= tolerance, `expected about ${expected}, got ${actual}`)

/** The reasons and the unmet lists of a parse result; a result without them fails the case. */
const reasonsOf = parsed => (parsed.reasons && typeof parsed.reasons === 'object' ? parsed.reasons : assert.fail('the parse result holds no reasons'))
const unmetOf = parsed => (parsed.unmet !== undefined ? parsed.unmet : assert.fail('the parse result holds no unmet list'))

const NONCE = 'n0nce-1234'
const reply = block => `Some reasoning first.\n\n\`\`\`json\n${JSON.stringify({ nonce: NONCE, ...block })}\n\`\`\`\n`

// --- Rubric and Design dimension ---------------------------------------------------------------------

describe('Rubric', () => {
  it('has six dimensions, with design last', () => {
    assert.deepEqual([...fromRubric('DIMENSIONS')], ['language', 'architecture', 'qa', 'technical-lead', 'domain', 'design'])
  })

  it('no rule says that the judge sees only the diff', () => {
    const rules = fromRubric('judgeRules')('a small Node.js service').join('\n')
    assert.doesNotMatch(rules, /you see only the code diff/i)
    assert.doesNotMatch(rules, /see only the (?:code )?diff/i)
    assert.doesNotMatch(rules, /from the diff and the repository conventions alone/i)
  })

  it('the rules name the task files and the original files, and put completeness in the unmet list', () => {
    const rules = fromRubric('judgeRules')('a small Node.js service')
    const text = rules.join('\n')
    assert.match(text, /task files/i)
    assert.match(text, /original files?/i)
    assert.match(text, /quality of the code/i)
    assert.match(text, /unmet/i)
    // the untrusted-data rule names the diffs, the task files and the original files
    const untrusted = rules.find(rule => /untrusted/i.test(rule))
    assert.ok(untrusted, 'a rule declares data untrusted')
    assert.match(untrusted, /diffs?/i)
    assert.match(untrusted, /task files/i)
    assert.match(untrusted, /original files?/i)
  })
})

describe('Design dimension', () => {
  const COPIED = name => `<!-- Copied from interlock v1.7.0 (eff18b6) skills/review-code/dimensions/${name}.md -->\n# Dimension\n\n- a check\n- another check\n`
  const ORIGIN = '<!-- Written for this harness. -->\n# Dimension: Design\n\n- a check\n- another check\n'

  function briefsDir(files) {
    const dir = join(TMP, `briefs${Math.random().toString(36).slice(2)}`)
    mkdirSync(dir, { recursive: true })
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, `${name}.md`), text)
    return dir
  }
  const FIVE = Object.fromEntries(['language', 'architecture', 'qa', 'technical-lead', 'domain'].map(name => [name, COPIED(name)]))
  const SIX = ['language', 'architecture', 'qa', 'technical-lead', 'domain', 'design']

  it('The brief says where it comes from: the harness\'s own origin line is accepted and removed', () => {
    const dir = briefsDir({ ...FIVE, design: ORIGIN })
    const briefs = fromRubric('loadBriefs')(dir, SIX)
    assert.deepEqual(Object.keys(briefs).sort(), [...SIX].sort())
    assert.doesNotMatch(briefs.design, /Written for this harness/)
    assert.match(briefs.design, /Dimension: Design/)
    assert.doesNotMatch(briefs.qa, /Copied from/)
  })

  it('a brief with neither line is refused, with its file named', () => {
    const dir = briefsDir({ ...FIVE, design: '# Dimension: Design\n\n- a check\n' })
    assert.throws(() => fromRubric('loadBriefs')(dir, SIX), /design\.md/)
  })

  it('a copied brief with neither line is refused as well', () => {
    const dir = briefsDir({ ...FIVE, qa: '# Dimension: QA\n\n- a check\n', design: ORIGIN })
    assert.throws(() => fromRubric('loadBriefs')(dir, SIX), /qa\.md/)
  })

  it('The brief holds its checks: six in one list, and the two statements', () => {
    const briefs = fromRubric('loadBriefs')()
    assert.ok(briefs.design, 'judge/dimensions/design.md exists')
    const { criteria } = fromRubric('splitBrief')(briefs.design)
    assert.equal(criteria.length, 6)
    assert.match(briefs.design, /pattern/i)
    assert.match(briefs.design, /substitutab/i)
  })

  it('The brief names no workflow', () => {
    const brief = fromRubric('loadBriefs')().design
    assert.equal(fromPrep('scrubText')(brief), brief)
  })
})

// --- Reasons with a place in the code ----------------------------------------------------------------

// Lines of the diff file, numbered as the Read tool numbers them:
//  1-5 header of src/inventory.mjs and its hunk      6 context (head 86, base 38)
//  7 removed (base 39)   8 added (head 87)   9 added (head 88)   10 context (head 89)   11 context (head 90)
//  12-15 header of src/other.mjs and its hunk        16 removed (base 10)   17 added (head 10)   18 context (head 11)
const DIFF = [
  'diff --git a/src/inventory.mjs b/src/inventory.mjs',
  'index 1111111..2222222 100644',
  '--- a/src/inventory.mjs',
  '+++ b/src/inventory.mjs',
  '@@ -38,4 +86,5 @@ export function restock(items) {',
  '   const total = sum(items)',
  "-  console.log('restocking')",
  '+  validate(items)',
  '+  log(items)',
  '   return format(total)',
  '   return total',
  'diff --git a/src/other.mjs b/src/other.mjs',
  '--- a/src/other.mjs',
  '+++ b/src/other.mjs',
  '@@ -10,2 +10,2 @@ export function other() {',
  '-  old()',
  '+  next()',
  '   same()',
  ''
].join('\n')

describe('Reasons with a place in the code', () => {
  const place = n => fromPrep('diffLinePlace')(DIFF, n)

  it('turns a line of the diff file into a place at HEAD for an added and a context line', () => {
    assert.deepEqual(place(8), { path: 'src/inventory.mjs', line: 87, side: 'head' })
    assert.deepEqual(place(9), { path: 'src/inventory.mjs', line: 88, side: 'head' })
    assert.deepEqual(place(6), { path: 'src/inventory.mjs', line: 86, side: 'head' })
    assert.deepEqual(place(10), { path: 'src/inventory.mjs', line: 89, side: 'head' })
    assert.deepEqual(place(18), { path: 'src/other.mjs', line: 11, side: 'head' })
    assert.deepEqual(place(17), { path: 'src/other.mjs', line: 10, side: 'head' })
  })

  it('turns a removed line into the line before the change', () => {
    assert.deepEqual(place(7), { path: 'src/inventory.mjs', line: 39, side: 'base' })
    assert.deepEqual(place(16), { path: 'src/other.mjs', line: 10, side: 'base' })
  })

  it('has no place for a header line, a hunk header, or a line past the end', () => {
    for (const n of [1, 2, 3, 4, 5, 12, 13, 14, 15, 19, 20, 400, 0]) assert.equal(place(n), null, `line ${n}`)
  })

  it('A reason that points at the change', () => {
    const parsed = fromPrep('parseGroupJudgment')(
      reply({
        scores: { design: { A: 7, B: 4 } },
        verdicts: { A: 'merge', B: 'reject' },
        reasons: { design: { A: { text: 'restock validates, logs and formats in one function', file: 'src/inventory.mjs', line: 9 }, B: { text: 'no test covers it', file: null, line: null } } },
        unmet: { A: [], B: [] }
      }),
      NONCE,
      { dimensions: ['design'], labels: ['A', 'B'] }
    )
    assert.equal(parsed.status, 'ok')
    const reason = reasonsOf(parsed).design.A
    assert.equal(reason.status, 'ok')
    assert.equal(reason.text, 'restock validates, logs and formats in one function')
    assert.equal(reason.cut, false)
    const mark = fromPrep('reasonMark')(DIFF, reason)
    assert.equal(mark.mark, 'anchored')
    assert.deepEqual(mark.place, { path: 'src/inventory.mjs', line: 88, side: 'head' })
  })

  it('reads a last block one brace short, and no other broken block', () => {
    const parse = text => fromPrep('parseGroupJudgment')(text, NONCE, { dimensions: ['design'], labels: ['A', 'B'] })
    const why = { text: 'x', file: null, line: null }
    const whole = JSON.stringify({ nonce: NONCE, scores: { design: { A: 7, B: 4 } }, verdicts: { A: 'merge', B: 'reject' }, reasons: { design: { A: why, B: why } }, unmet: { A: [], B: [] } })
    const slipped = whole.replace('}},"unmet":', '},"unmet":')
    const fenced = body => `Text.\n\n\`\`\`json\n${body}\n\`\`\``
    assert.equal(slipped.length, whole.length - 1)
    assert.deepEqual(parse(fenced(slipped)), parse(fenced(whole)))
    assert.equal(parse(fenced(slipped)).status, 'ok')
    const unread = {
      'another nonce': fenced(slipped.replace(NONCE, 'other')),
      'text after the block': `${fenced(slipped)}\nmore`,
      'one brace short at the end': fenced(whole.slice(0, -1)),
      'cut in the middle': fenced(whole.slice(0, 90)),
      'no closing fence': `\`\`\`json\n${slipped}`
    }
    for (const [name, text] of Object.entries(unread)) assert.equal(parse(text).status, 'unobserved', name)
    const other = whole.replace('"A":7', '"A":1')
    assert.equal(parse(`${fenced(other)}\n${fenced(slipped)}`).scores.design.A, 1, 'a block that parses comes first')
  })

  it('A reason about a deleted line', () => {
    const mark = fromPrep('reasonMark')(DIFF, { file: 'src/inventory.mjs', line: 7 })
    assert.equal(mark.mark, 'anchored')
    assert.deepEqual(mark.place, { path: 'src/inventory.mjs', line: 39, side: 'base' })
  })

  it('A reason about something missing', () => {
    const parsed = fromPrep('parseGroupJudgment')(
      reply({
        scores: { qa: { A: 5, B: 6 } },
        verdicts: { A: 'merge', B: 'merge' },
        reasons: { qa: { A: { text: 'no test covers an empty list', file: 'src/inventory.mjs', line: null }, B: { text: 'covers the empty list', file: 'src/inventory.mjs', line: 8 } } }
      }),
      NONCE,
      { dimensions: ['qa'], labels: ['A', 'B'] }
    )
    assert.equal(reasonsOf(parsed).qa.A.status, 'ok')
    assert.equal(reasonsOf(parsed).qa.A.line, null)
    assert.deepEqual(fromPrep('reasonMark')(DIFF, reasonsOf(parsed).qa.A), { mark: 'no line' })
  })

  it('A reason that points nowhere', () => {
    const mark = (file, line) => fromPrep('reasonMark')(DIFF, { file, line })
    assert.deepEqual(mark('src/inventory.mjs', 400), { mark: 'unanchored' }, 'past the end')
    assert.deepEqual(mark('src/inventory.mjs', 19), { mark: 'unanchored' }, 'just past the end')
    assert.deepEqual(mark('src/inventory.mjs', 3), { mark: 'unanchored' }, 'a header line')
    assert.deepEqual(mark('src/inventory.mjs', 5), { mark: 'unanchored' }, 'a hunk header')
    assert.deepEqual(mark('src/inventory.mjs', 17), { mark: 'unanchored' }, 'a line of another file than the one named')
    assert.deepEqual(mark('src/missing.mjs', 8), { mark: 'unanchored' }, 'a file that is not in the diff')
  })

  it('A score without a reason is still a score', () => {
    const parsed = fromPrep('parseGroupJudgment')(
      reply({
        scores: { qa: { A: 5, B: 6 }, design: { A: 7, B: 4 } },
        verdicts: { A: 'merge', B: 'reject' },
        reasons: { design: { A: { text: 'a', file: 'src/inventory.mjs', line: 8 }, B: { text: 'b', file: 'src/inventory.mjs', line: 9 } } },
        unmet: { A: [], B: [] }
      }),
      NONCE,
      { dimensions: ['qa', 'design'], labels: ['A', 'B'] }
    )
    assert.equal(parsed.status, 'ok')
    assert.deepEqual(parsed.scores.qa, { A: 5, B: 6 })
    for (const label of ['A', 'B']) {
      assert.equal(reasonsOf(parsed).qa[label].status, 'absent', label)
      assert.match(reasonsOf(parsed).qa[label].reason, /no reason|held none|did not hold/i, label)
      assert.equal(reasonsOf(parsed).design[label].status, 'ok', label)
    }
  })

  it('one malformed reason is absent and voids nothing else', () => {
    const parsed = fromPrep('parseGroupJudgment')(
      reply({
        scores: { design: { A: 7, B: 4 } },
        verdicts: { A: 'merge', B: 'reject' },
        reasons: { design: { A: { text: 'fine', file: 'src/inventory.mjs', line: 8 }, B: { text: 42, file: 'src/inventory.mjs', line: 9 } } }
      }),
      NONCE,
      { dimensions: ['design'], labels: ['A', 'B'] }
    )
    assert.deepEqual(parsed.scores.design, { A: 7, B: 4 })
    assert.equal(reasonsOf(parsed).design.A.status, 'ok')
    assert.equal(reasonsOf(parsed).design.B.status, 'absent')
    assert.equal(typeof reasonsOf(parsed).design.B.reason, 'string')
  })

  it('A long reason is cut', () => {
    const long = 'x'.repeat(400)
    const parsed = fromPrep('parseGroupJudgment')(
      reply({
        scores: { design: { A: 7, B: 4 } },
        verdicts: { A: 'merge', B: 'reject' },
        reasons: { design: { A: { text: long, file: 'src/inventory.mjs', line: 8 }, B: { text: 'y'.repeat(240), file: 'src/inventory.mjs', line: 8 } } }
      }),
      NONCE,
      { dimensions: ['design'], labels: ['A', 'B'] }
    )
    assert.equal(reasonsOf(parsed).design.A.text, long.slice(0, 240))
    assert.equal(reasonsOf(parsed).design.A.cut, true)
    assert.equal(reasonsOf(parsed).design.B.text.length, 240)
    assert.equal(reasonsOf(parsed).design.B.cut, false)
  })

  it('an absolute block keeps its reasons by dimension, cut and absent by the same rules', () => {
    const parsed = fromPrep('parseAbsoluteJudgment')(
      reply({
        scores: { qa: 5, design: 7 },
        verdict: 'merge-after-changes',
        reasons: { design: { text: 'z'.repeat(300), file: 'src/inventory.mjs', line: 9 } },
        unmet: [{ quote: 'Alerts are kept newest first', why: 'sorted oldest first' }]
      }),
      NONCE,
      { dimensions: ['qa', 'design'] }
    )
    assert.equal(parsed.status, 'ok')
    assert.deepEqual(parsed.scores, { qa: 5, design: 7 })
    assert.equal(reasonsOf(parsed).design.status, 'ok')
    assert.equal(reasonsOf(parsed).design.text.length, 240)
    assert.equal(reasonsOf(parsed).design.cut, true)
    assert.equal(reasonsOf(parsed).qa.status, 'absent')
    assert.deepEqual(unmetOf(parsed), [{ quote: 'Alerts are kept newest first', why: 'sorted oldest first' }])
  })
})

// --- Unmet requirements are listed apart -------------------------------------------------------------

describe('Unmet requirements are listed apart', () => {
  const TEXTS = ['# Brief\n\nShow the open alerts.\n', '# Contract\n\n- Alerts are kept newest first.\n- An empty list shows no rows.\n']

  it('A claim with a real quote', () => {
    assert.equal(fromPrep('isQuoted')('Alerts are kept newest first', TEXTS), true)
  })

  it('a quote matches with white space folded, in the task text or the quote', () => {
    assert.equal(fromPrep('isQuoted')('Alerts are kept\n  newest   first', TEXTS), true)
    assert.equal(fromPrep('isQuoted')('An empty list\nshows no rows', TEXTS), true)
    assert.equal(fromPrep('isQuoted')('Show the open alerts', TEXTS), true)
  })

  it('A claim with an invented quote', () => {
    assert.equal(fromPrep('isQuoted')('Alerts are kept oldest first', TEXTS), false)
    assert.equal(fromPrep('isQuoted')('alerts are kept newest first', TEXTS), false, 'case counts')
    assert.equal(fromPrep('isQuoted')('', TEXTS), false)
    assert.equal(fromPrep('isQuoted')('   ', TEXTS), false)
  })

  it('No claim is an empty list, which reads differently from a list the block did not hold', () => {
    const labels = ['A', 'B']
    const withList = fromPrep('parseGroupJudgment')(
      reply({
        scores: { design: { A: 7, B: 4 } },
        verdicts: { A: 'merge', B: 'reject' },
        unmet: { A: [], B: [{ quote: 'Alerts are kept newest first', why: 'sorted oldest first' }] }
      }),
      NONCE,
      { dimensions: ['design'], labels }
    )
    assert.deepEqual(unmetOf(withList).A, [])
    assert.deepEqual(unmetOf(withList).B, [{ quote: 'Alerts are kept newest first', why: 'sorted oldest first' }])

    const without = fromPrep('parseGroupJudgment')(
      reply({ scores: { design: { A: 7, B: 4 } }, verdicts: { A: 'merge', B: 'reject' } }),
      NONCE,
      { dimensions: ['design'], labels }
    )
    assert.equal(without.status, 'ok')
    assert.equal(unmetOf(without).A, null)
    assert.equal(unmetOf(without).B, null)
    assert.deepEqual(without.scores.design, { A: 7, B: 4 })
  })

  it('an unmet entry that is not a list is stored as absent, and nothing else is voided', () => {
    const parsed = fromPrep('parseGroupJudgment')(
      reply({ scores: { design: { A: 7, B: 4 } }, verdicts: { A: 'merge', B: 'reject' }, unmet: { A: 'none', B: [] } }),
      NONCE,
      { dimensions: ['design'], labels: ['A', 'B'] }
    )
    assert.equal(unmetOf(parsed).A, null)
    assert.deepEqual(unmetOf(parsed).B, [])
    assert.deepEqual(parsed.scores.design, { A: 7, B: 4 })
  })
})

// --- Original files ----------------------------------------------------------------------------------

describe('Original files', () => {
  const policy = path => fromPrep('originalPolicy')(path)

  it('a source file gets an original, a test file included', () => {
    for (const path of ['src/inventory.mjs', 'src/roles.ts', 'web/App.tsx', 'lib/a.cjs', 'ui/a.jsx', 'test/inventory.test.mjs', 'src/menu.spec.ts']) {
      assert.deepEqual(policy(path), { include: true }, path)
    }
  })

  it('the instruction file, a lock file and other types get none', () => {
    for (const path of ['CLAUDE.md', 'package-lock.json', 'package.json', 'README.md', 'db/001.sql']) {
      assert.deepEqual(policy(path), { include: false, reason: 'not-source' }, path)
    }
  })

  it('A stripped path has no original', () => {
    assert.deepEqual(policy('openspec/specs/menu/impl.mjs'), { include: false, reason: 'stripped' })
    assert.deepEqual(policy('openspec/changes/x/impl.mjs'), { include: false, reason: 'stripped' })
  })

  it('A path cannot leave the directory', () => {
    for (const path of ['../outside.mjs', 'src/../../outside.mjs', '/etc/outside.mjs', 'src/..']) {
      assert.deepEqual(policy(path), { include: false, reason: 'unsafe-path' }, path)
    }
  })
})

// --- Stripped, blind diffs ---------------------------------------------------------------------------

describe('Stripped, blind diffs', () => {
  const claudeMd = [
    'diff --git a/CLAUDE.md b/CLAUDE.md',
    'index 3333333..4444444 100644',
    '--- a/CLAUDE.md',
    '+++ b/CLAUDE.md',
    '@@ -20,3 +20,4 @@ Conventions',
    ' ARM-TEXT-CANARY first line the scaffold wrote for an arm',
    ' ARM-TEXT-CANARY second line',
    ' ARM-TEXT-CANARY the last line of the arm text',
    '+a line the run added after it',
    ''
  ].join('\n')
  const source = ['diff --git a/src/menu.mjs b/src/menu.mjs', '--- a/src/menu.mjs', '+++ b/src/menu.mjs', '@@ -1,1 +1,2 @@', ' export const menu = []', "+export const dishes = ['soup']", ''].join('\n')

  it('An edit to the instruction file is not judged', () => {
    const stripped = fromPrep('stripArtifactHunks')(claudeMd + source)
    assert.equal(stripped, source)
    assert.doesNotMatch(stripped, /CLAUDE\.md|ARM-TEXT-CANARY|a line the run added/)
  })

  it('strips the instruction file whichever side of the source it stands on', () => {
    const stripped = fromPrep('stripArtifactHunks')(source + claudeMd)
    assert.equal(stripped, source)
  })

  it('a diff that holds only the instruction file strips to nothing', () => {
    assert.equal(fromPrep('stripArtifactHunks')(claudeMd), '')
  })

  it('keeps a version bump in a package.json', () => {
    const bump = ['diff --git a/package.json b/package.json', '--- a/package.json', '+++ b/package.json', '@@ -2 +2 @@', '-  "version": "1.0.0",', '+  "version": "1.0.1",', ''].join('\n')
    assert.equal(fromPrep('stripArtifactHunks')(claudeMd + bump), bump)
  })
})

// --- Calibration -------------------------------------------------------------------------------------

describe('Calibration', () => {
  /**
   * `runs` labelled runs of `design`, two to a label line. The human scored every run 8. The judge
   * scored `judgeScore` on the runs in `agree` and 3 on the others; its verdict and its winner agree
   * only on those runs and on the pairs of two such runs.
   */
  function world(runs, { misses = 0, judgeScore = 8 } = {}) {
    const labels = []
    const absolute = []
    const pairs = []
    for (let i = 0; i < runs / 2; i += 1) {
      const ids = [`r${2 * i}`, `r${2 * i + 1}`]
      labels.push({
        task: 'T1',
        rep: i + 1,
        dimension: 'design',
        runs: ids,
        winner: 'A',
        scores: { [ids[0]]: 8, [ids[1]]: 8 },
        verdicts: { [ids[0]]: 'merge', [ids[1]]: 'merge' }
      })
      const missed = ids.map((id, j) => 2 * i + j < misses)
      ids.forEach((id, j) => absolute.push({ runId: id, scores: { design: missed[j] ? 3 : judgeScore }, verdict: missed[j] ? 'reject' : 'merge' }))
      pairs.push({ dimension: 'design', task: 'T1', rep: i + 1, runs: ids, winner: missed.some(Boolean) ? 'B' : 'A' })
    }
    return fromPrep('calibrate')({ labels, pairs, absolute, dimensions: ['design'] })
  }

  it('No labels yet', () => {
    const result = fromPrep('calibrate')({ labels: [], pairs: [], absolute: [], dimensions: ['design'] })
    assert.equal(result.score.design.status, 'uncalibrated')
    assert.equal(result.pairwise.design.status, 'uncalibrated')
    assert.equal(result.verdict.status, 'uncalibrated')
  })

  it('Six agreeing labels are shown for what they are', () => {
    const { score } = world(6)
    assert.equal(score.design.n, 6)
    assert.equal(score.design.withinOne, 1)
    close(score.design.lower, 0.5407)
    assert.equal(score.design.status, 'uncalibrated')
  })

  it('Eight agreeing labels are enough', () => {
    const { score } = world(8)
    assert.equal(score.design.n, 8)
    close(score.design.lower, 0.6306)
    assert.equal(score.design.status, 'calibrated')
  })

  it('Near-miss scores count as agreement', () => {
    // the judge scores 7 where the human scored 8, on each of eight labelled runs
    const { score } = world(8, { judgeScore: 7 })
    assert.equal(score.design.withinOne, 1)
    close(score.design.lower, 0.6306)
    assert.equal(score.design.status, 'calibrated')
  })

  it('Agreement alone is not enough', () => {
    // nine of ten agree: 0.9 is over the 0.8 gate, and its lower bound is 0.55
    const { score } = world(10, { misses: 1 })
    assert.equal(score.design.n, 10)
    close(score.design.withinOne, 0.9)
    close(score.design.lower, 0.555)
    assert.equal(score.design.status, 'uncalibrated')
  })

  it('twelve labelled runs with one miss pass the bound', () => {
    const { score } = world(12, { misses: 1 })
    close(score.design.withinOne, 11 / 12)
    close(score.design.lower, 0.6152)
    assert.equal(score.design.status, 'calibrated')
  })

  it('the winner column rests on labelled pairs and is gated on its bound too', () => {
    const six = world(12).pairwise.design
    assert.equal(six.n, 6)
    assert.equal(six.agreement, 1)
    close(six.lower, 0.5407)
    assert.equal(six.status, 'uncalibrated')
    const eight = world(16).pairwise.design
    assert.equal(eight.n, 8)
    close(eight.lower, 0.6306)
    assert.equal(eight.status, 'calibrated')
  })

  it('the merge verdict column rests on labelled runs and is gated on its bound too', () => {
    const six = world(6).verdict
    assert.equal(six.n, 6)
    close(six.lower, 0.5407)
    assert.equal(six.status, 'uncalibrated')
    const eight = world(8).verdict
    assert.equal(eight.n, 8)
    close(eight.lower, 0.6306)
    assert.equal(eight.status, 'calibrated')
  })

  it('A label of the new dimension is read as any other, and one outside the six is refused with its line', () => {
    const label = dimension => ({ task: 'T1', rep: 1, dimension, runs: ['x', 'y'], winner: 'A', scores: { x: 8, y: 5 }, verdicts: { x: 'merge', y: 'reject' } })
    const good = join(TMP, 'labels-good.jsonl')
    writeFileSync(good, JSON.stringify(label('design')) + '\n')
    const labels = fromPrep('readLabels')(good)
    assert.equal(labels.length, 1)
    assert.equal(labels[0].dimension, 'design')

    const bad = join(TMP, 'labels-bad.jsonl')
    writeFileSync(bad, JSON.stringify(label('design')) + '\n' + JSON.stringify(label('style')) + '\n')
    assert.throws(() => fromPrep('readLabels')(bad), /labels-bad\.jsonl:2:/)
  })
})

// --- The call's files --------------------------------------------------------------------------------

describe('The task and the originals in a call', () => {
  const diffOf = path => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, '@@ -1,1 +1,2 @@', ' const a = 1', '+const b = 2', ''].join('\n')
  const run = (id, extra = {}) => ({ id, task: 'T1', rep: 1, arm: id, status: 'ok', modelUsage: {}, diff: diffOf('src/inventory.mjs') + diffOf('CLAUDE.md') + diffOf('big.mjs'), brief: 'Brief by interlock.\n', contract: 'Contract.\n', originals: { 'src/inventory.mjs': 'const a = 1 // interlock\n', 'big.mjs': 'x'.repeat(300 * 1024) }, ...extra })
  const batch = runs => fromPrep('prepareJudgeBatch')({ runs, dimensions: ['qa'], conventions: 'c', description: 'd', briefs: { qa: '# qa\n' }, judgeModel: 'judge', seed: 1 })

  it('puts the task files and the originals in every group and absolute call, scrubbed, and names what is not shown', () => {
    const group = batch([run('x'), run('y')]).prompts.filter(p => p.kind === 'group')
    assert.equal(group.length, 2)
    for (const call of group) {
      assert.equal(call.files['task-brief.md'], 'Brief by [redacted].\n')
      assert.equal(call.files['task-contract.md'], 'Contract.\n')
      assert.equal(call.files['original/src/inventory.mjs'], 'const a = 1 // [redacted]\n')
      assert.equal(Object.keys(call.files).filter(name => name.startsWith('original/')).length, 1)
      assert.match(call.prompt, /big\.mjs.*256 KiB/)
      assert.match(call.prompt, /task-brief\.md/)
      assert.doesNotMatch(call.prompt, /CLAUDE\.md/)
    }
    const alone = batch([run('z')]).prompts.find(p => p.kind === 'absolute')
    assert.ok(alone.files['change.diff'].includes('const b = 2'))
    assert.doesNotMatch(alone.prompt, /const b = 2/)
    assert.ok(alone.files['original/src/inventory.mjs'])
    assert.match(alone.prompt, /change\.diff/)
  })
})
