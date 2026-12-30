// The import reader of the task precheck (lib/hidden-imports.mjs; design D28). Hand-written text only.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import * as hiddenImports from '../lib/hidden-imports.mjs'
import { checkContract, namesExport, namesPath, readExports, readImports, readImportStyles, resolveModule } from '../lib/hidden-imports.mjs'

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

// readSpecifiers (answer-review: A probe names each module by a literal). It gives
// `{ specifiers, nonLiteral }`: every module a text names, of any kind of path, and how many calls
// name none by a literal. Read through the namespace, so the tests above load without it.
const specifiersOf = text => {
  const found = hiddenImports.readSpecifiers(text)
  return { specifiers: [...new Set(found.specifiers)].sort(), nonLiteral: found.nonLiteral }
}

const FORMS = {
  'a static import': s => `import { a } from '${s}'`,
  'a default import over several lines': s => `import a, {\n  b\n} from "${s}"`,
  'a re-export': s => `export { a } from '${s}'`,
  'a star re-export': s => `export * from '${s}'`,
  'a side-effect import': s => `import '${s}'`,
  'import()': s => `const m = await import('${s}')`,
  'import() of a backtick literal': s => `await import(\`${s}\`)`,
  require: s => `const m = require('${s}')`,
  'vi.mock': s => `vi.mock('${s}', () => ({}))`,
  'jest.mock': s => `jest.mock('${s}')`,
  'vi.importActual': s => `await vi.importActual('${s}')`
}

const SPECIFIERS = ['./near.mjs', '../far', 'some-package', '@scope/pkg/sub', '@/stock/new-module', '#internal', 'node:assert/strict', 'https://example.test/x.mjs', 'file:///abs/x.mjs', '/abs/x.mjs']

for (const [label, form] of Object.entries(FORMS)) {
  test(`readSpecifiers reads ${label}, whatever kind of path it names`, () => {
    for (const specifier of SPECIFIERS) {
      assert.deepEqual(specifiersOf(form(specifier)), { specifiers: [specifier], nonLiteral: 0 }, form(specifier))
    }
  })
}

test('readSpecifiers reads every specifier of one file and no commented-out one', () => {
  const text = [
    "import { test } from 'node:test'",
    "// import { no } from './no-line'",
    '/*',
    "const x = require('./no-block')",
    "vi.mock('@/no-mock')",
    '*/',
    "// await import(name)",
    "const url = 'http://example.test'; const y = require('./after-a-url')",
    'const here = import.meta.url',
    "test('t', async () => { await import('../src/menu.mjs') })"
  ].join('\n')
  assert.deepEqual(specifiersOf(text), { specifiers: ['../src/menu.mjs', './after-a-url', 'node:test'], nonLiteral: 0 })
})

test('readSpecifiers counts the calls that name no module by a literal', () => {
  const calls = [
    'await import(name)',
    "await import('./a-' + name)",
    'await import(`./${name}.mjs`)',
    'require(name)',
    'vi.mock(name)',
    'vi.doMock(`@/${name}`)',
    'jest.requireActual(paths[0])'
  ]
  for (const call of calls) assert.equal(specifiersOf(call).nonLiteral, 1, call)
  assert.equal(specifiersOf(calls.join('\n')).nonLiteral, calls.length)
})

test('readSpecifiers does not count a vi.mock of an import() of a literal', () => {
  assert.deepEqual(specifiersOf("vi.mock(import('./x'), () => ({}))"), { specifiers: ['./x'], nonLiteral: 0 })
})

// The guard: readSpecifiers shares the patterns of readImports, which must go on returning what it did.
test('readImports and readImportStyles give what they gave for texts that name other kinds of module', () => {
  const text = [
    "import { a } from './near.mjs'",
    "import b from 'some-package'",
    "export * from '../far'",
    "import '@/alias'",
    "const c = require('node:fs')",
    "const d = await import('./late')",
    'await import(name)',
    "vi.mock(import('./mocked'))",
    "vi.mock('#internal')",
    "// require('./no')"
  ].join('\n')
  assert.deepEqual(readImports(text), [
    { specifier: './near.mjs', names: ['a'] },
    { specifier: '../far', names: [] },
    { specifier: './late', names: [] },
    { specifier: './mocked', names: [] }
  ])
  assert.deepEqual(readImportStyles(text), { static: ['./near.mjs', '../far'], dynamic: ['./late', './mocked'], nonLiteral: 1 })
})
