// Task 2.4: the drift test for docs/operator-guide.md (spec: operator-guide; design D13, D16).
//
// The guide is prose, and prose drifts. This file reads the pins and the criterion ids from the code
// and the phase files, reads the guide, and fails on each place the two disagree. It runs no model
// and no network, and writes nothing.
//
// What it reads from the code (never restated here):
//   - `cli` of every phases/*.json;
//   - every `pins.*` of every arms/*/arm.json, except an arm's own plugin-version pin (the key equal to the
//     arm's name, such as `interlock`, `pstack` or `superpowers`), which the clone checks and the operator
//     does not install;
//   - STATIC_TOOLS (graders/static-tools.json, through graders/static.mjs);
//   - `engines.node` of package.json;
//   - BASELINE_TAG, BASELINE_COMMIT and TASK_SOURCE_COMMIT;
//   - the criterion ids the graders can emit, by scanning for `criterion('<id>'`, `const id = '<id>'` and
//     `id: '<id>'` literals, with the scan asserted to find at least 12 so a refactor that breaks it fails
//     loudly instead of passing with nothing to check;
//   - ROW_IDS (bin/doctor.mjs), WORK_ROOT_PATTERNS and TMP_PATTERNS (bin/clean.mjs), USAGE_LIMIT_EXIT
//     (bin/run.mjs) and every phase's `authVar`.
//
// The pins are also checked in README.md and docs/workflow-test-plan.md, which restate them.
//
// A command block is a fenced block. A profile block is a command block that redirects into
// ~/.zprofile, ~/.bash_profile or ~/.profile.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { TMP_PATTERNS, WORK_ROOT_PATTERNS } from '../bin/clean.mjs'
import { ROW_IDS } from '../bin/doctor.mjs'
import { USAGE_LIMIT_EXIT } from '../bin/run.mjs'
import { STATIC_TOOLS } from '../graders/static.mjs'
import { TASK_SOURCE_COMMIT } from '../lib/catalog.mjs'
import { BASELINE_COMMIT, BASELINE_TAG } from '../targets/kettle/snapshot.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (...parts) => readFileSync(join(REPO, ...parts), 'utf8')
const readJson = (...parts) => JSON.parse(read(...parts))

const GUIDE = read('docs', 'operator-guide.md')
const GUIDE_LINES = GUIDE.split('\n')

// --- reading the guide ------------------------------------------------------------------------

/** The six pinned section headings, in order (design D13). */
const HEADINGS = Object.freeze([
  '## 1. Get the code',
  '## 2. Install the tools',
  '## 3. Check the runner',
  '## 4. Run a phase',
  '## 5. Read the results',
  '## 6. Clean up and uninstall',
])

