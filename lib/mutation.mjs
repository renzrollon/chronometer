// Small faults planted in the lines an arm added, to say how much its own tests would notice
// (spec: outcome-grading "Mutation score"). Pure: no file is read and none of the code given runs here;
// Node's own type stripper is asked where the types of a TypeScript text are.
//
//   maskCode(text)                     the text with strings, comments and regular expressions blanked, same length
//   candidates({ path, text, lines })  every fault one of the added lines can carry
//   sample(list, max)                  a fixed choice of at most `max`, the same for the same code
//   applyFault(text, fault)            the text with that one fault in it
//
// A fault changes one token on one added line and leaves the file valid: a comparison moved by one or
// turned round, `&&` for `||`, a sign, a boolean, a whole number plus one, a dropped `!`, a guard that
// never fires. Nothing is planted in a string, a comment, a regular expression, an import or a type, so
// no wording is judged and no fault sits where the runner strips it. Some faults change nothing a test
// could see; they weigh on every arm alike, so a score is read against the other arms on the same task
// and never alone.

import { createHash } from 'node:crypto'
import * as nodeModule from 'node:module'

const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\breturn|\btypeof|\bcase|\bin|\bof|=>)\s*$/

/** Strings, template text, comments and regular expressions blanked with spaces; line ends and offsets stay. */
export function maskCode(text) {
  return maskBoth(text).masked
}

/** The masked text, and `words`: the same with each string kept as a word of `_`, so a type that is a string is still seen to be there. */
function maskBoth(text) {
  const out = [...text].length === text.length ? text.split('') : Array.from({ length: text.length }, (_, i) => text[i])
  const words = [...out]
  const blank = (from, to, word = ' ') => { for (let i = from; i < to; i += 1) if (out[i] !== '\n') { out[i] = ' '; words[i] = word } }
  // Each open `${` of a template literal: the depth of braces inside it, so its `}` is told from a block's.
  const templates = []
  let i = 0
  const templateText = from => {
    let j = from
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue }
      if (text[j] === '`') { blank(from, j + 1, '_'); return { next: j + 1, open: false } }
      if (text[j] === '$' && text[j + 1] === '{') { blank(from, j + 2, '_'); return { next: j + 2, open: true } }
      j += 1
    }
    blank(from, text.length, '_')
    return { next: text.length, open: false }
  }
  while (i < text.length) {
    const c = text[i]
    const two = text.slice(i, i + 2)
    if (two === '//') { let j = text.indexOf('\n', i); if (j === -1) j = text.length; blank(i, j); i = j; continue }
    if (two === '/*') { let j = text.indexOf('*/', i + 2); j = j === -1 ? text.length : j + 2; blank(i, j); i = j; continue }
    if (c === "'" || c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      j = Math.min(j + 1, text.length)
      blank(i, j, '_'); i = j; continue
    }
    if (c === '`') { const { next, open } = templateText(i + 1); blank(i, i + 1, '_'); if (open) templates.push(0); i = next; continue }
    if (templates.length) {
      if (c === '{') templates[templates.length - 1] += 1
      else if (c === '}') {
        if (templates.at(-1) === 0) { templates.pop(); const { next, open } = templateText(i + 1); blank(i, i + 1, '_'); if (open) templates.push(0); i = next; continue }
        templates[templates.length - 1] -= 1
      }
    }
    if (c === '/' && REGEX_BEFORE.test(out.slice(Math.max(0, i - 40), i).join(''))) {
      let j = i + 1
      let inClass = false
      while (j < text.length && text[j] !== '\n' && (inClass || text[j] !== '/')) {
        if (text[j] === '\\') j += 1
        else if (text[j] === '[') inClass = true
        else if (text[j] === ']') inClass = false
        j += 1
      }
      if (text[j] === '/') { j += 1; while (/[a-z]/.test(text[j] ?? '')) j += 1; blank(i, j); i = j; continue }
    }
    i += 1
  }
  return { masked: out.join(''), words: words.join('') }
}

