// The import reader of the task precheck (task-catalog "The precheck compares the contract with the
// imports"; design D28). Pure text work: nothing here runs a test or touches the disk.
//
//   readImports(text)                     -> [{ specifier, names, kinds }]
//     every relative module a test file reaches for, with the names it takes from it. `names` holds
//     each named import as the module exports it (the part before `as`), `default` for a default
//     import; a namespace import, a side-effect import, a dynamic `import()`, `require` and a
//     `vi.mock` name no export. A type-only import is left out: it cannot fail a test.
//   readExports(text)                     -> Set<string>
//     the names a module exports directly. A name that only an `export *` re-exports is not in it,
//     so the contract has to name it; naming something twice costs nothing.
//   resolveModule({ from, specifier, held }) -> { path, held }
//     the checkout-relative path a relative specifier points at. `held(path)` says whether the
//     snapshot has that file; the first of the specifier as written, a TypeScript source for a
//     `.js` specifier, an added extension and an `index` file that it holds is the answer. When none
//     is held, `path` is the specifier resolved as written and `held` is false.
//   checkContract({ task, contract, imports, ... }) -> string[]
//     what the contract leaves out, one message per path or name, each beginning `<task>: `.

import { posix } from 'node:path'

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TS_FOR = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'] }
const IDENT = /^[A-Za-z_$][\w$]*$/

/** Comments out of the way, so a commented-out import is not read. Strings holding `//` are kept whole. */
function withoutComments(text) {
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
}

const isRelative = specifier => specifier.startsWith('./') || specifier.startsWith('../')

/** The names a `{ a, b as c, type d }` list takes, as the module exports them. */
function bracedNames(list) {
  const names = []
  for (const part of list.split(',')) {
    const entry = part.trim()
    if (entry === '' || /^type\s/.test(entry)) continue
    const original = entry.split(/\s+as\s+/)[0].trim()
    if (IDENT.test(original)) names.push(original)
  }
  return names
}

/** The names an import clause (`d`, `{ a }`, `d, { a }`, `* as ns`) takes from its module. */
function clauseNames(clause) {
  const names = []
  const braces = /\{([^}]*)\}/.exec(clause)
  const rest = (braces ? clause.replace(braces[0], '') : clause).trim().replace(/,\s*$/, '').trim()
  if (/^[A-Za-z_$][\w$]*\s*(?:,|$)/.test(rest)) names.push('default')
  if (braces) names.push(...bracedNames(braces[1]))
  return names
}

/** Every relative import of a test file, merged by specifier. */
export function readImports(text) {
  const source = withoutComments(text)
  const found = new Map()
  const add = (specifier, names) => {
    if (!isRelative(specifier)) return
    const entry = found.get(specifier) ?? { specifier, names: [] }
    for (const name of names) if (!entry.names.includes(name)) entry.names.push(name)
    found.set(specifier, entry)
  }
  for (const m of source.matchAll(/\bimport\s+(type\s+)?([^'";]*?)\s*\bfrom\s*(['"])([^'"\n]+)\3/g)) {
    add(m[4], m[1] ? [] : clauseNames(m[2]))
  }
  for (const m of source.matchAll(/\bexport\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s*from\s*(['"])([^'"\n]+)\3/g)) {
    add(m[4], m[1] || m[2].startsWith('*') ? [] : bracedNames(m[2].slice(1, -1)))
  }
  for (const m of source.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/g)) add(m[2], [])
  for (const m of source.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) add(m[2], [])
  for (const m of source.matchAll(/\b(?:vi|jest)\.(?:mock|doMock|importActual|importMock|requireActual)\s*\(\s*(['"])([^'"\n]+)\1/g)) add(m[2], [])
  return [...found.values()]
}

/** The names a module exports directly. */
export function readExports(text) {
  const source = withoutComments(text)
  const names = new Set()
  for (const m of source.matchAll(/\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function\s*\*?|class|abstract\s+class|const|let|var|enum|interface|type|namespace)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1])
  if (/\bexport\s+default\b/.test(source)) names.add('default')
  for (const m of source.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const entry = part.trim()
      if (entry === '') continue
      const exported = entry.split(/\s+as\s+/).pop().trim()
      if (IDENT.test(exported)) names.add(exported)
    }
  }
  return names
}

/** True when a specifier names a source module: no extension, or a code one. Assets and data are not asked of the contract. */
export function isModuleSpecifier(specifier) {
  const ext = posix.extname(specifier)
  return ext === '' || CODE_EXTENSIONS.includes(ext)
}

/** The checkout-relative path a relative specifier of the file `from` points at. */
export function resolveModule({ from, specifier, held }) {
  const written = posix.normalize(posix.join(posix.dirname(from), specifier))
  const ext = posix.extname(written)
  const stem = CODE_EXTENSIONS.includes(ext) ? written.slice(0, -ext.length) : written
  const candidates = [written]
  for (const swap of TS_FOR[ext] ?? []) candidates.push(stem + swap)
  if (!CODE_EXTENSIONS.includes(ext)) {
    for (const extension of CODE_EXTENSIONS) candidates.push(written + extension)
    for (const extension of CODE_EXTENSIONS) candidates.push(posix.join(written, `index${extension}`))
  }
  for (const candidate of candidates) if (held(candidate)) return { path: candidate, held: true }
  return { path: written, held: false }
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** True when the contract holds the path, with or without its extension. */
export function namesPath(contract, path) {
  const ext = posix.extname(path)
  const stem = CODE_EXTENSIONS.includes(ext) ? path.slice(0, -ext.length) : path
  return new RegExp(`(?<![\\w/.-])${escape(stem)}(?![\\w/-])`).test(contract)
}

/** True when the contract holds the name as a word. */
export function namesExport(contract, name) {
  return new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(contract)
}

/**
 * What `contract` leaves out of the imports of the hidden tests.
 *
 * @param {object} o
 * @param {string} o.task
 * @param {string} o.contract                    the text of contract.md
 * @param {{ file: string, specifier: string, names: string[] }[]} o.imports  every relative import of every hidden test
 * @param {(path: string) => boolean} o.held     does the snapshot hold this file
 * @param {(path: string) => string|null} o.readHeld  the text of a held file
 * @param {(path: string) => boolean} o.inSource is the path under the target's source paths
 * @param {(path: string) => boolean} o.inTests  is the path a test file, or under the test paths
 */
export function checkContract({ task, contract, imports, held, readHeld, inSource, inTests }) {
  const problems = []
  const seen = new Set()
  const say = (key, message) => {
    if (seen.has(key)) return
    seen.add(key)
    problems.push(`${task}: ${message}`)
  }
  for (const entry of imports) {
    if (!isModuleSpecifier(entry.specifier)) continue
    const target = resolveModule({ from: entry.file, specifier: entry.specifier, held })
    if (inTests(target.path) || !inSource(target.path)) continue
    if (!target.held) {
      if (!namesPath(contract, target.path)) say(`path ${target.path}`, `contract.md does not name the module ${target.path}, which ${entry.file} imports and the snapshot does not hold`)
      for (const name of entry.names) {
        if (!namesExport(contract, name)) say(`name ${target.path} ${name}`, `contract.md does not name ${name}, which ${entry.file} imports from ${target.path}`)
      }
      continue
    }
    const exported = readExports(readHeld(target.path) ?? '')
    for (const name of entry.names) {
      if (exported.has(name) || namesExport(contract, name)) continue
      say(`name ${target.path} ${name}`, `contract.md does not name ${name}, which ${entry.file} imports from ${target.path} and the snapshot does not export there`)
    }
  }
  return problems
}