/** `## ` headings outside fenced blocks, with their line numbers (1-based). */
function headingsOf(lines) {
  const found = []
  let fenced = false
  lines.forEach((text, index) => {
    if (text.trimStart().startsWith('```')) fenced = !fenced
    else if (!fenced && /^## /.test(text)) found.push({ text: text.trimEnd(), line: index + 1 })
  })
  return found
}

/** The text between a `## ` heading and the next `## ` heading (or the end), as lines with numbers. */
function sectionOf(lines, heading) {
  const all = headingsOf(lines)
  const at = all.findIndex(entry => entry.text === heading)
  assert.notEqual(at, -1, `the guide has no "${heading}" heading`)
  const end = all[at + 1]?.line ?? lines.length + 1
  return lines.slice(all[at].line, end - 1).join('\n')
}

/** Fenced blocks as `{ line, text }`; indented fences (inside a list item) count too. */
function fencedBlocks(lines) {
  const blocks = []
  let current = null
  lines.forEach((text, index) => {
    if (text.trimStart().startsWith('```')) {
      if (current) {
        blocks.push({ line: current.line, text: current.body.join('\n') })
        current = null
      } else {
        current = { line: index + 1, body: [] }
      }
    } else if (current) {
      current.body.push(text)
    }
  })
  assert.equal(current, null, 'the guide ends inside a fenced block')
  return blocks
}

const BLOCKS = fencedBlocks(GUIDE_LINES)

const PROFILE_REDIRECT = /(?:>>?|\btee\b(?:\s+-a)?)\s*(?:~|\$HOME)\/\.(?:zprofile|bash_profile|profile)\b/
const isProfileBlock = block => PROFILE_REDIRECT.test(block.text)

/** The lines of a text that name a personal home path. `/Users/Shared` and `/Users/<placeholder>` are fine. */
export function personalPaths(text) {
  const hits = []
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(/(?:\/Users|\/home)\/([^\s/`'")|,;]+)/g)) {
      const segment = match[1]
      if (segment === 'Shared' || segment.startsWith('<')) continue
      hits.push({ line: index + 1, path: match[0], text: line.trim() })
    }
  })
  return hits
}

/** Every `git ... clone` in the given blocks, with its block line. */
function gitClones(blocks) {
  const clones = []
  for (const block of blocks) {
    block.text.split('\n').forEach((text, index) => {
      if (/\bgit\b[^\n]*\bclone\b/.test(text)) clones.push({ line: block.line + 1 + index, text: text.trim() })
    })
  }
  return clones
}

// --- reading the code -------------------------------------------------------------------------

const readdirJson = (...dir) =>
  readdirSync(join(REPO, ...dir), { withFileTypes: true })
    .filter(entry => entry.isDirectory() || entry.name.endsWith('.json'))
    .map(entry => entry.name)
    .sort()

/** Each pin the guide must name: `{ what, value, near }`, `near` being a word its line must also hold. */
export function collectPins() {
  const pins = []
  for (const file of readdirJson('phases').filter(name => name.endsWith('.json'))) {
    const phase = readJson('phases', file)
    if (typeof phase.cli === 'string') pins.push({ what: `Claude Code CLI (cli of phases/${file})`, value: phase.cli, near: 'claude' })
  }
  for (const dir of readdirJson('arms').filter(name => !name.endsWith('.json') && existsSync(join(REPO, 'arms', name, 'arm.json')))) {
    const arm = readJson('arms', dir, 'arm.json')
    for (const [key, value] of Object.entries(arm.pins ?? {})) {
      if (key === (arm.name ?? dir) || key === dir) continue // the arm's own plugin-version pin
      pins.push({ what: `${key} (pins.${key} of arms/${dir}/arm.json)`, value, near: key })
    }
  }
  for (const [tool, value] of Object.entries(STATIC_TOOLS)) pins.push({ what: `${tool} (graders/static-tools.json)`, value, near: tool })
  const floor = readJson('package.json').engines?.node
  const floorVersion = typeof floor === 'string' ? floor.match(/\d+(?:\.\d+)*/)?.[0] : null
  if (floorVersion) pins.push({ what: 'Node floor (engines.node of package.json)', value: floorVersion, near: 'node' })
  return pins
}

/** The pins the guide does not name: the version must sit on a line that also names the tool. */
export function missingPins(guide, pins) {
  const lines = guide.split('\n')
  return pins.filter(pin => {
    const version = new RegExp(`(?<![\\d.])${pin.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d|\\.\\d)`)
    return !lines.some(line => version.test(line) && line.toLowerCase().includes(pin.near.toLowerCase()))
  })
}

/** The documents that restate pins, ids or commands, as `[path, text]`. */
const DOCS = Object.freeze([
  ['docs/operator-guide.md', GUIDE],
  ['README.md', read('README.md')],
  ['docs/workflow-test-plan.md', read('docs', 'workflow-test-plan.md')],
])

/** Every phase's authentication variable (`authVar`, or its `authVariable` alias). */
const AUTH_VARS = Object.freeze([
  ...new Set(
    readdirJson('phases')
      .filter(name => name.endsWith('.json'))
      .map(file => readJson('phases', file))
      .map(phase => phase.authVar ?? phase.authVariable)
      .filter(value => typeof value === 'string')
  ),
])

/** Lines that export the variable with a value typed on the line (`export X=…`), as `{ line, text }`. */
export function literalExports(text, authVar) {
  const pattern = new RegExp(`\\bexport\\s+${authVar}=`)
  return text
    .split('\n')
    .map((line, index) => ({ line: index + 1, text: line.trim() }))
    .filter(entry => pattern.test(entry.text))
}

/** `name@version` for each package on the guide's `npm install -g` line(s). Scoped names keep their `@`. */
export function npmInstallPins(text) {
  const pins = {}
  for (const line of text.split('\n').filter(line => /\bnpm install -g\b/.test(line))) {
    for (const match of line.matchAll(/(?:^|\s)((?:@[\w.-]+\/)?[\w.-]+)@(\d[\w.-]*)/g)) pins[match[1]] = match[2]
  }
  return pins
}

/** Row ids named in the first column of the guide's "When a step fails" table. */
export function failureTableIds(section) {
  const ids = []
  for (const line of section.split('\n').filter(line => line.startsWith('| `'))) {
    const first = line.split('|')[1]
    for (const match of first.matchAll(/`([a-z]+(?:\.[a-z-]+|-[a-z]+))`/g)) ids.push(match[1])
  }
  return ids
}

/** The backticked names on the guide's cleanup line that starts with `lead`. */
function cleanupPatterns(section, lead) {
  const line = section.split('\n').find(text => text.startsWith(lead))
  assert.ok(line, `section 6 has no line starting "${lead}"`)
  return [...line.slice(line.indexOf(':') + 1).matchAll(/`([^`]+)`/g)].map(match => match[1])
}

/** Criterion ids by scanning the files that emit them. */
export function scanCriterionIds() {
  const files = readdirSync(join(REPO, 'graders'))
    .filter(name => name.endsWith('.mjs'))
    .map(name => join('graders', name))
    .concat(['lib/grade-run.mjs', 'lib/fired.mjs', 'lib/leakage.mjs'])
  const ids = new Set()
  const patterns = [/\bcriterion\(\s*'([a-z][a-z0-9-]*)'/g, /\bconst id = '([a-z][a-z0-9-]*)'/g, /\bid: '([a-z][a-z0-9-]*)'/g]
  for (const file of files) {
    const text = read(file)
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) ids.add(match[1])
  }
  return [...ids].sort()
}

// --- the scenarios ----------------------------------------------------------------------------

describe('docs/operator-guide.md: one path, in order', () => {
  test('holds the six section headings, in order', () => {
    const found = headingsOf(GUIDE_LINES)
      .map(entry => entry.text)
      .filter(text => /^## [1-6]\. /.test(text))
    assert.deepEqual(found, [...HEADINGS])
  })

  test('has the preamble before section 1 and the closing sections after section 6', () => {
    const all = headingsOf(GUIDE_LINES).map(entry => entry.text)
    assert.equal(all[0], '## What you need')
    assert.deepEqual(all.slice(-2), ['## When a step fails', '## Other target repositories'])
  })

  test('README.md links to the guide and carries no npm install -g line', () => {
    const readme = read('README.md')
    assert.ok(readme.includes('docs/operator-guide.md'), 'README.md does not link to docs/operator-guide.md')
    assert.ok(!readme.includes('npm install -g'), 'README.md carries an npm install -g line')
  })

  test('docs/workflow-test-plan.md links to the guide and carries no npm install -g line', () => {
    const plan = read('docs', 'workflow-test-plan.md')
    assert.match(plan, /\]\((?:\.\/|docs\/)?operator-guide\.md(?:#[^)]*)?\)/, 'docs/workflow-test-plan.md does not link to the guide')
    assert.ok(!plan.includes('npm install -g'), 'docs/workflow-test-plan.md carries an npm install -g line')
    assert.ok(!plan.includes('node -e'), 'docs/workflow-test-plan.md still holds a node -e script; bin/summary.mjs replaces them')
  })

  test('every relative link in the guide, README and test plan names a file that exists', () => {
    for (const [file, text] of [['docs/operator-guide.md', GUIDE], ['README.md', read('README.md')], ['docs/workflow-test-plan.md', read('docs', 'workflow-test-plan.md')]]) {
      const base = dirname(join(REPO, file))
      for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1].split('#')[0]
        if (!target || /^[a-z]+:/i.test(target)) continue
        assert.ok(existsSync(join(base, target)), `${file} links to ${target}, which does not exist`)
      }
    }
  })

  test('every node bin/<name>.mjs command in a block names a file that exists', () => {
    const named = new Set()
    for (const block of BLOCKS) for (const match of block.text.matchAll(/\bnode\s+(bin\/[\w.-]+\.mjs)/g)) named.add(match[1])
    assert.ok(named.size >= 4, `only ${named.size} bin commands found; the scan may be broken`)
    for (const path of named) assert.ok(existsSync(join(REPO, path)), `the guide runs ${path}, which does not exist`)
  })
})

describe('docs/operator-guide.md: getting the code', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[0])

  test('names the baseline tag, the pinned baseline commit and the task source commit', () => {
    for (const [what, value] of [['the baseline tag', BASELINE_TAG], ['the baseline commit', BASELINE_COMMIT], ['the task source commit', TASK_SOURCE_COMMIT]]) {
      assert.ok(section.includes(value), `section 1 does not name ${what} ${value}`)
    }
  })

  test('tells the owner to push every branch and tag', () => {
    assert.ok(section.includes('git push --all') && section.includes('git push --tags'))
  })

  test('no command block uses --single-branch or --depth', () => {
    for (const block of BLOCKS) {
      for (const flag of ['--single-branch', '--depth']) {
        assert.ok(!block.text.includes(flag), `the block at line ${block.line} uses ${flag}`)
      }
    }
  })

  test('every git clone carries -c credential.helper=', () => {
    const clones = gitClones(BLOCKS)
    assert.ok(clones.length >= 2, `only ${clones.length} git clone found; the scan may be broken`)
    for (const clone of clones) assert.match(clone.text, /-c credential\.helper=(?:\s|$)/, `line ${clone.line} clones without -c credential.helper=: ${clone.text}`)
  })

  test('tells the operator to log out of a git host and to rerun the doctor', () => {
    assert.match(section, /log out/i)
    assert.ok(section.includes('doctor'))
  })
})

describe('docs/operator-guide.md: installing', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[1])

  test('maps uname to both darwin and linux for the Node download', () => {
    assert.match(section, /uname -s/)
    assert.match(section, /Darwin\)\s*OS=darwin/)
    assert.match(section, /Linux\)\s*OS=linux/)
    assert.match(section, /nodejs\.org\/dist\/[^\s"]*\$OS-\$CPU/)
  })

  test('no Node download URL in the guide hard-codes one OS-architecture pair', () => {
    for (const [index, text] of GUIDE_LINES.entries()) {
      assert.ok(!/nodejs\.org\/[^\s"']*(?:darwin|linux)-(?:x64|arm64|armv7l)/.test(text), `line ${index + 1} hard-codes an OS-architecture pair: ${text.trim()}`)
    }
  })

  test('gives a block for a macOS account and one for a Linux machine', () => {
    assert.match(section, /macOS/)
    assert.match(section, /Linux/)
  })
})

describe('docs/operator-guide.md: names every pin the code enforces', () => {
  const pins = collectPins()

  test('the code gives at least one pin of each kind', () => {
    const whats = pins.map(pin => pin.what)
    assert.ok(whats.some(what => what.startsWith('Claude Code CLI')), 'no phase cli was read')
    assert.ok(whats.some(what => what.startsWith('uv ')), 'no uv pin was read from an arm')
    assert.ok(whats.some(what => what.startsWith('openspec ')), 'no openspec pin was read from an arm')
    for (const tool of Object.keys(STATIC_TOOLS)) assert.ok(whats.some(what => what.startsWith(`${tool} `)), `no ${tool} pin was read`)
    assert.ok(whats.some(what => what.startsWith('Node floor')), 'no Node floor was read')
  })

  test('an arm\'s own plugin-version pin is not demanded of the operator', () => {
    for (const plugin of ['interlock', 'pstack', 'superpowers']) {
      assert.ok(!pins.some(pin => pin.what.startsWith(`${plugin} `)), `${plugin} is a plugin-version pin, which the clone checks`)
    }
  })

  for (const pin of pins) {
    test(`names ${pin.what} ${pin.value}`, () => {
      const missing = missingPins(GUIDE, [pin])
      assert.deepEqual(missing, [], `the guide does not name ${pin.near} ${pin.value} (${pin.what})`)
    })
  }

  for (const [file, text] of DOCS.slice(1)) {
    test(`${file} names every pin the guide names`, () => {
      const missing = missingPins(text, pins)
      assert.deepEqual(missing, [], `${file} does not name: ${missing.map(pin => `${pin.near} ${pin.value}`).join(', ')}`)
    })
  }

  test('each version on the npm install -g line equals its pin', () => {
    const installed = npmInstallPins(GUIDE)
    const cli = [...new Set(readdirJson('phases').filter(name => name.endsWith('.json')).map(file => readJson('phases', file).cli))]
    assert.equal(cli.length, 1, `the phases pin more than one CLI (${cli.join(', ')}); the guide installs one`)
    const want = {
      '@anthropic-ai/claude-code': cli[0],
      '@fission-ai/openspec': readJson('arms', 'interlock', 'arm.json').pins.openspec,
      ...STATIC_TOOLS,
    }
    assert.deepEqual(installed, want)
  })

  test('the npm install reader keeps scoped names and reads each version', () => {
    assert.deepEqual(npmInstallPins('runner$ npm install -g @scope/pkg@1.2.3 tool@4.5.6\nnpm install x@9'), { '@scope/pkg': '1.2.3', tool: '4.5.6' })
  })

  test('a bumped static-tool pin is reported by tool and new version', () => {
    const bumped = collectPins().map(pin => (pin.near === 'eslint' ? { ...pin, value: '99.9.9' } : pin))
    const missing = missingPins(GUIDE, bumped)
    assert.equal(missing.length, 1)
    assert.equal(missing[0].near, 'eslint')
    assert.equal(missing[0].value, '99.9.9')
  })

  test('a version on a line that does not name the tool does not count', () => {
    assert.equal(missingPins('knip 6.40.0\n', [{ what: 'jscpd', value: '6.40.0', near: 'jscpd' }]).length, 1)
    assert.equal(missingPins('jscpd 5.4.0\n', [{ what: 'jscpd', value: '5.4.0', near: 'jscpd' }]).length, 0)
    assert.equal(missingPins('jscpd 15.4.0\n', [{ what: 'jscpd', value: '5.4.0', near: 'jscpd' }]).length, 1, 'a longer version number matched a shorter pin')
  })
})

describe('docs/operator-guide.md: secrets and target paths stay out of login profiles', () => {
  const profileBlocks = BLOCKS.filter(isProfileBlock)

  test('finds the profile blocks of both shapes', () => {
    assert.ok(profileBlocks.some(block => block.text.includes('.zprofile')), 'no ~/.zprofile block found')
    assert.ok(profileBlocks.some(block => /\.(?:bash_)?profile\b/.test(block.text) && !block.text.includes('.zprofile')), 'no ~/.profile block found')
  })

  test('no profile block holds CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_ or KETTLE_REPO', () => {
    for (const block of profileBlocks) {
      for (const forbidden of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_', 'KETTLE_REPO']) {
        assert.ok(!block.text.includes(forbidden), `the profile block at line ${block.line} holds ${forbidden}`)
      }
    }
  })

  test('tells the operator to read the token per session, for zsh and for bash', () => {
    for (const authVar of AUTH_VARS) {
      assert.ok(GUIDE.includes(`read -rs '${authVar}?Token: ' && export ${authVar}`), `no zsh read -s line for ${authVar}`)
      assert.ok(GUIDE.includes(`read -rsp 'Token: ' ${authVar} && export ${authVar}`), `no bash read -s line for ${authVar}`)
    }
    assert.match(GUIDE, /per session/i)
  })

  test('no document has the operator type the token into an export line, which the shell history keeps', () => {
    for (const [file, text] of DOCS) {
      for (const hits of AUTH_VARS.map(authVar => literalExports(text, authVar))) {
        assert.deepEqual(hits, [], `${file}: ${hits.map(hit => `line ${hit.line}: ${hit.text}`).join('; ')}`)
      }
    }
  })

  test('the export finder flags a typed token and passes a bare export', () => {
    assert.equal(literalExports("export CLAUDE_CODE_OAUTH_TOKEN='<token>'", 'CLAUDE_CODE_OAUTH_TOKEN').length, 1)
    assert.equal(literalExports('runner$ export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-x', 'CLAUDE_CODE_OAUTH_TOKEN').length, 1)
    assert.equal(literalExports('read -rs X && export CLAUDE_CODE_OAUTH_TOKEN; echo', 'CLAUDE_CODE_OAUTH_TOKEN').length, 0)
  })

  test('the profile-block finder flags a block that writes the token', () => {
    const leaking = { line: 1, text: "cat > ~/.zprofile <<'EOF'\nexport CLAUDE_CODE_OAUTH_TOKEN=abc\nEOF" }
    assert.ok(isProfileBlock(leaking))
    assert.ok(leaking.text.includes('CLAUDE_CODE_OAUTH_TOKEN'))
    assert.ok(!isProfileBlock({ line: 1, text: "export CLAUDE_CODE_OAUTH_TOKEN='<token>'" }))
  })
})

describe('docs/operator-guide.md: no operator-specific paths', () => {
  test('the guide holds no /Users/<name> or /home/<name> path', () => {
    const hits = personalPaths(GUIDE)
    assert.deepEqual(hits, [], hits.map(hit => `line ${hit.line}: ${hit.path} in "${hit.text}"`).join('\n'))
  })

  test('a personal path fails and names its line', () => {
    const hits = personalPaths('one\ncd /Users/caro/IdeaProjects\nthree /home/runner/x')
    assert.deepEqual(hits.map(hit => [hit.line, hit.path]), [[2, '/Users/caro'], [3, '/home/runner']])
  })

  test('/Users/Shared and a <placeholder> segment pass', () => {
    assert.deepEqual(personalPaths('/Users/Shared/chronometer-work and /Users/<runner>/IdeaProjects and /home/<user>/x'), [])
  })
})

describe('docs/operator-guide.md: says when the eval runs', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[3])
  const firstParagraph = section.split('\n').filter(text => text.trim() !== '')[0]

  test('answers the timing question in the first paragraph', () => {
    assert.match(firstParagraph, /driver/)
    assert.match(firstParagraph, /throwaway copy/)
    assert.match(firstParagraph, /grades/)
    assert.match(firstParagraph, /implement nothing in kettle before, during or after a phase/)
  })

  test('gives the order probes, smoke phase, comparison phase, judge, report', () => {
    const order = ['probes', 'smoke phase', 'comparison phase', 'judge', 'report']
    const diagram = section.split('\n').find(text => order.every(word => text.includes(word)))
    assert.ok(diagram, 'no line names all five stages')
    const at = order.map(word => diagram.indexOf(word))
    assert.deepEqual(at, [...at].sort((x, y) => x - y))
  })

  test('uses the plan-mode phases as the worked example', () => {
    assert.ok(section.includes('phases/plan-mode-smoke.json'))
    assert.ok(section.includes('phases/plan-mode-vs-vibe.json'))
  })
})

describe('docs/operator-guide.md: explains the results', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[4])

  test('the scan finds at least 12 criterion ids', () => {
    const ids = scanCriterionIds()
    assert.ok(ids.length >= 12, `the scan found only ${ids.length} criterion ids (${ids.join(', ')}); a refactor may have broken it`)
  })

  test('every criterion id the graders can emit appears in section 5', () => {
    const ids = scanCriterionIds()
    for (const required of ['workflow-complete', 'autonomy']) assert.ok(ids.includes(required), `the scan did not find ${required}`)
    const missing = ids.filter(id => !section.includes(`\`${id}\``))
    assert.deepEqual(missing, [], `section 5 does not explain: ${missing.join(', ')}`)
  })

  test('explains the four values and the four labels', () => {
    for (const word of ['pass', 'fail', 'unobserved', 'n/a', 'underpowered', 'uncalibrated', 'partial', 'smoke']) {
      assert.ok(section.includes(`\`${word}\``) || section.includes(`**\`${word}\`**`), `section 5 does not explain ${word}`)
    }
  })

  test('shows bin/summary.mjs as the per-run reading', () => {
    assert.ok(section.includes('node bin/summary.mjs'))
  })
})

