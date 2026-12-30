// lib/grid-file.mjs (change prepare-spec-backed-3; spec problem-count "The grid is stored and a cell
// is not run twice"; design 8), the one place that names the schema of a task's grid.
//
//   GRID_SCHEMA                    'chronometer.grid/1'
//   readGridFile(file)             the parsed file, or null when it is absent or cannot be used
//   gridFileProblem(file)          null when usable or absent, else a reason that names the file's name
//   writeGridFile(file, data)      writes `{ schema, ...data }` as a new file that takes the old one's
//                                  place, making the folders it needs

import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'

const load = () => import('../lib/grid-file.mjs')

const root = mkdtempSync(join(tmpdir(), 'grid-file-'))
after(() => rmSync(root, { recursive: true, force: true }))

let counter = 0
const gridPath = () => {
  counter += 1
  return join(root, `results-${counter}`, 'rx', 'grid', 'T5.json')
}

test('a write holds the schema chronometer.grid/1 and reads back', async () => {
  const { GRID_SCHEMA, readGridFile, gridFileProblem, writeGridFile } = await load()
  const file = gridPath()
  assert.equal(GRID_SCHEMA, 'chronometer.grid/1')
  assert.equal(readGridFile(file), null)
  assert.equal(gridFileProblem(file), null)
  writeGridFile(file, { task: 'T5', passes: {} })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { schema: GRID_SCHEMA, task: 'T5', passes: {} })
  assert.deepEqual(readGridFile(file), { schema: GRID_SCHEMA, task: 'T5', passes: {} })
  assert.equal(gridFileProblem(file), null)
})

test('a write is a whole new file that takes the old one\'s place, with nothing left beside it', async () => {
  const { readGridFile, writeGridFile } = await load()
  const file = gridPath()
  writeGridFile(file, { task: 'T5', passes: {} })
  const before = readFileSync(file, 'utf8')
  const kept = join(root, `kept-${counter}.json`)
  linkSync(file, kept)
  writeGridFile(file, { task: 'T6', passes: {} })
  assert.equal(readFileSync(kept, 'utf8'), before, 'the old file was written in place')
  assert.equal(readGridFile(file).task, 'T6')
  assert.deepEqual(readdirSync(dirname(file)), ['T5.json'])
})

for (const [label, body, why] of [
  ['not JSON', '{"schema":"chronometer.grid/1",', /not JSON/],
  ['of another schema', JSON.stringify({ schema: 'chronometer.grid/2', passes: {} }), /chronometer\.grid\/2/],
  ['not an object', '[1]', /object/]
]) {
  test(`a file that is ${label} reads as a problem with its reason`, async () => {
    const { readGridFile, gridFileProblem } = await load()
    const file = gridPath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
    assert.equal(readGridFile(file), null)
    assert.match(gridFileProblem(file), /T5\.json/)
    assert.match(gridFileProblem(file), why)
    assert.equal(readFileSync(file, 'utf8'), body)
  })
}
