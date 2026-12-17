// The validator half of open tasks. Spec: task-catalog (Open tasks; Open briefs; Interface notes;
// Behaviours are declared; Task definition; Name-only contracts; Griddle briefs state what the
// tests pin). Every fixture is hand-written in a temporary directory; no target source is read.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { nameOnlyProblems, validateCatalog, validateTaskDir } from '../lib/catalog.mjs'
import { CODE_ROOT } from '../lib/targets.mjs'
import * as griddleRules from '../targets/griddle/rules.mjs'
import * as kettleRules from '../targets/kettle/rules.mjs'

const temps = []
const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'chronometer-open-rules-'))
  temps.push(dir)
  return dir
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

const write = (path, text) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`)
}
const hash = char => char.repeat(64)
const KETTLE_LINE = 'tests required, node:test, no sleeping, no ports'
const GRIDDLE_LINE = 'tests required, vitest, no sleeping, no ports, no new dependencies'

const KINDS = { B1: 'stated', B2: 'stated', B3: 'stated', B4: 'stated', B5: 'implied', B6: 'implied', B7: 'implied', B8: 'implied' }
const NOTE = [
  '- `GET /inventory` is the page; it answers JSON and lists the low-stock warnings',
  '- `POST /inventory/restock` takes `origin` and `grams`',
  ''
].join('\n')
const BRIEF = `# Tell me before we run out\n\nWe ran out of the Ethiopian on Saturday. I want a warning.\n\n${KETTLE_LINE}\n`

function kettleManifest(id, overrides = {}) {
  const manifest = {
    task: id,
    target: 'kettle',
    style: 'open',
    snapshot: 'baseline',
    commit: 'c'.repeat(40),
    behaviours: KINDS,
    hidden: ['test/open-x.test.mjs'],
    oracle: ['src/x.mjs'],
    sha256: { 'test/open-x.test.mjs': hash('1'), 'src/x.mjs': hash('2') },
    ...overrides
  }
  for (const key of Object.keys(manifest)) if (manifest[key] === undefined) delete manifest[key]
  return manifest
}

function writeTask(dir, id, { manifest = kettleManifest(id), files = {} } = {}) {
  const taskDir = join(dir, 'tasks', id)
  write(join(taskDir, 'brief.md'), files.brief ?? BRIEF)
  write(join(taskDir, 'contract.md'), files.contract ?? NOTE)
  write(join(taskDir, 'allowed.txt'), files.allowed ?? 'src/**\ntest/**\nREADME.md\nCHANGELOG.md\n')
  write(join(taskDir, 'task.json'), manifest)
  return taskDir
}

const check = async (id, options) => {
  const dir = root()
  const taskDir = writeTask(dir, id, options)
  if (options?.alternate) writeTask(dir, options.alternate.id, { manifest: options.alternate.manifest })
  return validateTaskDir(taskDir, { root: dir })
}

describe('open tasks: the style', () => {
  test('an open kettle task outside T1 to T10 is valid', async () => {
    assert.deepEqual(await check('T11'), [])
  })

  test('a detailed kettle task outside T1 to T10 is still refused, naming the ids it may have', async () => {
    const errors = await check('T11', { manifest: kettleManifest('T11', { style: undefined, behaviours: undefined }) })
    assert.ok(errors.some(e => /^T11: not one of T1, T2/.test(e)), errors.join('\n'))
  })

  test('an unknown style is refused, naming the one value', async () => {
    const errors = await check('T11', { manifest: kettleManifest('T11', { style: 'vague' }) })
    assert.ok(errors.some(e => e.startsWith('T11: style is "vague"') && e.includes('"open"')), errors.join('\n'))
  })

  test('an open kettle task that starts from neither the baseline nor a base is refused', async () => {
    const errors = await check('T11', { manifest: kettleManifest('T11', { snapshot: 'wiring' }) })
    assert.ok(errors.some(e => /starts from the snapshot "baseline" or from a "base"/.test(e)), errors.join('\n'))
  })

  test('an open kettle task may start from a base commit', async () => {
    assert.deepEqual(await check('T13', { manifest: kettleManifest('T13', { snapshot: undefined, base: 'd'.repeat(40) }) }), [])
  })

  test('behaviours, entry and alternate are refused on a detailed task', async () => {
    const manifest = kettleManifest('T5', { style: undefined, entry: [], alternate: 'T10' })
    const errors = await check('T5', { manifest })
    for (const key of ['behaviours', 'entry', 'alternate']) assert.ok(errors.some(e => e.startsWith(`T5: ${key} is allowed only on an open task`)), `${key}: ${errors.join('\n')}`)
  })

  test('kettle validateTasks reads T1 to T10 only', () => {
    const errors = kettleRules.validateTasks({ tasks: [{ id: 'T11', manifest: kettleManifest('T11') }] })
    assert.ok(errors.every(e => /^T\d+: a kettle task is missing/.test(e)))
    assert.equal(errors.length, 10)
    assert.ok(!errors.some(e => e.startsWith('T11')))
  })
})

