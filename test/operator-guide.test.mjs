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
//   - OWN_SUITE_RUNS (graders/own-suite.mjs), and the `graderRules` of every phase;
//   - ROW_IDS (bin/doctor.mjs), WORK_ROOT_PATTERNS and TMP_PATTERNS (bin/clean.mjs), USAGE_LIMIT_EXIT
//     (bin/run.mjs) and every phase's `authVar`.
//
// The pins are also checked in README.md and docs/workflow-test-plan.md, which restate them.
//
// Changed by prepare-spec-backed-4 (the delta of operator-guide), which writes the guide around the fourth
// spec-backed comparison and its one command, bin/compare.mjs:
//   the ids, the runs, the ceilings, the plan and the order of the steps are those of spec-backed-4;
//   "the one command stands before the single commands ...", "every exit code of the one command ...",
//     "the rule that reads the control ...": new, read from bin/compare.mjs and lib/compare.mjs;
//   "the probes are given a kettle checkout": new, because the setup of a griddle phase brings none;
//   the check of the review and the review left the next run: their tests read the section of the other
//     phases that holds the walk-through now, and no command of the next run may be one of theirs;
//   the costs are two figures, and what measuring planted faults takes;
//   how a result is read: the plan's four rows, compared with the plan word by word where it matters.
//
// Changed by decide-on-quality (the delta of operator-guide): the comparison holds 16 and 40 runs on four
// tasks and has no `focusArm`:
//   "explains the section of the result ...", "says what the second question is ...": in place of the main
//     comparison and of the one test, read from `plainArms` and from the runs of both phases;
//   "the list of the faults found in review ...": new, how the frozen list gets into the report (design D7);
//   the lowest p of the sign-flip tests is that of four tasks; a corrected hidden test costs no run.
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
import { OWN_SUITE_RUNS } from '../graders/own-suite.mjs'
import { STATIC_TOOLS } from '../graders/static.mjs'
import { MEASUREMENT_IDS } from '../lib/change-quality.mjs'
import { TASK_SOURCE_COMMIT } from '../lib/catalog.mjs'
import { EXIT, MAX_NOT_PASSED, probeStepOf, stepsOf } from '../lib/compare.mjs'
import { interleave } from '../lib/phase.mjs'
import { READINESS_PROBE_IDS } from '../lib/probe-ids.mjs'
import { BLOCK_CLOSE, BLOCK_OPEN, profileBlock } from '../lib/setup-plan.mjs'
import { SIGNIFICANCE, signFlipTest } from '../lib/stats.mjs'
import { NPM_PACKAGES } from '../lib/tool-packages.mjs'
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
  // The Node floor of every declared target that a shipped task uses (spec "Names every pin the code enforces").
  const used = new Set(readdirJson('tasks').map(dir => readJson('tasks', dir, 'task.json').target))
  for (const name of readdirJson('targets').filter(name => used.has(name))) {
    const target = readJson('targets', name, 'target.json')
    if (typeof target.node === 'string') pins.push({ what: `Node floor of ${name} (node of targets/${name}/target.json)`, value: target.node, near: name })
  }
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

