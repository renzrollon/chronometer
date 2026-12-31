// The import reader of the task precheck (task-catalog "The precheck compares the contract with the
// imports"; design D28). Pure text work: nothing here runs a test or touches the disk.
//
//   readImports(text)                     -> [{ specifier, names, kinds }]
//     every relative module a test file reaches for, with the names it takes from it. `names` holds
//     each named import as the module exports it (the part before `as`), `default` for a default
//     import; a namespace import, a side-effect import, a dynamic `import()`, `require` and a
//     `vi.mock` name no export. A path in quotes or in a backtick literal with no `${}` is read. A
//     type-only import is left out: it cannot fail a test.
//   readSpecifiers(text)                  -> { specifiers: string[], nonLiteral: number }
//     every module a text names, by any kind of path and type-only ones too, through a static import,
//     a re-export, `import()`, `require` or a `vi`/`jest` mock call, and how many of those calls name
//     none by a string literal. A probe is checked with it (answer-review: A probe names each module
//     by a literal).
//   readExports(text)                     -> Set<string>
//     the names a module exports directly. A name that only an `export *` re-exports is not in it,
//     so the contract has to name it; naming something twice costs nothing.
//   resolveModule({ from, specifier, held }) -> { path, held }
//     the checkout-relative path a relative specifier points at. `held(path)` says whether the
//     snapshot has that file; the first of the specifier as written, a TypeScript source for a
//     `.js` specifier, an added extension and an `index` file that it holds is the answer. When none
//     is held, `path` is the specifier resolved as written and `held` is false.
//   checkContract({ task, contract, imports, ... }) -> string[]
//     what the contract leaves out, one message per path or name, each beginning `<task>: `. For an
//     open task (`open: true`) the contract counts as empty: the hidden tests may load only what the
//     snapshot holds and the files listed under `entry`, which are exempt by path and by every name
//     imported from them (task-catalog "Open tasks are tested through existing entry points"). A
//     module it does not hold fails there wherever it is, outside the source paths too; only a file
//     under the test paths (a helper the hidden tests bring) is exempt.
//   readImportStyles(text)                -> { static: string[], dynamic: string[], nonLiteral: number }
//     the relative specifiers a test file loads statically and by a literal `import()`, and how many
//     `import()` calls take anything but a string literal.
//   entryImportProblems({ task, file, text, entry, held }) -> string[]
//     a static import of an `entry` file, and a dynamic import whose path is not a literal
//     (task-catalog "Entry files are loaded inside a test").

import { posix } from 'node:path'

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TS_FOR = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'] }
const IDENT = /^[A-Za-z_$][\w$]*$/

