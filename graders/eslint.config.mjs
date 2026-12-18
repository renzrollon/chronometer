// The config of the complexity graders (outcome-grading: Static deltas, Lint packages at their pins;
// measure-code-quality design 3, 4). Run with `eslint --no-config-lookup -c graders/eslint.config.mjs`,
// so a config inside the run tree is never read, and `noInlineConfig` makes every inline
// `eslint-disable` comment in the run's code count for nothing. Test code and the canonical
// artifact paths are out of scope: an arm adding tests or specs must not move a number.
//
// Three rules, each on every JavaScript and TypeScript file type (`.js .mjs .cjs .jsx .ts .mts
// .cts .tsx`):
//
//   complexity                      at a maximum of 0, so ESLint reports every function with its
//                                   cyclomatic complexity ("... has a complexity of N. Maximum
//                                   allowed is 0."); graders/static.mjs reads the per-file maximum
//                                   from those messages.
//   sonarjs/cognitive-complexity    at 0, so every function with a value above 0 is reported.
//   chronometer/spans               the inline rule below: one message per file that holds the
//                                   functions with their spans and, per code line, the innermost
//                                   function of each of its tokens (see `spansOf`).
//
// This is the one tracked file that names the lint packages, and only the `eslint` program runs it
// (design D1). The plugin and the parser are resolved from the real path of that program, so they
// are the ones the setup installed beside it, and `typescript` is the one both of them load. No
// module of the harness imports them. Their pins are in graders/static-tools.json, and
// graders/static.mjs checks the versions found before it trusts a number.

import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'

import { ARTIFACT_GLOBS } from '../lib/artifact-paths.mjs'

const fromEslint = createRequire(realpathSync(process.argv[1]))

function load(name) {
  try {
    return fromEslint(name)
  } catch (error) {
    throw new Error(`graders/eslint.config.mjs: cannot load ${name} from the eslint at ${process.argv[1]}: ${error.message}`)
  }
}

const sonarjs = load('eslint-plugin-sonarjs')
const typescriptParser = load('@typescript-eslint/parser')

/** The inline rule's name as `ruleId` in eslint's output. graders/static.mjs exports the same string. */
const SPANS_RULE = 'spans'

/**
 * The node whose start is where a function starts: the definition around a function that is the
 * direct value of a method, an accessor, a class field or an object property (ESLint places its
 * messages at the start of that definition, which lies before the function), else the function.
 */
function definitionOf(node) {
  const parent = node.parent
  if (!parent) return node
  if ((parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition' || parent.type === 'Property') && parent.value === node) return parent
  return node
}

const FUNCTION_SELECTOR = ':matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression)'

const spans = {
  meta: {
    type: 'problem',
    schema: [],
    // the whole payload is the one placeholder: it is substituted once and never read again
    messages: { spans: '{{ json }}' }
  },
  create(context) {
    const sourceCode = context.sourceCode
    const found = []
    return {
      [FUNCTION_SELECTOR](node) {
        const start = definitionOf(node)
        found.push({ start: start.range[0], end: node.range[1], startLoc: start.loc.start, endLoc: node.loc.end })
      },
      'Program:exit'() {
        // outer functions first: by start, then the longer first
        found.sort((a, b) => a.start - b.start || b.end - a.end)
        found.forEach((fn, index) => {
          fn.id = index + 1
        })
        const tokens = {}
        const stack = []
        let next = 0
        for (const token of sourceCode.ast.tokens) {
          const [from, to] = token.range
          while (next < found.length && found[next].start <= from) {
            const entering = found[next++]
            while (stack.length > 0 && stack[stack.length - 1].end < entering.end) stack.pop()
            stack.push(entering)
          }
          while (stack.length > 0 && stack[stack.length - 1].end < to) stack.pop()
          const owner = stack.length > 0 ? stack[stack.length - 1].id : null
          // a token covers every line from its first to its last; a blank line is no code line
          // a token that ends at column 0 of a line (a text node of JSX) covers nothing of that line
          const last = token.loc.end.column === 0 && token.loc.end.line > token.loc.start.line ? token.loc.end.line - 1 : token.loc.end.line
          for (let line = token.loc.start.line; line <= last; line += 1) {
            if (sourceCode.lines[line - 1].trim() === '') continue
            if (tokens[line] === undefined) tokens[line] = []
            tokens[line].push(owner)
          }
        }
        const payload = {
          functions: found.map((fn) => ({
            id: fn.id,
            start: { line: fn.startLoc.line, column: fn.startLoc.column + 1 },
            end: { line: fn.endLoc.line, column: fn.endLoc.column + 1 }
          })),
          tokens
        }
        context.report({ loc: { line: 1, column: 0 }, messageId: 'spans', data: { json: JSON.stringify(payload) } })
      }
    }
  }
}

const JS = ['**/*.js', '**/*.mjs']
const CJS = ['**/*.cjs']
const JSX = ['**/*.jsx']
const TS = ['**/*.ts', '**/*.mts']
const CTS = ['**/*.cts']
const TSX = ['**/*.tsx']

const plugins = { sonarjs, chronometer: { rules: { [SPANS_RULE]: spans } } }
const linterOptions = { noInlineConfig: true, reportUnusedDisableDirectives: 'off' }
const rules = {
  complexity: ['error', { max: 0 }],
  'sonarjs/cognitive-complexity': ['error', 0],
  [`chronometer/${SPANS_RULE}`]: 'error'
}

// no `project` or `projectService`: the parser reads no tsconfig of the tree under test
const typescript = (sourceType, jsx) => ({ parser: typescriptParser, ecmaVersion: 'latest', sourceType, parserOptions: { ecmaFeatures: { jsx } } })
const javascript = (sourceType, jsx) => ({ ecmaVersion: 'latest', sourceType, parserOptions: { ecmaFeatures: { jsx } } })

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/.git/**',
      '**/test/**',
      '**/tests/**',
      '**/*.test.*',
      '**/*.spec.*',
      ...ARTIFACT_GLOBS
    ]
  },
  { files: JS, languageOptions: javascript('module', false), linterOptions, plugins, rules },
  { files: CJS, languageOptions: javascript('commonjs', false), linterOptions, plugins, rules },
  { files: JSX, languageOptions: javascript('module', true), linterOptions, plugins, rules },
  { files: TS, languageOptions: typescript('module', false), linterOptions, plugins, rules },
  { files: CTS, languageOptions: typescript('commonjs', false), linterOptions, plugins, rules },
  { files: TSX, languageOptions: typescript('module', true), linterOptions, plugins, rules }
]
