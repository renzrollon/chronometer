// The import reader of the task precheck (lib/hidden-imports.mjs; design D28). Hand-written text only.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkContract, namesExport, namesPath, readExports, readImports, resolveModule } from '../lib/hidden-imports.mjs'

test('readImports reads names, wrapped imports, re-exports and dynamic imports, and skips packages, types and comments', () => {
  const text = [
    "import { test } from 'node:test'",
    "import { a, b as c, type T } from './x.js'",
    "import d, * as ns from '../y'",
    "import type { Q } from './q'",
    'import {',
    '  e,',
    '  f',
    "} from './z'",
    "import './side'",
    "export { g } from './g'",
    "// import { no } from './no'",
    "const h = await import('./h')",
    "vi.mock('./m')"
  ].join('\n')
  assert.deepEqual(readImports(text), [
    { specifier: './x.js', names: ['a', 'b'] },
    { specifier: '../y', names: ['default'] },
    { specifier: './q', names: [] },
    { specifier: './z', names: ['e', 'f'] },
    { specifier: './g', names: ['g'] },
    { specifier: './side', names: [] },
    { specifier: './h', names: [] },
    { specifier: './m', names: [] }
  ])
})

test('readExports counts direct exports only, so an `export *` names nothing', () => {
  const text = "export const a = 1\nexport function b() {}\nexport { c as d, e }\nexport default x\nexport * from './z'\n"
  assert.deepEqual([...readExports(text)].sort(), ['a', 'b', 'd', 'default', 'e'])
})

test('resolveModule finds a held TypeScript source for a .js specifier, an index file, and falls back to the written path', () => {
  const held = new Set(['hub/src/a.ts', 'hub/src/dir/index.ts'])
  const has = path => held.has(path)
  assert.deepEqual(resolveModule({ from: 'hub/test/t.test.ts', specifier: '../src/a.js', held: has }), { path: 'hub/src/a.ts', held: true })
  assert.deepEqual(resolveModule({ from: 'hub/test/t.test.ts', specifier: '../src/dir', held: has }), { path: 'hub/src/dir/index.ts', held: true })
  assert.deepEqual(resolveModule({ from: 'hub/test/t.test.ts', specifier: '../src/new', held: has }), { path: 'hub/src/new', held: false })
})

test('namesPath and namesExport match whole paths and words only', () => {
  assert.ok(namesPath('## hub/src/new.ts', 'hub/src/new'))
  assert.ok(!namesPath('hub/src/newer.ts', 'hub/src/new'))
  assert.ok(!namesPath('xhub/src/new.ts', 'hub/src/new'))
  assert.ok(namesExport('- `confirm(ids)`', 'confirm'))
  assert.ok(!namesExport('confirmMany', 'confirm'))
})

test('checkContract names an unresolved module, an unexported name, and skips test helpers and packages', () => {
  const held = path => path === 'hub/src/a.ts'
  const common = {
    task: 'g-1',
    held,
    readHeld: () => 'export const known = 1\nexport * from "./other"\n',
    inSource: path => path.startsWith('hub/src/'),
    inTests: path => path.startsWith('hub/test/')
  }
  const imports = [
    { file: 'hub/test/t.test.ts', specifier: '../src/a.js', names: ['known', 'viaStar'] },
    { file: 'hub/test/t.test.ts', specifier: '../src/b.js', names: ['made'] },
    { file: 'hub/test/t.test.ts', specifier: './helper.js', names: ['help'] }
  ]
  const problems = checkContract({ ...common, contract: '', imports })
  assert.equal(problems.length, 3, problems.join('\n'))
  assert.ok(problems.some(p => p.includes('viaStar') && p.includes('hub/src/a.ts')))
  assert.ok(problems.some(p => p.includes('hub/src/b.js') && p.startsWith('g-1: ')))
  assert.deepEqual(checkContract({ ...common, contract: '`viaStar`, hub/src/b.ts, `made`', imports }), [])
})