const LINE_COMMENT = /(^|[^:'"`\\])\/\/[^\n]*/g
// As LINE_COMMENT, and a third slash starts no comment either, so `file:///x` stays whole.
const LINE_COMMENT_AFTER_URL = /(^|[^:'"`\\/])\/\/[^\n]*/g

/** Comments out of the way, so a commented-out import is not read. Strings holding `//` are kept whole. */
function withoutComments(text, lineComment = LINE_COMMENT) {
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(lineComment, '$1')
}

// The forms of an import, shared by readImports, readImportStyles and readSpecifiers.
const IMPORT_FROM = /\bimport\s+(type\s+)?([^'";]*?)\s*\bfrom\s*(['"])([^'"\n]+)\3/g
const EXPORT_FROM = /\bexport\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s*from\s*(['"])([^'"\n]+)\3/g
const SIDE_EFFECT_IMPORT = /\bimport\s*(['"])([^'"\n]+)\1/g
const MOCK_CALL = String.raw`\b(?:vi|jest)\.(?:mock|doMock|importActual|importMock|requireActual)`

/** The string literal that is the whole first argument at the start of `rest`, or null. */
function literalArgument(rest) {
  const quoted = /^(['"])([^'"\n]*)\1\s*[,)]/.exec(rest)
  if (quoted) return quoted[2]
  return /^`([^`$\n]*)`\s*[,)]/.exec(rest)?.[1] ?? null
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
  for (const m of source.matchAll(IMPORT_FROM)) {
    add(m[4], m[1] ? [] : clauseNames(m[2]))
  }
  for (const m of source.matchAll(EXPORT_FROM)) {
    add(m[4], m[1] || m[2].startsWith('*') ? [] : bracedNames(m[2].slice(1, -1)))
  }
  for (const m of source.matchAll(SIDE_EFFECT_IMPORT)) add(m[2], [])
  for (const m of source.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*[,)]/g)) add(m[2], [])
  for (const m of source.matchAll(/\b(?:import|require)\s*\(\s*`([^`$\n]+)`\s*[,)]/g)) add(m[1], [])
  for (const m of source.matchAll(new RegExp(String.raw`${MOCK_CALL}\s*\(\s*(['"])([^'"\n]+)\1`, 'g'))) add(m[2], [])
  for (const m of source.matchAll(new RegExp(MOCK_CALL + String.raw`\s*\(\s*\`([^\`$\n]+)\``, 'g'))) add(m[1], [])
  return [...found.values()]
}

/**
 * How a test file loads its relative modules. `static` holds the specifiers of `import ... from`,
 * `export ... from` and a side-effect `import`, type-only ones left out (they are erased); `dynamic`
 * holds those of an `import()` with a literal path; `nonLiteral` counts the `import()` calls whose
 * argument is not a string literal, which cannot be checked against the snapshot.
 */
export function readImportStyles(text) {
  const source = withoutComments(text)
  const statics = new Set()
  const dynamic = new Set()
  for (const m of source.matchAll(IMPORT_FROM)) {
    if (!m[1] && isRelative(m[4])) statics.add(m[4])
  }
  for (const m of source.matchAll(EXPORT_FROM)) {
    if (!m[1] && isRelative(m[4])) statics.add(m[4])
  }
  for (const m of source.matchAll(SIDE_EFFECT_IMPORT)) if (isRelative(m[2])) statics.add(m[2])
  let nonLiteral = 0
  for (const m of source.matchAll(/\bimport\s*\(\s*/g)) {
    const literal = literalArgument(source.slice(m.index + m[0].length))
    if (literal === null) nonLiteral += 1
    else if (isRelative(literal)) dynamic.add(literal)
  }
  return { static: [...statics], dynamic: [...dynamic], nonLiteral }
}

/** Every module a text names, of any kind of path, and the calls that name none by a literal. */
export function readSpecifiers(text) {
  const source = withoutComments(text, LINE_COMMENT_AFTER_URL)
  const specifiers = new Set()
  for (const m of source.matchAll(IMPORT_FROM)) specifiers.add(m[4])
  for (const m of source.matchAll(EXPORT_FROM)) specifiers.add(m[4])
  for (const m of source.matchAll(SIDE_EFFECT_IMPORT)) specifiers.add(m[2])
  let nonLiteral = 0
  // A method of that name (`menu.import(rows)`) loads nothing; a spread `...require(x)` does.
  const load = String.raw`(?<!(?<!\.\.)\.)\b(?:import|require)\s*\(\s*`
  // A mock call may carry a type argument, as `vi.importActual<Menu>('./menu')` does.
  const mock = MOCK_CALL + String.raw`\s*(?:<(?:[^<>]|<[^<>]*>)*>\s*)?\(\s*`
  for (const m of source.matchAll(new RegExp(`${load}|${mock}`, 'g'))) {
    const rest = source.slice(m.index + m[0].length)
    const literal = literalArgument(rest)
    if (literal !== null) specifiers.add(literal)
    // `vi.mock(import('./x'))`: the inner call names the module, and is read as a call of its own.
    else if (!(/\b(?:vi|jest)\./.test(m[0]) && /^import\s*\(/.test(rest))) nonLiteral += 1
  }
  return { specifiers: [...specifiers], nonLiteral }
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

const stemOf = path => {
  const ext = posix.extname(path)
  return CODE_EXTENSIONS.includes(ext) ? path.slice(0, -ext.length) : path
}

/** True when a checkout-relative path is one of the `entry` files, with or without its extension. */
export function isEntryPath(entry, path) {
  const stem = stemOf(path)
  return (entry ?? []).some(file => file === path || stemOf(file) === stem)
}

/**
 * What an open task's hidden file does with its `entry` files and with paths it does not give as
 * literals: a static import of an entry file stops the whole file from loading on a snapshot that
 * lacks it, and a path that is not a literal cannot be checked at all.
 */
export function entryImportProblems({ task, file, text, entry, held }) {
  const problems = []
  const styles = readImportStyles(text)
  for (const specifier of styles.static) {
    const resolved = resolveModule({ from: file, specifier, held })
    if (isEntryPath(entry, resolved.path)) {
      problems.push(`${task}: ${file} imports the entry file ${resolved.path} statically; an entry file is loaded inside a test, with a dynamic import() of a literal path`)
    }
  }
  if (styles.nonLiteral > 0) {
    problems.push(`${task}: ${file} has ${styles.nonLiteral} dynamic import() call${styles.nonLiteral === 1 ? '' : 's'} whose path is not a literal; it cannot be checked, so load a module with a literal path`)
  }
  return problems
}

/**
 * What `contract` leaves out of the imports of the hidden tests.
 *
 * @param {object} o
 * @param {string} o.task
 * @param {string} o.contract                    the text of contract.md
 * @param {{ file: string, specifier: string, names: string[] }[]} o.imports  every relative import of every hidden test
 * @param {(path: string) => boolean} o.held     does the snapshot hold this file
 * @param {(path: string) => string|null} o.readHeld  the text of a held file, null when it cannot be read
 * @param {(path: string) => boolean} o.inSource is the path under the target's source paths
 * @param {(path: string) => boolean} o.inTests  is the path a test file, or under the test paths
 * @param {boolean} [o.open]                     an open task: the contract counts as empty
 * @param {string[]} [o.entry]                   an open task's entry files, exempt by path and by name
 */
export function checkContract({ task, contract, imports, held, readHeld, inSource, inTests, open = false, entry = [] }) {
  const problems = []
  const seen = new Set()
  const say = (key, message) => {
    if (seen.has(key)) return
    seen.add(key)
    problems.push(`${task}: ${message}`)
  }
  const text = open ? '' : contract
  for (const item of imports) {
    if (!isModuleSpecifier(item.specifier)) continue
    const target = resolveModule({ from: item.file, specifier: item.specifier, held })
    if (open && isEntryPath(entry, target.path)) continue
    if (inTests(target.path)) continue
    if (open && !target.held) {
      // Before the source-path test: an open task's tests load nothing the snapshot lacks, wherever it is.
      say(`path ${target.path}`, `${item.file} imports ${target.path}, which the snapshot does not hold and entry does not list; an open task's hidden tests load only what the snapshot holds`)
      continue
    }
    if (!inSource(target.path)) continue
    if (!target.held) {
      if (!namesPath(text, target.path)) say(`path ${target.path}`, `contract.md does not name the module ${target.path}, which ${item.file} imports and the snapshot does not hold`)
      for (const name of item.names) {
        if (!namesExport(text, name)) say(`name ${target.path} ${name}`, `contract.md does not name ${name}, which ${item.file} imports from ${target.path}`)
      }
      continue
    }
    const heldText = item.names.length > 0 ? readHeld(target.path) : ''
    if (heldText === null) {
      say(`read ${target.path}`, `${target.path}, which ${item.file} imports, is held by the snapshot but could not be read, so its exports were not checked`)
      continue
    }
    const exported = readExports(heldText)
    for (const name of item.names) {
      if (exported.has(name) || namesExport(text, name)) continue
      if (open) say(`name ${target.path} ${name}`, `${item.file} imports ${name} from ${target.path}, which the snapshot does not export there; an open task's hidden tests load only what the snapshot exports`)
      else say(`name ${target.path} ${name}`, `contract.md does not name ${name}, which ${item.file} imports from ${target.path} and the snapshot does not export there`)
    }
  }
  return problems
}