// Neither form is JavaScript, so plain code has no such region.
const TYPE_DECLARATION = /(?<=^|[;{}])[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:declare[ \t]+)?(interface|type)[ \t]+[\p{L}_$][\p{L}\p{N}_$]*/gmu
// Where a type goes on over a line end: after one of these, or before one of those.
const TYPE_GOES_ON = /(?:=>|[=|&?:,.]|(?<![\w$.])(?:extends|keyof|typeof|readonly|infer|unique|asserts|is|new|abstract))$/
const TYPE_CONTINUES = /^\s*(?:[|&?:]|=>|\.(?!\d))/

/** The first offset from `from` on, outside every bracket, that `stop(char, offset)` accepts, or that closes a bracket opened before `from`; -1 without one. */
function outsideBrackets(words, from, stop) {
  let depth = 0
  for (let i = from; i < words.length; i += 1) {
    const c = words[i]
    if (depth === 0 && stop(c, i)) return i
    if ('([{<'.includes(c)) depth += 1
    else if (')]}'.includes(c) || (c === '>' && words[i - 1] !== '=')) {
      if (depth === 0) return i
      depth -= 1
    }
  }
  return -1
}

/** The `[from, to)` offsets of every `interface` and `type` declaration, over as many lines as each takes. */
function typeRegions(words) {
  const regions = []
  for (const match of words.matchAll(TYPE_DECLARATION)) {
    const after = match.index + match[0].length
    const toEnd = offset => (offset === -1 ? words.length : offset)
    if (match[1] === 'interface') {
      const open = outsideBrackets(words, after, c => '{;=)'.includes(c))
      if (words[open] === '{') regions.push([match.index, toEnd(outsideBrackets(words, open + 1, () => false)) + 1])
      continue
    }
    const equals = outsideBrackets(words, after, c => !'< \t\r\n'.includes(c))
    if (words[equals] !== '=') continue
    regions.push([match.index, toEnd(outsideBrackets(words, equals + 1, (c, i) =>
      c === ';' || (c === '\n' && !TYPE_GOES_ON.test(words.slice(equals, i).trimEnd()) && !TYPE_CONTINUES.test(words.slice(i)))))])
  }
  return regions
}

/** The masked text of one file with its type declarations blanked too. */
function maskTypes(text) {
  const { masked, words } = maskBoth(text)
  let out = masked
  for (const [from, to] of typeRegions(words)) out = out.slice(0, from) + out.slice(from, to).replace(/[^\n]/g, ' ') + out.slice(to)
  return out
}

/** The text with every type replaced by spaces, offsets kept; null where this Node cannot strip it, a `.tsx` or an enum say. */
function stripTypes(path, text) {
  if (!/\.(?:ts|mts|cts)$/.test(path) || typeof nodeModule.stripTypeScriptTypes !== 'function') return null
  try {
    return nodeModule.stripTypeScriptTypes(text, { mode: 'strip' })
  } catch {
    return null
  }
}

// Each rule finds its token in a masked line and gives the text that replaces it. Comparisons, `+` and `-`
// need spaces round them, so a type argument, an arrow and a sign are left alone.
const RULES = [
  { name: 'equality', pattern: /(?<![=!<>])(===|!==|==|!=)(?!=)/g, to: m => (m[0].startsWith('!') ? m[0].replace('!', '=') : m[0].replace('=', '!')) },
  { name: 'boundary', pattern: /(?<= )(<=|>=|<|>)(?= )/g, to: m => ({ '<': '<=', '<=': '<', '>': '>=', '>=': '>' })[m[0]] },
  { name: 'logic', pattern: /&&|\|\|/g, to: m => (m[0] === '&&' ? '||' : '&&') },
  { name: 'sign', pattern: /(?<=[\w)\]] )[+-](?= [\w(])/g, to: m => (m[0] === '+' ? '-' : '+') },
  { name: 'boolean', pattern: /(?<![\w$.])(?:true|false)(?![\w$:])/g, to: m => (m[0] === 'true' ? 'false' : 'true') },
  { name: 'number', pattern: /(?<![\w$.])\d[\d_]*(?![\w$.])/g, to: m => String(Number(m[0].replaceAll('_', '')) + 1) },
  { name: 'negation', pattern: /(?<![\w$)\]!])!(?=[\w$(])/g, to: () => '' }
]