describe('open tasks: briefs', () => {
  test('a brief of 400 words is refused, with both numbers', async () => {
    const brief = `${'word '.repeat(400)}\n\n${KETTLE_LINE}\n`
    const errors = await check('T11', { files: { brief } })
    assert.ok(errors.some(e => /brief\.md has 4\d\d words, more than the 250/.test(e)), errors.join('\n'))
  })

  test('the heading marks are not counted', async () => {
    const brief = `# ${'word '.repeat(240)}\n\n${KETTLE_LINE}\n`
    assert.ok(!(await check('T11', { files: { brief } })).some(e => /words/.test(e)))
  })

  test('a code span, a code fence or a path is refused, naming what it found', async () => {
    const span = await check('T11', { files: { brief: `Use \`stock\` please.\n\n${KETTLE_LINE}\n` } })
    assert.ok(span.some(e => /holds a backtick/.test(e)), span.join('\n'))
    const fence = await check('T11', { files: { brief: `Like this:\n\n\`\`\`\nx\n\`\`\`\n\n${KETTLE_LINE}\n` } })
    assert.ok(fence.some(e => /holds a backtick/.test(e)), fence.join('\n'))
    const path = await check('T11', { files: { brief: `Put it in src/inventory.mjs please.\n\n${KETTLE_LINE}\n` } })
    assert.ok(path.some(e => e.includes('names the path src/inventory.mjs')), path.join('\n'))
  })

  test('an address in a brief is not a path', async () => {
    assert.deepEqual(await check('T11', { files: { brief: `Look at GET /inventory/sheet and BR-0042.\n\n${KETTLE_LINE}\n` } }), [])
  })

  test('a brief must still end with its target line', async () => {
    const errors = await check('T11', { files: { brief: 'Warn me.\n' } })
    assert.ok(errors.some(e => e.includes(`brief.md must end with "${KETTLE_LINE}"`)), errors.join('\n'))
  })
})

describe('open tasks: interface notes', () => {
  test('a note of addresses passes', async () => {
    assert.deepEqual(await check('T11'), [])
  })

  test('a module path in a note is refused, naming the path', async () => {
    const errors = await check('T11', { files: { contract: `${NOTE}- \`src/stock/sheet.mjs\`\n` } })
    assert.ok(errors.some(e => e.includes('names the source path src/stock/sheet.mjs')), errors.join('\n'))
  })

  test('a signature in a note is refused, naming the line', async () => {
    const errors = await check('T11', { files: { contract: `${NOTE}- \`renderStockSheet(snapshot, thresholds, at)\`\n` } })
    assert.ok(errors.some(e => /line 3 holds a code span with a signature/.test(e) && e.includes('renderStockSheet')), errors.join('\n'))
  })

  test('a signature with a space before its parenthesis is refused too', async () => {
    const errors = await check('T11', { files: { contract: `${NOTE}- \`renderStockSheet (snapshot)\` builds it\n` } })
    assert.ok(errors.some(e => /line 3 holds a code span with a signature/.test(e)), errors.join('\n'))
  })

  // The name-only rule counts no word inside a span, so a note caps each span: an address is two words.
  test('a code span longer than a name is refused; an address of two words passes', async () => {
    const errors = await check('T11', { files: { contract: `${NOTE}- \`const low = grams below threshold\` is the rule\n` } })
    assert.ok(errors.some(e => /^T11: contract\.md line 3 holds a code span of 5 words; a span of an interface note holds a name, at most 3 words/.test(e)), errors.join('\n'))
    assert.deepEqual(await check('T11', { files: { contract: `${NOTE}- \`DELETE /inventory/restock\` undoes one\n` } }), [])
  })

  test('nine list items are refused, saying how many it may hold', async () => {
    const note = Array.from({ length: 9 }, (_, i) => `- \`GET /a${i}\``).join('\n')
    const errors = await check('T11', { files: { contract: `${note}\n` } })
    assert.ok(errors.some(e => /holds 9 list items; an interface note holds from 1 to 8/.test(e)), errors.join('\n'))
  })

  test('a note with no list item is refused', async () => {
    const errors = await check('T11', { files: { contract: '# Names\n' } })
    assert.ok(errors.some(e => /holds 0 list items/.test(e)), errors.join('\n'))
  })

  test('a line of prose fails the name-only rule on an open kettle task', async () => {
    const errors = await check('T11', { files: { contract: `${NOTE}The sheet is printed.\n` } })
    assert.ok(errors.some(e => /^T11: contract\.md line 3 is not blank, a heading or a list item/.test(e)), errors.join('\n'))
  })
})