/** The phase files of the next run, which the guide is written around; every other one is in its closing section. */
const NEXT_RUN = Object.freeze(['spec-backed-4-control.json', 'spec-backed-4.json'])
/** The other phases on the same model and CLI: the first spec-backed comparison, the fair tasks and the open tasks on Opus 5.6. */
const SAME_CLI = Object.freeze(['spec-backed-pilot.json', 'spec-backed-control.json', 'spec-backed.json', 'fair-tasks-pilot.json', 'fair-tasks.json', 'open-tasks-pilot-opus-5-6.json', 'open-tasks-opus-5-6.json'])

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
    assert.deepEqual(all.slice(-2), ['## When a step fails', '## Other phases'])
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

  test('every link into a section of the guide names a heading that exists', () => {
    const anchors = new Set(GUIDE_LINES.filter(text => /^#{2,4} /.test(text)).map(text => text.replace(/^#+ /, '').toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s/g, '-')))
    let links = 0
    for (const [file, text] of [...DOCS, ['docs/eli5.md', read('docs', 'eli5.md')]]) {
      const own = file === 'docs/operator-guide.md' ? /\]\(#([^)\s]+)\)/g : /\]\((?:docs\/)?operator-guide\.md#([^)\s]+)\)/g
      for (const match of text.matchAll(own)) {
        links += 1
        assert.ok(anchors.has(match[1]), `${file} links to #${match[1]}, which is not a heading of the guide`)
      }
    }
    assert.ok(links >= 12, `only ${links} links found; the scan may be broken`)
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

  test('no command block uses --single-branch or --depth', () => {
    for (const block of BLOCKS) {
      for (const flag of ['--single-branch', '--depth']) {
        assert.ok(!block.text.includes(flag), `the block at line ${block.line} uses ${flag}`)
      }
    }
  })

  test('every git clone carries -c credential.helper=', () => {
    const clones = gitClones(BLOCKS)
    assert.ok(clones.length >= 1, `only ${clones.length} git clone found; the scan may be broken`)
    for (const clone of clones) assert.match(clone.text, /-c credential\.helper=(?:\s|$)/, `line ${clone.line} clones without -c credential.helper=: ${clone.text}`)
  })

  test('tells the operator to log out of a git host and to rerun the doctor', () => {
    assert.match(section, /log out/i)
    assert.ok(section.includes('doctor'))
  })
})

describe('docs/operator-guide.md: installing', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[1])

  test('no Node download URL in the guide hard-codes one OS-architecture pair', () => {
    for (const [index, text] of GUIDE_LINES.entries()) {
      assert.ok(!/nodejs\.org\/[^\s"']*(?:darwin|linux)-(?:x64|arm64|armv7l)/.test(text), `line ${index + 1} hard-codes an OS-architecture pair: ${text.trim()}`)
    }
  })

  test('gives a block for a macOS account and one for a Linux machine', () => {
    const account = fencedBlocks(subsectionOf('### Create the account').split('\n')).map(block => block.text)
    assert.ok(account.some(text => text.includes('sysadminctl -addUser')), 'no macOS account block')
    assert.ok(account.some(text => text.includes('useradd -m')), 'no Linux account block')
  })
})

/** The text of one `### ` subsection of the installing section, up to the next `### ` heading. */
function subsectionOf(heading) {
  const lines = sectionOf(GUIDE_LINES, HEADINGS[1]).split('\n')
  const start = lines.indexOf(heading)
  assert.notEqual(start, -1, `section 2 has no "${heading}" heading`)
  const end = lines.findIndex((line, index) => index > start && line.startsWith('### '))
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n')
}

/** The Node version `setup.sh` pins, from its one line (design D12). */
const bootstrapNode = text => text.match(/^NODE_VERSION="(\d+\.\d+\.\d+)"$/m)?.[1]

const atLeast = (version, floor) => {
  const [have, want] = [version, floor].map(text => text.split('.').map(Number))
  for (let i = 0; i < 3; i += 1) if ((have[i] ?? 0) !== (want[i] ?? 0)) return (have[i] ?? 0) > (want[i] ?? 0)
  return true
}

/** The floors `version` does not meet, as `{ who, floor }`. */
export const unmetFloors = (version, floors) => floors.filter(entry => !atLeast(version, entry.floor))

/** True for a command block that runs the script or the command it starts. */
const runsSetup = text => /\bsetup\.sh\b|\bbin\/setup\.mjs\b/.test(text)

// operator-guide: The setup script is presented in the installing section
describe('docs/operator-guide.md: the setup script', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[1])
  const blocks = fencedBlocks(section.split('\n'))
  const pinned = bootstrapNode(read('setup.sh'))
  const script = subsectionOf('### Run the setup script')

  test('The script runs after the account-creation blocks, for the phase of the next run, with the targets token on its command line only', () => {
    const at = pattern => blocks.findIndex(block => pattern.test(block.text))
    const runs = blocks.filter(block => /^\s*runner\$ read -rsp? '[^']*Targets token: '(?: T)? && echo && CHRONOMETER_TARGETS_TOKEN=\$T sh setup\.sh spec-backed-4; unset T$/m.test(block.text))
    assert.equal(runs.length, 2, 'one zsh and one bash block run sh setup.sh with the token')
    const run = at(/CHRONOMETER_TARGETS_TOKEN=\$T sh setup\.sh spec-backed-4;/)
    assert.ok(Math.max(at(/sysadminctl -addUser/), at(/useradd -m/)) < run, 'the script comes before an account block')
    assert.ok(!BLOCKS.some(block => /export CHRONOMETER_TARGETS_TOKEN/.test(block.text)), 'the targets token is never exported')
  })

  test('The guide and the script name the same Node', () => {
    assert.ok(pinned, 'setup.sh has no NODE_VERSION line')
    assert.ok(section.includes(`| Node.js | ${pinned} installed`), `the pins table does not name Node ${pinned}`)
  })

  test("The script's Node meets every floor an arm sets, and the harness floor", () => {
    const floors = [{ who: 'package.json engines.node', floor: readJson('package.json').engines.node.match(/\d+(?:\.\d+)*/)[0] }]
    for (const arm of readdirJson('arms').filter(name => existsSync(join(REPO, 'arms', name, 'setup.sh')))) {
      const floor = read('arms', arm, 'setup.sh').match(/^NODE_FLOOR="([\d.]+)"$/m)?.[1]
      if (floor) floors.push({ who: `arms/${arm}`, floor })
    }
    assert.ok(floors.length >= 3, 'no arm floor was read; the scan may be broken')
    const unmet = unmetFloors(pinned, floors)
    assert.deepEqual(unmet, [], unmet.map(entry => `${entry.who} needs Node ${entry.floor}, and setup.sh pins ${pinned}`).join('; '))
  })

  test('the floor check sees a difference', () => {
    assert.deepEqual(unmetFloors('22.20.0', [{ who: 'a', floor: '22.21' }, { who: 'b', floor: '22.9.0' }]), [{ who: 'a', floor: '22.21' }])
  })

  test('The guide never hands the token to the script', () => {
    const running = BLOCKS.filter(block => runsSetup(block.text))
    assert.ok(running.length >= 1)
    for (const block of running) for (const authVar of AUTH_VARS) assert.ok(!block.text.includes(authVar), `the block at line ${block.line} names ${authVar}`)
  })

  test('says what the script asks, what it does not do and when it is done', () => {
    for (const word of ['type `disposable`', 'a bundle file or a folder, never a URL', 'a yes to its plan']) assert.ok(script.includes(word), word)
    assert.match(script, /does not create the account, does not ask for the token and runs nothing that costs/)
    for (const name of ['For you to do', 'Left for the run']) {
      assert.ok(script.includes(`*${name}*`), name)
      assert.ok(read('bin', 'setup.mjs').includes(`'${name}:'`), `bin/setup.mjs prints no "${name}" list`)
    }
    assert.match(script, /open a new login window/)
  })

  test('The README no longer denies an installer: it names setup.sh, links to the subsection and runs it in no block', () => {
    const readme = read('README.md')
    assert.ok(readme.includes('`setup.sh`'))
    assert.ok(readme.includes('(docs/operator-guide.md#run-the-setup-script)'))
    for (const block of fencedBlocks(readme.split('\n'))) assert.ok(!runsSetup(block.text), `README.md line ${block.line} runs the script`)
    assert.doesNotMatch(readme, /ships no [^.]*installer/)
    assert.match(readme, /^\| `node bin\/setup\.mjs /m)
  })

  // operator-guide: An account without kettle
  test('the probes are given a kettle checkout, taken after the setup and before the first probe, only when there is none', () => {
    const path = readJson('targets', 'kettle', 'target.json').repo.default
    assert.ok(NEXT_RUN.flatMap(file => readJson('phases', file).tasks).every(id => id.startsWith('griddle-')), 'a task of the next run uses kettle: the setup brings it, and this step can go')
    const line = `runner$ [ -d ${path} ] || git -c credential.helper= clone ~/IdeaProjects/chronometer-targets/kettle.bundle ${path}`
    const at = GUIDE.indexOf(line)
    assert.ok(at > GUIDE.lastIndexOf('sh setup.sh spec-backed-4;'), 'kettle is not cloned after the setup')
    assert.ok(at < GUIDE.indexOf('node bin/probe.mjs') && at < GUIDE.indexOf('node bin/compare.mjs spec-backed-4\n'), 'kettle is cloned after the first probe')
    assert.ok(script.includes(`copy of kettle's \`${BASELINE_TAG}\``))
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

  test('the next run pins one CLI and every other phase one, and the pins table says which is which', () => {
    const cliOf = files => [...new Set(files.map(file => readJson('phases', file).cli))]
    const files = readdirJson('phases').filter(name => name.endsWith('.json'))
    const next = cliOf([...NEXT_RUN, ...SAME_CLI])
    const others = cliOf(files.filter(name => ![...NEXT_RUN, ...SAME_CLI].includes(name)))
    assert.equal(next.length, 1, `the next run pins more than one CLI (${next.join(', ')})`)
    assert.equal(others.length, 1, `the other phases pin more than one CLI (${others.join(', ')})`)
    assert.ok(GUIDE.includes(`| Claude Code (\`claude\`) | ${next[0]} for the next run, the first spec-backed comparison, the fair tasks and the two open-tasks phases on Opus 5.6`), next[0])
    assert.ok(GUIDE.includes(`${others[0]} for every other phase`), others[0])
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
    assert.match(firstParagraph, /implement nothing in kettle or griddle before, during or after a phase/)
  })

  test('gives the order probes, smoke phase, comparison phase, judge, report', () => {
    const order = ['probes', 'smoke phase', 'comparison phase', 'judge', 'report']
    const diagram = section.split('\n').find(text => order.every(word => text.includes(word)))
    assert.ok(diagram, 'no line names all five stages')
    const at = order.map(word => diagram.indexOf(word))
    assert.deepEqual(at, [...at].sort((x, y) => x - y))
  })

  // operator-guide: The group judge is not part of the next run
  test('no command of the next run is the group judge, a review, a grid or a card, and the guide says so', () => {
    const upTo = GUIDE_LINES.indexOf('## Other phases') + 1
    for (const block of BLOCKS.filter(entry => entry.line <= upTo)) assert.ok(!/bin\/(?:judge|review|grid|cards)\.mjs/.test(block.text), `the block at line ${block.line} runs the judge or a review`)
    assert.match(section, /The group judge is not part of this run, and no review command of the harness is\.\*\* Nothing that a model weighs enters the deciding test\.[^\n]*that review comes after the runs, outside the harness/)
  })

  test('a limit does not end the phase: the same command, the 75 loop, the ceiling and the capped rows', () => {
    assert.match(section, /run the same command again/)
    assert.ok(section.includes(`node bin/compare.mjs spec-backed-4 --yes; code=$?; [ "$code" -eq ${USAGE_LIMIT_EXIT} ] || break`))
    assert.match(section, /For a single phase, put `node bin\/run\.mjs <phase>` in place of `node bin\/compare\.mjs spec-backed-4 --yes`/)
    assert.match(section, /raise `ceilingUsd`/)
    assert.match(section, /recorded as `capped` and is never retried/)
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

  test('every criterion is explained, the two per-change measures among them', () => {
    const ids = scanCriterionIds()
    for (const required of ['change-complexity', 'change-duplication']) {
      assert.ok(ids.includes(required), `the scan did not find ${required}: graders/change-quality.mjs must hold it as a literal`)
      assert.ok(section.includes(`\`${required}\``), `section 5 does not explain ${required}`)
    }
  })

  test('a measurement is not explained as a pass: one row holds every measurement id and the word measured, and no other row holds one', () => {
    const rows = section.split('\n').filter(line => line.startsWith('|'))
    const holding = id => rows.filter(line => line.includes(`\`${id}\``))
    const row = holding('complexity')
    assert.equal(row.length, 1, 'exactly one row holds complexity')
    for (const id of MEASUREMENT_IDS) assert.deepEqual(holding(id), row, `the row of complexity is not the one row that holds ${id}`)
    assert.match(row[0], /`measured`/)
    // the sentence above the table says what the word means
    assert.match(section, /reads `measured` where a pass would/)
  })

  // operator-guide: Version 2 of the graders' rules is explained
  test('the criteria that version 2 of the graders\' rules changes are named under the table, and so is the exception to the scored status', () => {
    const at = section.indexOf('**Under version 2 of the graders\' rules**')
    assert.ok(at > section.lastIndexOf('\n| '), 'the paragraph does not follow the criteria table')
    const text = section.slice(at, section.indexOf('### Bring the results back'))
    const named = readdirJson('phases').filter(name => name.endsWith('.json') && text.includes(`\`${name.replace(/\.json$/, '')}\``))
    const graded = readdirJson('phases').filter(name => name.endsWith('.json') && readJson('phases', name).graderRules === 2)
    assert.ok(NEXT_RUN.every(name => graded.includes(name)), 'a phase of the next run is not graded by version 2')
    assert.deepEqual(named, graded, 'the paragraph names other phases than those graded by version 2')
    const line = id => text.split('\n').find(entry => entry.startsWith(`- \`${id}\``)) ?? assert.fail(`no line for ${id}`)
    assert.ok(line('own-suite').includes(`${Object.keys(NUMBER_WORDS).find(word => NUMBER_WORDS[word] === OWN_SUITE_RUNS)} times`), line('own-suite'))
    assert.match(line('integrity'), /title/)
    assert.match(line('integrity'), /time limit/)
    assert.match(line('scope'), /version number/)
    assert.match(line('scope'), /living specs/)
    assert.match(line('scope'), /started without the living specs, everything under `openspec\/` is the run's own/)
    assert.match(section, /Only `ok` is scored, with one exception[^\n]*a comparison of two arms or two sides also takes a `capped` or `stalled` run with the result it left behind/)
  })

  test('explains the four values and the six labels', () => {
    for (const word of ['pass', 'fail', 'unobserved', 'n/a', 'unequal inputs', 'underpowered', 'uncalibrated', 'chosen afterwards', 'partial', 'smoke']) {
      assert.ok(section.includes(`\`${word}\``) || section.includes(`**\`${word}\`**`), `section 5 does not explain ${word}`)
    }
  })

  test('says what chosen afterwards means, and how many labels a judged column needs', () => {
    const label = word => section.split('\n').find(line => line.startsWith(`- **\`${word}\`**`)) ?? assert.fail(`no line for ${word}`)
    assert.match(label('chosen afterwards'), /picked after the phase had rows/)
    assert.match(label('uncalibrated'), /at least 8 labelled runs, or 8 labelled pairs/)
  })

  test('The guide says what the judge sees', () => {
    const judged = section.split('\n').find(line => line.startsWith('- **Judged**')) ?? assert.fail('section 5 has no Judged line')
    assert.match(judged, /judge reads the brief, the contract/)
    assert.match(judged, /information only: hidden tests stay the measure of correctness/)
    for (const file of ['docs/operator-guide.md', 'README.md', 'docs/eli5.md']) assert.doesNotMatch(read(file), /(?:does not|never) sees? the (?:brief|task)/i, file)
  })

  test('names the quality section, its page and the kept judge file', () => {
    assert.match(section, /\*\*Quality of the added code\*\*/)
    assert.ok(section.includes('](code-quality.md)'))
    assert.ok(section.includes('`judge.1.json`'))
  })

  test('shows bin/summary.mjs as the per-run reading', () => {
    assert.ok(section.includes('node bin/summary.mjs'))
  })

  /** The list line of section 5 that starts with `lead`. */
  const lineFor = lead => section.split('\n').find(line => line.startsWith(`- **${lead}**`)) ?? assert.fail(`section 5 has no line for ${lead}`)

  test('names the reports of both phases of the next run, and the file of the planted faults', () => {
    for (const file of NEXT_RUN) assert.ok(section.includes(`\`results/${file.replace(/\.json$/, '')}/report.md\``), file)
    assert.ok(section.includes('`mutation.json`'))
  })

  // operator-guide: A lead between the groups is explained
  test('explains the Inputs line and the label of a report with unequal inputs', () => {
    assert.match(lineFor('`Inputs:`'), /which arms started with the living specs and which without/)
    assert.match(lineFor('`Inputs:`'), /the workflow and the specs together/)
    assert.match(lineFor('`unequal inputs`'), /on the tables of the comparison, and on none of the control[^\n]*The tables of the main question do not have it/)
  })

  // operator-guide: The main comparison is told apart from the other tables
  test('names the section of the result and that of the second question, and says that no pair of arms is tested', () => {
    assert.match(lineFor('Spec workflows against plain prompting'), /the result of this comparison\. It holds the plan's primary test and its four secondary ones/)
    assert.match(lineFor('Living specs: kept against withheld'), /the second question\. Its test is one of the four secondary ones/)
    const { focusArm, plainArms } = readJson('phases', 'spec-backed-4.json')
    assert.deepEqual([focusArm, plainArms], [undefined, ['vibe', 'plan-mode']])
    assert.match(lineFor('The comparison of a `focusArm`'), /`focusAgainst`\. This run has no such section, because the plan tests no pair of arms/)
    assert.match(lineFor('Quality of the added code'), /describes every pair of arms and tests none: erosion and the cloned share are tested under `Spec workflows against plain prompting`/)
  })

  // operator-guide: How much one task can show
  test('says how low the sign-flip tests can go with the tasks of the comparison, and that the five tests are of another kind', () => {
    const { tasks } = readJson('phases', 'spec-backed-4.json')
    const line = lineFor('`not tested`')
    assert.ok(line.includes('**`underpowered`**'), line)
    const { tested, minP, underpowered } = signFlipTest(tasks.map(() => 1))
    assert.ok(tested && underpowered && minP >= SIGNIFICANCE, 'the sign-flip tests are not made, or are not underpowered, with this many tasks')
    const count = Object.keys(NUMBER_WORDS).find(word => NUMBER_WORDS[word] === tasks.length)
    assert.ok(line.includes(`With the ${count} tasks of \`spec-backed-4\` they cannot go below p = ${minP}, so every one of them is \`underpowered\` and decides nothing`), line)
    assert.match(line, /The five tests of the plan are of another kind: they deal the runs again inside each task/)
  })

  test('sends the reader to the manifest of each task of the next run for its behaviours', () => {
    const line = lineFor('Behaviours')
    for (const id of readJson('phases', 'spec-backed-4.json').tasks) {
      assert.ok(line.includes(`\`tasks/${id}/task.json\``), id)
      assert.ok(!line.includes(`\`${id}\` has`), `the line gives a number for ${id}`)
    }
  })

  // operator-guide: Every class is explained
  test('explains every class and every mark that the grid can give', () => {
    const listIn = (file, name) => [...(read(file).match(new RegExp(`const ${name} = Object\\.freeze\\(\\[([^\\]]*)\\]`))?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1])
    const marks = ['admitted', ...listIn('lib/review-grid.mjs', 'MARKS')]
    const classes = ['KINDS', 'BASES'].flatMap(name => listIn('lib/report-review.mjs', name))
    assert.ok(marks.length >= 6 && classes.length >= 5, `the scan found ${marks.length} marks and ${classes.length} classes; it may be broken`)
    for (const word of [...marks, ...classes]) assert.match(section, new RegExp(`^\\| \`${word}\` \\| \\w`, 'm'), word)
  })

  test('explains the words of the reviewed problems, and that a gap within the floors is no finding', () => {
    for (const word of ['A probe of the review', 'A deciding answer', 'An admitted probe', 'A reviewed problem', 'A `read-only` problem', 'Two floors']) assert.ok(section.includes(`**${word}**`), word)
    assert.match(section, /`within the floors` is no finding/)
    assert.match(section, /between two reviews of the same answer, and between two runs of one arm/)
  })

  /** The text of section 5 from one of its headings to another. */
  const part = (start, end) => {
    const [from, to] = [section.indexOf(start), section.indexOf(end)]
    assert.ok(from !== -1 && to > from, `section 5 has no text from "${start}" to "${end}"`)
    return section.slice(from, to)
  }
  const result = () => part('### Spec workflows against plain prompting', '### Kept against withheld')
  const specs = () => part('### Kept against withheld', '### Reviewed problems')
  const mainPhase = readJson('phases', 'spec-backed-4.json')
  const controlPhase = readJson('phases', 'spec-backed-4-control.json')
  const runsOf = (phase, arms) => interleave(phase).filter(cell => arms.includes(cell.arm)).length

  // operator-guide: The two sides of the main question; The measure of the one test is explained
  test('explains the section of the result: its two sides, its primary measure, and what a run without a score does', () => {
    assert.equal(mainPhase.mainMeasure, 'plantedFaults')
    const text = result()
    const [spec, plain] = [runsOf(controlPhase, controlPhase.arms), runsOf(mainPhase, mainPhase.plainArms)]
    assert.match(text, /is the result of the comparison/)
    assert.ok(text.includes(`the ${spec} runs of \`spec-backed-4-control\`, where \`openspec\` and \`interlock\` start without the specs, against the ${plain} runs of ${mainPhase.plainArms.map(arm => `\`${arm}\``).join(' and ')} in \`spec-backed-4\``), text.slice(0, 600))
    assert.match(text, /Nobody on either side is given the specs, so the difference is the workflow\. The phase file names the plain side \(`plainArms`\)/)
    assert.match(text, /in the production lines the run added[^\n]*It then runs the run's own tests\.[^\n]*the share of planted faults that made a test fail/)
    assert.match(text, /A run without a score enters nothing\.\*\* Its own suite is red on its own code[^\n]*never counted as 0[^\n]*named with its reason/)
    assert.ok(text.includes(`With more than two of a side's ${spec} left out, that test is not made`))
    assert.match(text, /A run that left a behaviour unmet stays in/)
    assert.match(lineFor("Strength of the arms' own tests"), /the runs without a score, and how often a suite was red/)
  })

  // operator-guide: The tests beside the primary one
  test('names the four secondary tests, keeps their number before the review, and says what is description', () => {
    const text = result()
    assert.match(text, /deals the labels of the two sides again inside each task, 100,000 times[^\n]*It passes at p below 0\.05/)
    assert.match(text, /Four secondary tests\*\* are corrected together, apart from the primary one\.[^\n]*faults found in review, erosion and the cloned share\. For all three, lower is better\. The fourth is the test of \[the living specs\]/)
    assert.match(text, /faults found in review read `unobserved`\. Their test keeps its place among the four/)
    assert.match(text, /The rest is description:\*\*[^\n]*`spec-kit` and `superpowers` ran each task once\. They are ranked and never tested/)
  })

  // operator-guide: The result is read as the plan says; A tie is read as the plan says; What the result would not mean
  test('gives the four readings of the plan in its order, its power figures, and what a lead would not mean', () => {
    const rowsOf = (text, header) => {
      const lines = text.split('\n')
      const at = lines.indexOf(header)
      assert.notEqual(at, -1, `no table with the header ${header}`)
      const end = lines.findIndex((line, index) => index > at && !line.startsWith('|'))
      return lines.slice(at + 2, end).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
    }
    const planText = read('docs', 'spec-backed-4-plan.md')
    const [own, plan] = [rowsOf(result(), '| Outcome | Reading |'), rowsOf(planText, '| Outcome | Reading |')]
    assert.equal(own.length, 4)
    assert.deepEqual(own.map(row => row[0]), plan.map(row => row[0]))
    const readings = [/no reading/i, /the spec workflows leave stronger tests than plain prompting on these tasks/i, /plain prompting leaves stronger tests than the spec workflows on these tasks/i, /no difference in test strength that this design could show/i]
    readings.forEach((pattern, index) => {
      assert.match(own[index][1], pattern)
      assert.match(plan[index][1], pattern)
    })
    const text = result()
    assert.match(text, /The first that fits is the reading/)
    const power = rowsOf(planText, '| True difference in test strength | Primary test | Living specs, at the hardest step of Holm |').map(([points, primary]) => [points.split(' ')[0], primary])
    const said = [...text.matchAll(/of (\d+) points (?:shows )?(\d+) times/g)].map(match => [match[1], match[2]])
    assert.deepEqual(said, power, 'the guide gives other power figures than the plan')
    assert.match(text, /The plan's figures are simulated/)
    assert.match(text, /A tie is reported as the result\.\*\* No further run follows from it/)
    assert.match(text, /What a lead would not mean\.\*\*[^\n]*That is no count of mistakes/)
    assert.match(text, /the number of complete runs, and the table of the behaviours that runs left unmet/)
  })

  // operator-guide: The second question; Behaviours beside the second question
  test('says what the second question is, that its test is one of the four, and that a tie proves nothing', () => {
    const text = specs()
    const [kept, withheld] = [runsOf(mainPhase, controlPhase.arms), runsOf(controlPhase, controlPhase.arms)]
    assert.ok(text.includes(`the ${kept} runs of \`openspec\` and \`interlock\` that kept the specs against the ${withheld} runs of the same two arms in \`spec-backed-4-control\``))
    assert.match(text, /Its test is one of the four secondary tests\*\*[^\n]*inside each arm and task[^\n]*the same difference and the same p, and no verdict/)
    assert.ok(read('lib', 'report-specs.mjs').includes('Not in the test: '), 'the report prints no line "Not in the test:"')
    assert.match(text, /The line `Not in the test:`\*\* names each run without a score/)
    const declaring = mainPhase.tasks.filter(id => Object.values(readJson('tasks', id, 'task.json').behaviours).includes('established'))
    assert.ok(text.includes(`Only ${declaring.map(id => `\`${id}\``).join(' and ')} declare \`established\` behaviours`), declaring.join(', '))
    assert.match(text, /A tie does not prove that the specs do nothing/)
  })

  // operator-guide: The list is frozen before the key; The report is written again; A list that is refused
  test('the list of the faults found in review is frozen, then gets its key, and then the report is written again, after the results are back', () => {
    const at = section.indexOf('### Add the faults found in review')
    assert.ok(at > section.indexOf('### Bring the results back to your account'), 'the list comes before the results are back')
    const text = section.slice(at)
    const steps = ['**1. Put both files in the folder, and do not open the key.**', '**2. Freeze both.**', 'shasum -a 256 faults.json key.json > faults.sha256', 'git add docs/spec-backed-4-faults.sha256', '**3. Write the report again.**', 'node bin/report.mjs spec-backed-4']
    const places = steps.map(step => text.indexOf(step))
    assert.ok(places.every(place => place !== -1), `missing: ${steps.filter((step, index) => places[index] === -1).join('; ')}`)
    assert.deepEqual(places, [...places].sort((x, y) => x - y))
    assert.ok(text.includes('`results/spec-backed-4/review-faults/`'))
    assert.ok(text.includes('{ "schema": "chronometer.review-faults/1", "planted": { "bugs": 24, "found": 20 }, "answers": { "<blind id>": 0 } }'))
    assert.ok(text.includes('{ "<blind id>": { "phase": "<phase id>", "runId": "<run id>" } }'))
    assert.ok(text.includes('`{ "planted": true }`'))
    assert.match(text, /The primary test does not move/)
    assert.match(text, /The report is refused\*\* while one of the three files is missing, when a hash does not match, when a count is no whole number, when an id stands in only one of the two files or twice in one, when two ids name the same run, when an id names a run without a row, or when the key holds no control answer\. Never change either file after the key was opened/)
    for (const block of fencedBlocks(text.split('\n'))) for (const line of block.text.split('\n')) assert.match(line, /^owner\$ /, 'the list is handled on the owner\'s machine')
  })

  test('says that reviewed problems are not in the report of the next run', () => {
    assert.match(lineFor('Reviewed problems'), /only in a phase that the harness reviewed, so not in this one\. It is another count than the faults found in review/)
    for (const file of NEXT_RUN) assert.equal(readJson('phases', file).reviewedProblems, undefined, file)
  })
})

describe('docs/code-quality.md', () => {
  const page = read('docs', 'code-quality.md')

  test('README.md links to it, and it explains each compared measure', () => {
    assert.ok(read('README.md').includes('(docs/code-quality.md)'))
    for (const word of ['Added code lines', 'Erosion', 'Cloned added lines', 'Cyclomatic complexity', 'Cognitive complexity']) assert.ok(page.includes(`**${word}`) || page.includes(`| ${word} |`), word)
  })

  // eval-report: What the headline leaves out. The share of planted faults noticed is the fourth measure under rules 2.
  test('counts three compared measures, and a fourth under version 2 of the graders\' rules, with the smallest adjusted p-value of each', () => {
    const smallest = (tests, tasks) => (tests * 2 / 2 ** tasks).toFixed(3)
    const paragraph = start => page.split('\n').find(line => line.startsWith(start)) ?? assert.fail(`no paragraph starts with "${start}"`)
    const three = paragraph('Three measures are compared with `vibe`')
    assert.ok(three.includes(`nine tests, and the smallest adjusted p-value is ${smallest(9, 9)}`))
    const four = paragraph('A phase under version 2 of the graders\' rules')
    assert.match(four, /a fourth/)
    assert.match(four, /planted faults/)
    assert.ok(four.includes(`twelve tests, and for nine tasks the smallest adjusted p-value is ${smallest(12, 9)}`), four)
    assert.ok(four.includes(smallest(24, 9)), 'all six pairs')
    assert.ok(four.includes(`six tasks at most, and there it is at least ${smallest(12, 6)}`), four)
  })

  test('every source carries a mark', () => {
    const rows = page.split('\n').filter(line => /^\| .*(?:arXiv|ICSME|Softw\.|METR|SlopCodeBench)/.test(line))
    assert.ok(rows.length >= 15, `${rows.length} source rows`)
    for (const line of rows) assert.match(line, /\| (?:fetched again|read once|unconfirmed) \|$/, line)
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
    assert.match(section, /need no reset/i)
    assert.match(section, /only reads the kettle checkout/)
    assert.match(section, /Do not re-clone/)
  })

  test('gives the bin/clean.mjs commands', () => {
    assert.ok(section.includes('node bin/clean.mjs'))
    assert.ok(section.includes('--yes'))
    assert.ok(section.includes('--state'))
  })

  test('A runner that is kept: what the setup script wrote is named, the profile block and the newer Node included', () => {
    const at = section.indexOf('**A runner you keep.**')
    assert.notEqual(at, -1, 'section 6 has no "A runner you keep"')
    const kept = section.slice(at)
    for (const marker of [BLOCK_OPEN, BLOCK_CLOSE]) assert.ok(kept.includes(`\`${marker}\``), marker)
    const disposable = profileBlock().split('\n').map(line => line.replace(/^export /, '')).find(line => /DISPOSABLE/.test(line))
    assert.ok(kept.includes(`\`${disposable}\``), disposable)
    assert.match(kept, /rm -rf [^\n]*~\/opt\/node [^\n]*~\/opt\/node26 /)
    for (const file of ['.zprofile', '.profile', '.bash_profile', '.bash_login']) assert.ok(kept.includes(`~/${file}`), file)
  })
})


// --- the three-way comparison section (change three-way-comparison; spec: operator-guide) --------

describe('docs/operator-guide.md: griddle as a bundle, and its Node pin', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[0])
  const griddleDir = join(REPO, 'targets', 'griddle')

  test('both targets are published as bundles made with --all in the private targets repository, and the runner fetches none by hand', () => {
    const blocks = fencedBlocks(section.split('\n'))
    const owner = blocks.find(block => block.text.includes('owner$ cd ~/IdeaProjects/chronometer-targets'))
    assert.ok(owner, 'no owner block in the targets repository')
    for (const name of ['kettle', 'griddle']) {
      const path = readJson('targets', name, 'target.json').repo.default
      assert.ok(owner.text.includes(`owner$ git -C ${path} bundle create "$PWD/${name}.bundle" --all`), `no bundle of ${name}`)
    }
    assert.match(owner.text, /git commit -am .* && git push$/m)
    // operator-guide: The owner's checkout lacks a published tag
    const lines = owner.text.split('\n')
    const tags = lines.indexOf(`owner$ git -C ${readJson('targets', 'griddle', 'target.json').repo.default} fetch "$PWD/griddle.bundle" 'refs/tags/*:refs/tags/*'`)
    assert.ok(tags > lines.indexOf('owner$ git fetch && git merge --ff-only') && tags < lines.findIndex(line => /bundle create/.test(line)), 'the published tags of griddle are not brought in before the new bundle is made')
    assert.ok(!blocks.some(block => /runner\$ .*\.bundle/.test(block.text)), 'the runner handles no bundle by hand')
    assert.match(section, /renzrollon\/chronometer-targets/)
    assert.ok(existsSync(griddleDir))
  })

  test('no command in the guide gives the runner a URL of a git host for griddle', () => {
    for (const block of BLOCKS) {
      for (const line of block.text.split('\n').filter(text => /griddle/i.test(text))) {
        assert.ok(!/(https?:\/\/|git@|ssh:\/\/)/.test(line), `line ${block.line}: ${line}`)
      }
    }
  })

  test('the doctor target.griddle row is named as the check that the checkout is complete', () => {
    assert.ok(section.includes('target.griddle'))
    assert.match(section, /every commit a griddle task starts from/)
  })

  test('the guide names Node 26 for griddle among the pins, and the pin scan fails when it does not', () => {
    const pins = collectPins().filter(pin => pin.near === 'griddle')
    assert.equal(pins.length, 1)
    assert.equal(pins[0].value, readJson('targets', 'griddle', 'target.json').node)
    assert.deepEqual(missingPins(GUIDE, pins), [])
    assert.equal(missingPins(GUIDE.replaceAll('26.0.0', '25.0.0'), pins).length, 1)
    assert.match(sectionOf(GUIDE_LINES, HEADINGS[1]), /Node\.js for griddle \| 26\.0\.0/)
  })
})

describe('docs/operator-guide.md: the next run, the fourth spec-backed phases', () => {
  const commands = BLOCKS.flatMap(block => block.text.split('\n')).map(line => line.trim().replace(/^(?:runner|operator|owner)\$ /, '')).filter(Boolean)
  const at = (pattern, from = 0) => {
    const index = commands.findIndex((line, position) => position >= from && pattern.test(line))
    assert.notEqual(index, -1, `no command matches ${pattern} after position ${from}`)
    return index
  }
  /** Fails on the first of `order` that a text does not hold after the one before it. */
  const inOrder = (text, order) => {
    let from = 0
    for (const pattern of order) {
      const hit = text.slice(from).search(pattern)
      assert.notEqual(hit, -1, `nothing matches ${pattern} in its place`)
      from += hit + 1
    }
  }
  const between = (start, end) => {
    const [first, last] = [GUIDE.indexOf(start), GUIDE.indexOf(end)]
    assert.ok(first !== -1 && last > first, `the guide has no text from "${start}" to "${end}"`)
    return GUIDE.slice(first, last)
  }
  const lineOf = (text, pattern) => text.split('\n').find(line => pattern.test(line)) ?? assert.fail(`no line matches ${pattern}`)
  const next = between('### The next run', '## 1. Get the code')
  const phases = NEXT_RUN.map(file => readJson('phases', file))
  const running = sectionOf(GUIDE_LINES, HEADINGS[3])
  const names = list => (list.length === 0 ? 'none' : list.map(name => `\`${name}\``).join(', '))
  const [control, main] = phases
  /** The commands bin/compare.mjs starts on a ready runner, as its own code gives them. */
  const steps = stepsOf({ phase: main, control, phaseRef: main.id, controlRef: control.id })
  const typed = step => ['node', step.script, ...step.args].join(' ')
  const exactly = text => new RegExp(`^(?:caffeinate -i )?${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  const ONE_COMMAND = /^caffeinate -i node bin\/compare\.mjs spec-backed-4$/

  // operator-guide: The steps are in order
  const order = [
    /bundle create \S+ --all$/,
    /^tar .*\bruns results probes$/,
    /^git fetch origin && git reset --hard origin\/main$/,
    /\bsh setup\.sh spec-backed-4;/,
    /^node bin\/doctor\.mjs --network spec-backed-4$/,
    /^node bin\/probe\.mjs builtin-skills --phase spec-backed-4 /,
    /^node bin\/doctor\.mjs spec-backed-4$/,
    /^node bin\/compare\.mjs spec-backed-4 --dry-run$/,
    ONE_COMMAND,
    ...steps.map(step => exactly(typed(step)))
  ]

  test('the commands run from the published bundles to the report, in order', () => {
    let from = 0
    for (const pattern of order) from = at(pattern, from) + 1
    assert.ok(!commands.some(line => /^git pull\b/.test(line)), 'the guide pulls')
  })

  // operator-guide: The one command comes first
  test('the one command stands before the single commands, which are the ones it runs, and is the first paid step after the probes', () => {
    assert.equal(steps.length, 7)
    const single = steps.map(step => at(exactly(typed(step))))
    assert.ok(at(ONE_COMMAND) < Math.min(...single))
    const paid = commands.findIndex(line => /node bin\/(?:compare|run|review)\.mjs /.test(line) && !line.includes('--dry-run'))
    assert.equal(paid, at(ONE_COMMAND))
    const text = between('### The one command', '### The single steps')
    assert.match(text, /asks once for a `yes`/)
    assert.match(text, /You can run it again after any stop\.\*\* A run that has a row is not made or paid for again/)
    assert.match(text, /starts the setup once, which asks its own questions/)
    assert.match(text, /not given the targets token\.\*\*[^\n]*run the setup script of section 2 yourself/)
    inOrder(text, [/\*\*It checks the runner\*\*/, /\*\*It runs the control\*\*/, /\*\*It reads the control by a fixed rule\*\*/, /\*\*It runs the comparison\*\*/])
    assert.match(sectionOf(GUIDE_LINES, HEADINGS[2]), /The one command of section 4 makes this check itself, and runs each probe that has no passing verdict/)
  })

  // operator-guide: Every exit code has an answer
  test('every exit code of the one command is in the table, with what to do, and no other', () => {
    const rows = new Map(running.split('\n').filter(line => /^\| \d+ \|/.test(line)).map(line => {
      const [code, what, answer] = line.split('|').slice(1, -1).map(cell => cell.trim())
      return [Number(code), { what, answer }]
    }))
    assert.deepEqual([...rows.keys()], [...Object.values(EXIT), USAGE_LIMIT_EXIT].sort((a, b) => a - b))
    const { DONE, STEP, REFUSED, GATE } = EXIT
    for (const [code, what, answer] of [
      [DONE, /every run has a row, and the reports are written/, /they name the runs that are not scored\. Then read the results \(section 5\)/],
      [STEP, /a step failed, the runner is not ready, the API refused the token, two runs in a row failed in the harness, or the comparison ended with runs missing/, /run the same command again\. When runs are missing, raise `ceilingUsd` in `phases\/spec-backed-4\.json` first/],
      [REFUSED, /no `yes`/, /nothing was started/],
      [GATE, /the control stopped it, or can no longer pass, and no run of the comparison was started/, /Settle that first/],
      [USAGE_LIMIT_EXIT, /a usage limit, a server error of the API, no connection, or an arm's setup that failed before it spent anything/, /run the same command again/],
    ]) {
      assert.match(rows.get(code).what, what)
      assert.match(rows.get(code).answer, answer)
    }
  })

  // operator-guide: The rule is the command's
  test('the rule that reads the control is the one of the command and of the plan', () => {
    const NUMBERS = Object.keys(NUMBER_WORDS)
    const perArm = control.arms.map(arm => interleave(control).filter(cell => cell.arm === arm).length)
    assert.equal(new Set(perArm).size, 1)
    const [allowed, planned] = [MAX_NOT_PASSED, perArm[0]].map(count => NUMBERS.find(word => NUMBER_WORDS[word] === count))
    const rule = lineOf(running, /^3\. \*\*It reads the control by a fixed rule/)
    assert.ok(rule.includes(`A run passes when it was scored and completed its workflow. ${names(control.arms).replace(', ', ' and ')} each pass when at most ${allowed} of their ${planned} runs does not, and each task has one that does`), rule)
    assert.match(rule, /before the comparison is paid for/)
    assert.ok(read('docs', 'spec-backed-4-plan.md').includes(`at most ${allowed} of its ${planned} runs of the control does not, and each task has one that does`))
  })

  test('each phase starts once in a plain command, and only its report follows the planted faults', () => {
    const once = pattern => {
      const hits = commands.filter(line => pattern.test(line))
      assert.equal(hits.length, 1, `${pattern} matches ${hits.length} commands`)
      return at(pattern)
    }
    const starts = phases.map(({ id }) => once(new RegExp(`node bin/run\\.mjs ${id}$`)))
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b))
    for (const { id } of phases) assert.ok(once(new RegExp(`node bin/mutation\\.mjs ${id}$`)) < once(new RegExp(`^node bin/report\\.mjs ${id}$`)), id)
    assert.match(running, /`bin\/mutation\.mjs` makes no model call\.[^\n]* must come before the report/)
    for (const phase of phases) assert.equal(phase.everyFaultSite, true, phase.id)
    assert.match(running, /one at every site and one at a time[^\n]*It refuses `--max` for these phases/)
  })

  // operator-guide: Every declared probe is there. phase-zero-probes: Declared probes gate.
  test('every probe the six arms declare is run for spec-backed-4, under the caps that the one command gives it', () => {
    const wanted = declaredProbes('spec-backed-4')
    assert.equal(main.arms.length, 6)
    assert.equal(wanted.length, 6, wanted.join(', '))
    for (const id of ['builtin-skills', ...wanted]) {
      const line = commands[at(new RegExp(`^node bin/probe\\.mjs ${id} --phase spec-backed-4(?: |$)`))]
      assert.equal(line, typed(probeStepOf(id, main.id)))
      if (id.endsWith('-chain')) assert.ok(line.endsWith(CHAIN_FLAGS), line)
    }
  })

  test('spec-backed-4 holds every arm and task of both phases, so its setup, doctor and probes serve both, as the guide says', () => {
    for (const phase of phases) {
      for (const key of ['arms', 'tasks']) for (const name of phase[key]) assert.ok(main[key].includes(name), `${phase.id} has ${name}, which spec-backed-4 lacks`)
    }
    assert.match(subsectionOf('### Run the setup script'), /`spec-backed-4` holds every arm and all four tasks of the next run/)
  })

  // operator-guide: The table says what the phase files say
  test('the table gives the arms, the living specs, the runs and the ceiling of each phase file, in the order of the run', () => {
    const rows = next.split('\n').filter(line => line.startsWith('| `spec-backed-4'))
    assert.deepEqual(rows.map(line => line.split('|')[1].trim()), phases.map(phase => `\`${phase.id}\``))
    phases.forEach((phase, index) => {
      const cells = rows[index].split('|').slice(1, -1).map(cell => cell.trim())
      assert.equal(cells[1], names(phase.arms), 'arms')
      assert.equal(cells[2], names(phase.livingSpecsFor), 'living specs')
      assert.equal(cells[3], index === 0 ? names(phase.tasks) : 'the same', 'tasks')
      assert.equal(Number(cells[4].match(/^\d+/)[0]), interleave(phase).length, 'runs')
      assert.equal(cells[7], `$${phase.ceilingUsd.toLocaleString('en-US')}`, 'ceiling')
    })
    for (const phase of phases) assert.deepEqual(phase.tasks, phases[0].tasks)
  })

  test('the text under the table says what the living specs are, who starts without them, and how the report labels it', () => {
    assert.match(next, /The living specs are the files in griddle's `openspec\/` folder/)
    assert.match(next, /the other four arms start from a copy without the folder/)
    assert.match(next, /\]\(spec-backed-4-plan\.md\) was fixed before the first run/)
    assert.match(next, /One test decides, and it is about the tests that a run wrote\.\*\* It compares the share of small planted faults that a run's own tests notice/)
    assert.match(next, /^1\. Does a spec workflow leave better code than plain prompting, when nobody is given the specs\?[^\n]*against those of `vibe` and `plan-mode`/m)
    assert.match(next, /^2\. Do the living specs add anything\?/m)
    assert.match(next, /The faults found in review come after the runs\.\*\* The review is made outside the harness/)
    assert.match(lineOf(next, /^\*\*Held the same for every arm:\*\*/), /What is not the same, on purpose, is the living specs: [^\n]*`unequal inputs`, but for those of the main question/)
  })

  const packs = between('### Add the packs to `open-tasks-opus-5-6`', '### The packs comparison')

  // operator-guide: The packs join the sixteen rows
  test('adding the packs checks for the sixteen rows first, then probes, runs, judges and reports', () => {
    inOrder(packs, [/must print 16/, /grep -c '"phase":"open-tasks-opus-5-6"' results\/runs\.jsonl/, /probe\.mjs mattpocock-chain/, /bin\/run\.mjs open-tasks-opus-5-6/, /bin\/judge\.mjs open-tasks-opus-5-6/, /bin\/report\.mjs open-tasks-opus-5-6/])
  })

  // operator-guide: The packs need an earlier commit
  test('the packs section is optional and runs from the last commit that can run its phase: main refuses it, and the way back to main comes after the report', () => {
    inOrder(packs, [/\*\*This is optional now\.\*\* `spec-kit` and `superpowers` ran in `spec-backed`/, /`main` no longer runs this phase/, /^\s*runner\$ tar .*\bruns results probes$/m, /^\s*runner\$ git fetch origin && git checkout a701718$/m, /with `open-tasks-opus-5-6` in place of `spec-backed-4`/, /must print 16/, /bin\/report\.mjs open-tasks-opus-5-6/, /`git switch main`/])
    assert.ok(!fencedBlocks(packs.split('\n')).some(block => /reset --hard/.test(block.text)), 'a block of the section resets to a commit that cannot run the phase')
  })

  test('every place that sends a reader to the 12 pack runs names the commit they need', () => {
    const others = sectionOf(GUIDE_LINES, '## Other phases')
    for (const [what, line] of [
      ['the table of the other phases', lineOf(others, /^\| `open-tasks-opus-5-6` \|/)],
      ['the changelog', lineOf(read('CHANGELOG.md'), /12 runs are left of 28/)],
      ['README.md', lineOf(read('README.md'), /#add-the-packs-to-open-tasks-opus-5-6/)],
    ]) assert.ok(line.includes('`a701718`'), `${what} does not name the commit`)
    assert.match(lineOf(others, /^\| `open-tasks-opus-5-6` \|/), /16 of 28 runs done/)
  })

  // operator-guide: The fair tasks may run first
  test('the fair tasks are said to be independent of the next run, before or after it, and both need main', () => {
    const fair = between('### The fair tasks', '### Review the answers of a phase')
    const note = lineOf(fair, /^\*\*The fair tasks do not depend on the next run\.\*\*/)
    assert.match(note, /before it or after it/)
    assert.match(note, /Running them first keeps the result with equal inputs apart/)
    assert.match(note, /Both need `main`/)
    assert.doesNotMatch(fair, /open-tasks-opus-5-6` first/)
  })

  test('the backup comes before the reset, and says why not to pull', () => {
    const section = sectionOf(GUIDE_LINES, HEADINGS[0])
    assert.match(section, /back up first, because the reset drops local commits\. Do not pull/)
  })

  // operator-guide: The costs are marked as estimates
  test('the costs are the estimates of the plan, scaled from the runs of spec-backed, and what the planted faults take is said', () => {
    const plan = read('docs', 'spec-backed-4-plan.md')
    for (const [{ id }, cost] of phases.map((phase, index) => [phase, [158, 332][index]])) {
      const row = lineOf(next, new RegExp(`^\\| \`${id}\` \\|`))
      assert.ok(row.includes(`| about $${cost} |`), row)
      assert.ok(lineOf(plan, new RegExp(`^\\| \`${id}\` \\|`)).includes(`| about $${cost} |`), `the plan gives another estimate for ${id}`)
    }
    for (const text of [next, plan]) {
      assert.match(text, /about \$490/)
      assert.match(text, /about 26 hours/)
      assert.match(text, /about 7 (?:hours )?more/)
    }
    const hours = phases.map(({ id }) => Number(lineOf(next, new RegExp(`^\\| \`${id}\` \\|`)).match(/\| about (\d+) hours \|/)?.[1]))
    assert.equal(hours[0] + hours[1], 26)
    assert.match(next, /scaled from the 13 runs of `spec-backed`, not measured/)
    assert.match(next, /Dollars are list prices/)
    assert.match(next, /Measuring the planted faults calls no model\.[^\n]*a fault at every site \(`everyFaultSite`\)\. That is an estimate from the answers that were measured so[^\n]*On a runner it is not measured/)
  })

  const step = (from, to) => between(`**${from}. `, to ? `**${to}. ` : '### If a phase stops')

  const review = between('### Review the answers of a phase', '### Add the packs to')
  const reviewCommands = fencedBlocks(review.split('\n')).flatMap(block => block.text.split('\n')).map(line => line.trim().replace(/^runner\$ /, ''))
  const reviews = commands.filter(line => /bin\/review\.mjs /.test(line))
  const listNamed = line => line.match(/--answers \.cache\/review\/([\w.-]+\.json)/)?.[1]
  const check = between('**First, check the review.**', '**Then review the runs')

  // operator-guide: The review is a section of its own
  test('the review is one section of the other phases, said to be no part of the next run, and its commands stand in order', () => {
    assert.ok(sectionOf(GUIDE_LINES, '## Other phases').includes(review.trimEnd()), 'the section is not under "Other phases"')
    assert.match(review, /\*\*This is not part of the next run\.\*\*/)
    const all = commands.filter(line => /bin\/(?:review|grid|cards)\.mjs /.test(line))
    assert.deepEqual(all, reviewCommands.filter(line => /bin\/(?:review|grid|cards)\.mjs /.test(line)), 'a command of the review stands outside its section')
    inOrder(reviewCommands.join('\n'), [
      /^mkdir -p \.cache\/review && cp -R \S*chronometer-targets\/review\/\. \.cache\/review\/$/m,
      /^node bin\/review\.mjs spec-backed --dry-run /m,
      /^node bin\/review\.mjs <phase> --dry-run .*--answers /m,
      /node bin\/review\.mjs spec-backed --ceiling-usd /,
      /node bin\/review\.mjs <phase> --ceiling-usd .*--answers /,
      /node bin\/grid\.mjs spec-backed --tasks griddle-7-2 --answers /,
      /node bin\/grid\.mjs <phase> .*--listed-only$/m,
      /^node bin\/cards\.mjs draw spec-backed$/m,
      /^node bin\/cards\.mjs score spec-backed$/m,
      /node bin\/review\.mjs <control> /,
      /node bin\/review\.mjs <phase> .*--every-run /,
      /^caffeinate -i node bin\/grid\.mjs <phase> --answers /m,
      /^node bin\/report\.mjs <phase>$/m
    ])
  })

  test('every review command has a ceiling and the review model that the third plan names', () => {
    const model = read('docs', 'spec-backed-3-plan.md').match(/The review model is `([^`]+)`/)?.[1]
    assert.ok(model, 'the plan names no review model')
    assert.equal(reviews.length, 6)
    for (const line of reviews) {
      assert.match(line, /--ceiling-usd \d+(?: |$)/)
      assert.ok(line.endsWith(` --review-model ${model}`), line)
    }
  })

  test('the check reviews and grids the stored runs without superpowers, and the listed answers under the phase that wants the review', () => {
    const stored = reviews.filter(line => /review\.mjs spec-backed /.test(line))
    assert.equal(stored.length, 2)
    for (const line of stored) {
      assert.match(line, / --every-run --tasks griddle-7-2 /)
      assert.deepEqual(line.match(/--arms (\S+)/)[1].split(','), readJson('phases', 'spec-backed.json').arms.filter(arm => arm !== 'superpowers'))
    }
    // One list for the review and for the grid of the listed answers, and no other command takes it.
    const listed = reviews.filter(listNamed)
    const grids = commands.filter(line => /bin\/grid\.mjs /.test(line))
    const alone = grids.filter(line => line.includes('--listed-only'))
    assert.deepEqual([listed.length, alone.length], [2, 2])
    assert.equal(new Set([...listed, ...alone].map(listNamed)).size, 1)
    for (const line of [...listed, ...alone]) assert.match(line, /\.mjs <phase> /)
    for (const line of grids) if (!alone.includes(line)) assert.notEqual(listNamed(line), listNamed(alone[0]), line)
  })

  // operator-guide: The private inputs are put in place
  test('the private inputs come from the targets repository, and the stored runs must be on the machine', () => {
    assert.match(check, /`review\/` folder of the private targets repository/)
    assert.match(check, /stored runs of `spec-backed` must lie under `runs\/`, with their rows in `results\/runs\.jsonl`, on the machine where the check runs/)
  })

  // operator-guide: A threshold that is not met
  test('the five thresholds name their grids, and the guide says what to do when one is not met or cannot be read', () => {
    const rows = check.split('\n').filter(line => /^\| [1-5]\. /.test(line))
    assert.equal(rows.length, 5)
    const grids = [/each of the two grids/, /griddle-10/, /griddle-7-2/, /griddle-10/, /cards of `griddle-7-2`/]
    rows.forEach((row, index) => assert.match(row, grids[index]))
    assert.match(check, /did not finish, or a grid is incomplete\.\*\* Repeat the review command [^\n]*then the grid command until its grid is complete, and read the threshold then/)
    assert.match(check, /All five are met\.\*\* The owner sets `reviewedProblems` to `measure`[^\n]*before the first row of the phase or its control/)
    assert.match(check, /not met, or stays unread only because a call cannot be sent\.\*\* Leave `reviewedProblems` as `leads`\./)
  })

  // operator-guide: The grid's time is given
  test('the guide says how long a grid takes', () => {
    assert.match(check, /number of cells from the grid's dry run\. Each cell is one start of the target's runner on a fresh copy\. A stopped grid goes on where it stopped/)
  })

  // operator-guide: The review covers the sixteen runs of the test
  test('the review covers every run of the control and of its arms in the phase, and the grid holds the reference answers', () => {
    const text = review.slice(review.indexOf('**Then review the runs'))
    const own = reviews.find(line => /review\.mjs <phase> .*--every-run/.test(line))
    const ofControl = reviews.find(line => /review\.mjs <control> /.test(line))
    for (const line of [own, ofControl]) assert.match(line, / --every-run /)
    assert.ok(own.includes(` --arms ${control.arms.join(',')} `), own)
    assert.doesNotMatch(ofControl, /--arms/)
    assert.match(text, /`references\.json` holds the reference answer of each task/)
    const grids = fencedBlocks(text.split('\n')).flatMap(block => block.text.split('\n')).filter(line => /grid\.mjs /.test(line))
    assert.equal(grids.length, 2)
    for (const line of grids) assert.equal(listNamed(line), 'references.json')
    assert.match(text, /repeat it until the grid's dry run waits for nothing, or only for an answer whose call was not sent\.[^\n]*`unobserved`, and that does not hold up the report/)
  })

  // operator-guide: The control is read before the comparison; Nothing is tuned towards an arm
  test('the control is read before the comparison: the whole workflow, no recipe change, nothing dropped, and only the tests of the plan', () => {
    assert.match(step(1, 2), /start from a copy without the `openspec\/` folder/)
    const text = step(2, 3)
    assert.match(text, /The one command does this by the rule above\. By hand nobody does it for you/)
    assert.match(text, /each run of `openspec` and of `interlock` whether it did its whole workflow/)
    for (const id of ['workflow-complete', 'scope']) assert.ok(text.includes(`- **\`${id}\`**`), id)
    assert.match(text, /write under `openspec\/` as their own files/)
    // An arm cannot work without the folder
    assert.match(text, /stop there\.\*\* Both questions of the plan need both arms\. That is a finding, and you settle it before the comparison: change the plan before anything else is paid for\. Do not change the arm's recipe once a phase has rows for it/)
    // The control stopped at its ceiling
    assert.match(text, /Runs of the control are missing\.\*\*[^\n]*Raise `ceilingUsd` in `phases\/spec-backed-4-control\.json`/)
    // Unmet behaviours are read for both sides at once
    assert.match(text, /Leave the reading of single unmet behaviours until both phases are complete/)
    assert.match(text, /How well an arm did changes nothing\*\*, its planted faults included\. No arm leaves `spec-backed-4` because of the control, and no round is added to either phase later/)
    // A change after the first row
    assert.match(text, /After either phase has rows, do not change a test, a step cap, a recipe or a task\.\*\* It would be fitted to the arms' answers/)
    assert.match(text, /compared with `spec-backed-4` by the tests the plan names\.\*\* The report of `spec-backed-4` holds them/)
    assert.match(step(3, 4), /right after the control, so that the two sides differ little in time/)
  })

  // operator-guide: A test repaired after the control ran; A fault in the runs themselves; One cause fails most behaviours
  test('unmet behaviours are read last, for both phases, and a corrected test costs no run', () => {
    const text = step(4)
    assert.match(text, /both phases have all their rows/)
    assert.match(text, /for the runs of both phases alike, and decide whether the run or the test is wrong/)
    assert.match(text, /left most behaviours of a task unmet\.\*\* Suspect the test's own preparation first[^\n]*The one command does not stop for it/)
    assert.match(text, /someone who is not told which arm or which phase gave the answer/)
    assert.match(text, /the stored answers of both phases are graded again\*\*, with `node bin\/grade\.mjs phase <phase>` for each[^\n]*No run is made or paid for again[^\n]*The rows in the ledger stay as they are, and the results give both counts/)
    assert.match(text, /Only a fault in the runs themselves needs new runs\*\*, under new ids: a wrong arm, a wrong input, a wrong start of a task, or a failure of the harness/)
    assert.match(read('docs', 'spec-backed-4-plan.md'), /The stored answers of both are then graded again, and the results give both counts/)
  })

  test('README.md names both phases as the next run, in order, and links to the guide and the plan', () => {
    const line = lineOf(read('README.md'), /^The next run is /)
    inOrder(line, phases.map(phase => new RegExp(`\`${phase.id}\``)))
    assert.ok(line.includes('(docs/operator-guide.md#the-next-run)'))
    assert.ok(line.includes('(docs/spec-backed-4-plan.md)'))
    assert.ok(line.includes('`node bin/compare.mjs spec-backed-4`'), line)
    const row = lineOf(read('README.md'), /^\| `node bin\/compare\.mjs /)
    for (const code of [...Object.values(EXIT), USAGE_LIMIT_EXIT]) assert.match(row, new RegExp(`\\b${code} (?:when|at)\\b`), `the README does not explain exit code ${code}`)
  })

  test('README.md lists the open tasks, and the changelog holds one entry for them', () => {
    const readme = read('README.md')
    for (const id of ['T11', 'T12', 'T13', 'griddle-7']) assert.ok(readme.includes(`| ${id} |`), `README.md lists no ${id} row`)
    const entries = read('CHANGELOG.md').split('\n').filter(line => /^- /.test(line) && /open tasks/i.test(line) && /T11/.test(line))
    assert.equal(entries.length, 1)
  })
})

// --- the packs comparison and the readiness probes ---------------------------------------------

/** The cap flags of a chain probe, which no phase ceiling bounds. */
const CHAIN_FLAGS = '--max-budget-usd 10 --max-turns 200 --timeout-minutes 45'

const NUMBER_WORDS = Object.freeze({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 })

/** Each "<number> readiness probes" in a text whose number is not `count`, as `{ line, text }`. */
export function wrongProbeCounts(text, count) {
  const hits = []
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+) readiness probes\b/gi)) {
      const said = NUMBER_WORDS[match[1].toLowerCase()] ?? Number(match[1])
      if (said !== count) hits.push({ line: index + 1, text: match[0] })
    }
  })
  return hits
}

/** The ids of `ids` that a text does not name in backticks. */
export function unnamedProbes(text, ids) {
  return ids.filter(id => !text.includes(`\`${id}\``))
}

/** The readiness probes the arms of a phase declare, without repeats, in the order of the arms. */
function declaredProbes(phaseId) {
  const found = []
  for (const arm of readJson('phases', `${phaseId}.json`).arms) {
    const file = join('arms', arm, 'arm.json')
    if (!existsSync(join(REPO, file))) continue
    for (const id of readJson('arms', arm, 'arm.json').probes ?? []) if (!found.includes(id)) found.push(id)
  }
  return found
}

describe('docs/operator-guide.md: the readiness probes are counted by the code', () => {
  // phase-zero-probes: Readiness probes are run by name. `all` names every readiness probe, and the documents count them.
  test('README.md and docs/workflow-test-plan.md say no number of readiness probes but the code\'s', () => {
    assert.equal(READINESS_PROBE_IDS.length, 8)
    for (const [file, text] of DOCS.filter(([name]) => name !== 'docs/operator-guide.md')) {
      assert.deepEqual(wrongProbeCounts(text, READINESS_PROBE_IDS.length), [], `${file} counts the readiness probes wrongly`)
    }
    assert.match(read('README.md'), /prints the eight readiness probes it did not run/)
    assert.match(read('docs', 'workflow-test-plan.md'), /names the eight readiness probes it did not run/)
  })

  test('the counter fails four, and any number but the code\'s', () => {
    assert.equal(wrongProbeCounts('`all` prints the four readiness probes it did not run', 8).length, 1)
    assert.equal(wrongProbeCounts('names Seven readiness probes', 8).length, 1)
    assert.equal(wrongProbeCounts('prints 9 readiness probes', 8).length, 1)
    assert.deepEqual(wrongProbeCounts('prints the eight readiness probes; the four probes that are not readiness probes', 8), [])
  })

  // phase-zero-probes: Declared probes gate every phase that lists the arm. What phase-0 needs is what its arms declare.
  test('each sentence on what phase-0 needs names every probe that an arm of phases/phase-0.json declares', () => {
    const wanted = declaredProbes('phase-0')
    for (const id of ['project-skill', 'plugin-slash-user-only', 'spec-kit-chain', 'superpowers-chain', 'mattpocock-chain', 'plugin-slash', 'interlock-chain']) {
      assert.ok(wanted.includes(id), `phase-0 no longer declares ${id}: update this test`)
    }
    const readmeLine = read('README.md').split('\n').find(line => line.startsWith('3. `node bin/probe.mjs all`'))
    assert.ok(readmeLine, 'README.md run order has no step 3')
    const planLine = read('docs', 'workflow-test-plan.md').split('\n').find(line => line.startsWith('`node bin/probe.mjs all` runs four probes'))
    assert.ok(planLine, 'the test plan has no §3 opening paragraph')
    for (const [name, line] of [['README.md step 3', readmeLine], ['the test plan §3', planLine]]) {
      assert.deepEqual(unnamedProbes(line, wanted), [], `${name} leaves out a probe that phase-0 needs`)
    }
  })

  test('the coverage check fails a sentence that leaves a probe out', () => {
    const wanted = declaredProbes('phase-0')
    assert.deepEqual(unnamedProbes('`phase-0` needs `plugin-slash` and `interlock-chain`', wanted).includes('mattpocock-chain'), true)
    assert.deepEqual(unnamedProbes(wanted.map(id => `\`${id}\``).join(' '), wanted), [])
  })

  test('the test plan counts the pack chains, their worst cases and the ceiling that does not apply to a probe', () => {
    const plan = read('docs', 'workflow-test-plan.md')
    const row = id => plan.split('\n').find(line => line.startsWith(`| \`${id}\` |`))
    for (const [id, worst] of [['spec-kit-chain', '200 USD'], ['superpowers-chain', '110 USD'], ['mattpocock-chain', '160 USD']]) {
      assert.ok(row(id), `no §3 row for ${id}`)
      assert.ok(row(id).includes(`Worst case ${worst}`), `${id} row has no worst case of ${worst}`)
      assert.match(row(id), /`ceilingUsd` does not apply/)
    }
    assert.ok(row('plugin-slash-user-only'))
    assert.match(row('plugin-slash'), /interlock, superpowers, pstack/)
    assert.match(row('project-skill'), /openspec, spec-kit/)
    assert.ok(!/§5\.6's marker fix still applies/.test(row('superpowers-bootstrap')))
    assert.match(row('superpowers-bootstrap'), /declares no marker/)
    assert.match(plan, /equal the three step caps above/)
    assert.match(plan, /not refused by `phase-0`/)
    assert.match(plan, /superpowers \(2 steps, up to 11/)
    assert.match(plan, /that step's own `repeatUntil\.max`/)
    assert.ok(!plan.includes('setup.sh:47'), 'the uv row cites a line number')
  })
})

describe('docs/operator-guide.md: The other phases', () => {
  const section = sectionOf(GUIDE_LINES, '## Other phases')
  const commands = fencedBlocks(section.split('\n')).flatMap(block => block.text.split('\n')).map(line => line.replace(/^runner\$ /, '').trim())

  test('every shipped phase is named, the next run in the running section and the rest here', () => {
    for (const file of readdirJson('phases').filter(name => name.endsWith('.json') && !NEXT_RUN.includes(name))) {
      assert.ok(section.includes(`\`${file.replace(/\.json$/, '')}\``), `"Other phases" does not name ${file}`)
    }
  })

  // operator-guide: The phases that were prepared and never run
  test('the second and the third spec-backed comparison are named as removed before any run, with what took their place', () => {
    for (const [number, next, word] of [[2, 3, 'second'], [3, 4, 'third']]) {
      const ids = of => [`spec-backed-${of}-control`, `spec-backed-${of}`]
      const row = section.split('\n').find(line => line.startsWith(`| ${ids(number).map(id => `\`${id}\``).join(', ')} | the ${word} spec-backed comparison |`)) ?? assert.fail(`no row for the ${word} comparison`)
      assert.match(row, /both were removed before any run/)
      assert.ok(row.includes(`${ids(next).map(id => `\`${id}\``).join(' and ')} took their place`), row)
      assert.ok(row.includes(`[Its plan](spec-backed-${number}-plan.md) is kept`), row)
      for (const id of ids(number)) assert.ok(!existsSync(join(REPO, 'phases', `${id}.json`)), id)
    }
    assert.match(read('docs', 'spec-backed-2-plan.md').split('\n').slice(0, 4).join('\n'), /Superseded on 2026-12-30, before any run, by \[the third comparison\]\(spec-backed-3-plan\.md\)/)
  })

  // operator-guide: The control of the first comparison is not needed
  test('spec-backed-control is said to be no longer needed, and no command of the guide runs it', () => {
    const row = section.split('\n').find(line => line.startsWith('| `spec-backed-control` |')) ?? assert.fail('no row for spec-backed-control')
    assert.match(row, /not run, and not needed any more: `spec-backed-4-control` is read for the same thing/)
    for (const block of BLOCKS) assert.doesNotMatch(block.text, /spec-backed-control/, `the block at line ${block.line}`)
  })

  test('the one command is said to be for a phase that names a control, which no other phase does', () => {
    assert.match(section, /The one command takes only a phase that names a `control`, and none of these does/)
    const named = readdirJson('phases').filter(name => name.endsWith('.json') && readJson('phases', name).control !== undefined)
    assert.deepEqual(named, ['spec-backed-4.json'])
  })

  // operator-guide: The probe step states what the chains may cost
  test('every probe of the packs is run by name, the chains with the cap flags and their worst case', () => {
    for (const id of declaredProbes('packs-smoke')) {
      const flags = id.endsWith('-chain') ? ` ${CHAIN_FLAGS}` : ''
      assert.ok(commands.includes(`node bin/probe.mjs ${id} --phase packs-smoke${flags}`), id)
    }
    assert.match(section, /no phase ceiling covers a probe/)
    for (const worst of ['200 USD for `spec-kit-chain`', '110 USD for `superpowers-chain`', '160 USD for `mattpocock-chain`']) assert.ok(section.includes(worst), worst)
    assert.match(section, /not the ones the doctor prints, which carry no cap/)
  })

  // operator-guide: An arm that cannot finish is taken out
  test('a no takes the arm out; unobserved and not fired are no verdict; packs are read through vibe', () => {
    assert.match(section, /\*\*`no`:\*\* take the arm out of both phase files before either has a row/)
    assert.match(section, /\*\*`unobserved` or `not fired`:\*\* not a verdict on the arm/)
    assert.match(section, /each arm's difference from `vibe` in its own phase\. No p-value covers such a pair/)
  })

  test('README.md links to the section, and points to its probes first', () => {
    const readme = read('README.md')
    assert.ok(readme.includes('docs/operator-guide.md#the-packs-comparison'))
    assert.match(readme, /Its probes come first/)
  })

  test('docs/eli5.md names the packs comparison and says that its probes come first', () => {
    const eli5 = read('docs', 'eli5.md')
    assert.match(eli5, /packs comparison/i)
    assert.match(eli5, /its probes come first/)
  })

  test('the changelog holds one entry for the packs comparison', () => {
    const entries = read('CHANGELOG.md').split('\n').filter(line => /^- /.test(line) && /packs comparison/i.test(line) && /`The packs comparison`/.test(line))
    assert.equal(entries.length, 1)
  })
})