describe('docs/operator-guide.md: ids, patterns and exit codes match the code', () => {
  test('the failure table names every doctor row id, and no other', () => {
    const ids = failureTableIds(sectionOf(GUIDE_LINES, '## When a step fails'))
    assert.equal(new Set(ids).size, ids.length, `an id appears twice: ${ids.join(', ')}`)
    assert.deepEqual([...ids].sort(), [...ROW_IDS].sort())
  })

  test('the cleanup patterns are the ones bin/clean.mjs matches', () => {
    const section = sectionOf(GUIDE_LINES, HEADINGS[5])
    assert.deepEqual(cleanupPatterns(section, "- under each phase's `workRoot`").sort(), [...WORK_ROOT_PATTERNS].sort())
    assert.deepEqual(cleanupPatterns(section, '- under the system temporary directory').sort(), [...TMP_PATTERNS].sort())
  })

  test('every exit code given for a usage-limit stop is USAGE_LIMIT_EXIT', () => {
    for (const [file, text] of DOCS) {
      for (const line of text.split('\n').filter(line => /usage limit/i.test(line))) {
        for (const match of line.matchAll(/\bexit(?:s with)?(?: code)?\s+(\d+)/gi)) {
          assert.equal(Number(match[1]), USAGE_LIMIT_EXIT, `${file}: "${line.trim()}" gives exit ${match[1]}`)
        }
      }
    }
    assert.ok(GUIDE.includes(`exit code ${USAGE_LIMIT_EXIT}`) || GUIDE.includes(`exits with code ${USAGE_LIMIT_EXIT}`), 'the guide never gives the usage-limit exit code')
  })

  test('the failure-table reader finds ids in a row that names several', () => {
    assert.deepEqual(failureTableIds('| `tool.uv`, `tool.openspec` | x | y |\n| `work-root` | x | y |\n| `capped (…)` | x | y |'), ['tool.uv', 'tool.openspec', 'work-root'])
  })
})

describe('docs/operator-guide.md: cleanup says what kettle needs', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[5])

  test('says the kettle checkout needs no reset or fresh clone, and why', () => {
    assert.match(section, /needs no reset/i)
    assert.match(section, /only reads the kettle checkout/)
    assert.match(section, /Do not re-clone/)
  })

  test('gives the bin/clean.mjs commands', () => {
    assert.ok(section.includes('node bin/clean.mjs'))
    assert.ok(section.includes('--yes'))
    assert.ok(section.includes('--state'))
  })
})