const NOT_LOGIC = /^\s*(?:import\b|export\s+(?:\*|\{)|(?:export\s+)?(?:declare\s+)?(?:type|interface)\b)/

/** The offset just past the `)` that closes the `(` at `open` in one masked line, or -1. */
function closing(line, open) {
  let depth = 0
  for (let i = open; i < line.length; i += 1) {
    if (line[i] === '(') depth += 1
    else if (line[i] === ')' && (depth -= 1) === 0) return i
  }
  return -1
}

/**
 * The faults that the added `lines` (numbered from 1) of one file can carry.
 * @returns {{ path: string, line: number, column: number, length: number, rule: string, from: string, to: string }[]}
 */
export function candidates({ path, text, lines }) {
  const masked = maskTypes(text).split('\n')
  const source = text.split('\n')
  // What a declaration does not hold, a return type or an `as`, only the stripper can tell from code.
  const stripped = stripTypes(path, text)?.split('\n')
  const found = []
  for (const n of lines) {
    const line = masked[n - 1]
    if (line === undefined || NOT_LOGIC.test(line)) continue
    const add = (rule, column, from, to, token = from) => {
      if (stripped && !stripped[n - 1]?.startsWith(token, column)) return
      found.push({ path, line: n, column, length: from.length, rule, from, to })
    }
    for (const { name, pattern, to } of RULES) {
      for (const match of line.matchAll(pattern)) add(name, match.index, match[0], to(match))
    }
    // A guard that never fires: `if (x)` becomes `if (false && (x))`, on a line that holds the whole condition.
    for (const match of line.matchAll(/\bif \(/g)) {
      const open = match.index + 3
      const end = closing(line, open)
      if (end === -1) continue
      const condition = source[n - 1].slice(open, end + 1)
      // The condition may hold a type of its own, so only its bracket is looked for.
      add('guard', open, condition, `(false && ${condition})`, '(')
    }
  }
  return found
}

const keyOf = fault => createHash('sha256').update([fault.path, fault.rule, fault.line, fault.column, fault.from].join('\0')).digest('hex')

/** At most `max` of them, chosen by a hash of what each one is, so a rerun plants the same faults; in file order. */
export function sample(list, max) {
  return [...list]
    .map(fault => ({ fault, key: keyOf(fault) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .slice(0, max)
    .map(entry => entry.fault)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || a.column - b.column))
}

export function applyFault(text, fault) {
  const lines = text.split('\n')
  const line = lines[fault.line - 1]
  if (line?.slice(fault.column, fault.column + fault.length) !== fault.from) throw new Error(`${fault.path}:${fault.line} no longer holds ${JSON.stringify(fault.from)}`)
  lines[fault.line - 1] = line.slice(0, fault.column) + fault.to + line.slice(fault.column + fault.length)
  return lines.join('\n')
}

/** The figure: faults the suite noticed over faults planted, and the ones it missed. A fault that could not be judged is left out and counted. */
export function scoreOf(results) {
  const judged = results.filter(result => result.outcome === 'caught' || result.outcome === 'missed')
  const caught = judged.filter(result => result.outcome === 'caught').length
  return {
    planted: judged.length,
    caught,
    score: judged.length ? caught / judged.length : null,
    unjudged: results.length - judged.length,
    missed: judged.filter(result => result.outcome === 'missed').map(({ outcome: _outcome, ...fault }) => fault)
  }
}