describe('open tasks: behaviours', () => {
  test('five stated and three implied pass', async () => {
    const behaviours = { ...KINDS, B9: 'stated' }
    assert.deepEqual(await check('T11', { manifest: kettleManifest('T11', { behaviours }) }), [])
  })

  test('mixed pairs are refused, naming both', async () => {
    const behaviours = { ...KINDS, B8: 'unreported' }
    const errors = await check('T11', { manifest: kettleManifest('T11', { behaviours }) })
    assert.ok(errors.some(e => /mix the kind pairs/.test(e) && e.includes('stated/implied') && e.includes('reported/unreported')), errors.join('\n'))
  })

  test('both kinds of the pair must be present', async () => {
    const behaviours = Object.fromEntries(Object.keys(KINDS).map(id => [id, 'stated']))
    const errors = await check('T11', { manifest: kettleManifest('T11', { behaviours }) })
    assert.ok(errors.some(e => /hold no implied behaviour/.test(e)), errors.join('\n'))
  })

  test('a bug hunt takes the other pair', async () => {
    const behaviours = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`B${i + 1}`, i < 5 ? 'reported' : 'unreported']))
    assert.deepEqual(await check('T13', { manifest: kettleManifest('T13', { behaviours }) }), [])
  })

  test('five and thirteen behaviours are refused, and so is a bad id or kind', async () => {
    const few = await check('T11', { manifest: kettleManifest('T11', { behaviours: { B1: 'stated', B2: 'implied', B3: 'stated', B4: 'implied', B5: 'stated' } }) })
    assert.ok(few.some(e => /holds 5 ids; an open task declares from 6 to 12/.test(e)), few.join('\n'))
    const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`B${i + 1}`, i % 2 ? 'stated' : 'implied']))
    assert.ok((await check('T11', { manifest: kettleManifest('T11', { behaviours: many }) })).some(e => /holds 13 ids/.test(e)))
    const bad = await check('T11', { manifest: kettleManifest('T11', { behaviours: { ...KINDS, X1: 'stated', B2: 'maybe' } }) })
    assert.ok(bad.some(e => /behaviour id "X1" is not B<number>/.test(e)), bad.join('\n'))
    assert.ok(bad.some(e => /behaviour B2 has the kind "maybe"/.test(e)), bad.join('\n'))
  })

  test('an open task without behaviours is refused', async () => {
    const errors = await check('T11', { manifest: kettleManifest('T11', { behaviours: undefined }) })
    assert.ok(errors.some(e => /behaviours must list/.test(e)), errors.join('\n'))
  })
})

describe('open tasks: entry and alternate', () => {
  test('an entry path that allowed.txt covers passes, one it does not is refused', async () => {
    assert.deepEqual(await check('T11', { manifest: kettleManifest('T11', { entry: ['src/server.mjs'] }) }), [])
    const errors = await check('T11', { manifest: kettleManifest('T11', { entry: ['docs/x.md'] }) })
    assert.ok(errors.some(e => e.includes('allowed.txt does not cover the entry file docs/x.md')), errors.join('\n'))
  })

  test('an alternate of the same target passes', async () => {
    const alternate = { id: 'T10', manifest: kettleManifest('T10', { style: undefined, behaviours: undefined }) }
    assert.deepEqual(await check('T11', { manifest: kettleManifest('T11', { alternate: 'T10' }), alternate }), [])
  })

  test('an alternate that is the task itself, absent, or of another target is refused', async () => {
    const itself = await check('T11', { manifest: kettleManifest('T11', { alternate: 'T11' }) })
    assert.ok(itself.some(e => /alternate names the task itself/.test(e)), itself.join('\n'))
    const absent = await check('T11', { manifest: kettleManifest('T11', { alternate: 'T10' }) })
    assert.ok(absent.some(e => /alternate T10 is not a task of the catalog/.test(e)), absent.join('\n'))
    for (const bad of ['../T10', '/tmp/x', 'T10/../T10']) {
      const outside = await check('T11', { manifest: kettleManifest('T11', { alternate: bad }) })
      assert.ok(outside.some(e => e === `T11: alternate must be a task id, not ${JSON.stringify(bad)}`), outside.join('\n'))
      assert.ok(!outside.some(e => /is not a task of the catalog/.test(e)), outside.join('\n'))
    }
    const other = { id: 'griddle-1', manifest: { task: 'griddle-1', target: 'griddle' } }
    const errors = await check('T11', { manifest: kettleManifest('T11', { alternate: 'griddle-1' }), alternate: other })
    assert.ok(errors.some(e => /belongs to the target griddle, not kettle/.test(e)), errors.join('\n'))
  })
})

describe('open tasks: griddle', () => {
  const manifest = overrides => ({
    task: 'griddle-7',
    target: 'griddle',
    style: 'open',
    base: 'a'.repeat(40),
    commit: 'b'.repeat(40),
    behaviours: KINDS,
    entry: ['hub/src/proxy.ts'],
    hidden: ['hub/test/x.test.ts'],
    oracle: ['hub/src/services/x.ts'],
    sha256: { 'hub/test/x.test.ts': hash('1'), 'hub/src/services/x.ts': hash('2') },
    ...overrides
  })
  const files = {
    brief: `Put the hub somewhere the officers can try it.\n\n${GRIDDLE_LINE}\n`,
    contract: '- `HUB_UAT_MODE` set to `1` is the switch\n- `/uat-access` is the passphrase page\n',
    allowed: 'hub/src/**\nhub/test/**\nhub/src/**/*.test.ts\n'
  }

  test('a griddle open task passes and names griddle-6-style paths nowhere', async () => {
    assert.deepEqual(await check('griddle-7', { manifest: manifest(), files }), [])
  })

  test('a griddle open task is held to the name-only rule and to the note rules', async () => {
    const contract = `${files.contract}- \`hub/src/proxy.ts\`\n- \`run(a, b)\`\n`
    const errors = await check('griddle-7', { manifest: manifest(), files: { ...files, contract } })
    assert.ok(errors.some(e => e.includes('names the source path hub/src/proxy.ts')), errors.join('\n'))
    assert.ok(errors.some(e => /holds a code span with a signature/.test(e)), errors.join('\n'))
  })

  test('a griddle open task\'s name-only problem is reported once', async () => {
    const contract = `${files.contract}- no code here\n`
    const errors = await check('griddle-7', { manifest: manifest(), files: { ...files, contract } })
    assert.deepEqual(errors.filter(e => /line 3 is a list item with no code span/.test(e)), ['griddle-7: contract.md line 3 is a list item with no code span: "- no code here"'])
  })
})

describe('the name-only rule is one function', () => {
  test('nameOnlyProblems reports the line, as griddle\'s rule did', () => {
    const problems = nameOnlyProblems('# H\n\n- `a`\nplain words\n')
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^contract\.md line 4 is not blank, a heading or a list item/)
  })

  test('griddle\'s rule prefixes the task id to the shared messages', async () => {
    const out = await griddleRules.validateTask({ id: 'griddle-1', text: { contract: '- no code here\n' } })
    assert.deepEqual(out, ['griddle-1: contract.md line 1 is a list item with no code span: "- no code here"'])
    assert.deepEqual(await griddleRules.validateTask({ id: 'griddle-1', text: {} }), [])
  })
})

describe('the shipped catalog', () => {
  test('still reports no problem', async () => {
    assert.deepEqual(await validateCatalog(CODE_ROOT), [])
  })
})
