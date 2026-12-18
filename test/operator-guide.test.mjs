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
import { READINESS_PROBE_IDS } from '../lib/probe-ids.mjs'
import { BLOCK_CLOSE, BLOCK_OPEN, profileBlock } from '../lib/setup-plan.mjs'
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
    // operator-guide: Packs comparison from an existing runner. The packs comparison is the last section, after
    // the three-way section and the open tasks.
    assert.deepEqual(all.slice(-4), ['## When a step fails', '## The three-way comparison', '## The open tasks', '## The packs comparison'])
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

  // operator-guide: The setup script is presented in the installing section. The section gained the script's
  // subsection, which names neither system, so the two account blocks are looked for where they are.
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

/** The Node versions on the download lines of a text. */
export const nodeDownloads = text => [...new Set([...text.matchAll(/nodejs\.org\/dist\/v(\d+\.\d+\.\d+)\//g)].map(match => match[1]))]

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

  test('The script comes before the by-hand blocks, and after the account-creation blocks', () => {
    const at = pattern => blocks.findIndex(block => pattern.test(block.text))
    const run = at(/^\s*runner\$ sh setup\.sh$/m)
    assert.notEqual(run, -1, 'no block runs sh setup.sh')
    assert.ok(Math.max(at(/sysadminctl -addUser/), at(/useradd -m/)) < run, 'the script comes before an account block')
    assert.ok(run < at(/nodejs\.org\/dist/), 'a Node download block comes before the script')
    assert.ok(blocks.some(block => /^\s*runner\$ sh setup\.sh <phase>$/m.test(block.text)), 'no block names a phase')
    assert.match(subsectionOf('### Install Node, the tools and the profile'), /the same steps as the setup script, done manually/)
  })

  test('The guide and the script install the same Node', () => {
    assert.ok(pinned, 'setup.sh has no NODE_VERSION line')
    const downloads = nodeDownloads(section)
    assert.deepEqual(downloads, [pinned], `section 2 downloads Node ${downloads.join(', ')} and setup.sh pins ${pinned}`)
    assert.ok(script.includes(`Node ${pinned}`), `the subsection does not name Node ${pinned}`)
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

  test('the two version checks see a difference', () => {
    assert.deepEqual(nodeDownloads('https://nodejs.org/dist/v22.21.0/SHASUMS256.txt https://nodejs.org/dist/v22.20.0/x'), ['22.21.0', '22.20.0'])
    assert.deepEqual(unmetFloors('22.20.0', [{ who: 'a', floor: '22.21' }, { who: 'b', floor: '22.9.0' }]), [{ who: 'a', floor: '22.21' }])
  })

  test('The guide never hands the token to the script', () => {
    const running = BLOCKS.filter(block => runsSetup(block.text))
    assert.ok(running.length >= 2)
    for (const block of running) for (const authVar of AUTH_VARS) assert.ok(!block.text.includes(authVar), `the block at line ${block.line} names ${authVar}`)
  })

  test('says what the script asks, what it does not do and what its three lists mean', () => {
    assert.match(script, /It asks three things/)
    for (const word of ['type `disposable`', 'bundle file', 'a yes to its plan']) assert.ok(script.includes(word), word)
    assert.match(script, /does not create the account/)
    assert.match(script, /does not ask for the token/)
    assert.match(script, /runs nothing that costs/)
    for (const name of ['What the setup did', 'For you to do', 'Left for the run']) {
      assert.ok(script.includes(`*${name}*`), name)
      assert.ok(read('bin', 'setup.mjs').includes(`'${name}:'`), `bin/setup.mjs prints no "${name}" list`)
    }
  })

  test('The README no longer denies an installer: it names setup.sh, links to the subsection and runs it in no block', () => {
    const readme = read('README.md')
    assert.ok(readme.includes('`setup.sh`'))
    assert.ok(readme.includes('(docs/operator-guide.md#run-the-setup-script)'))
    for (const block of fencedBlocks(readme.split('\n'))) assert.ok(!runsSetup(block.text), `README.md line ${block.line} runs the script`)
    assert.doesNotMatch(readme, /ships no [^.]*installer/)
    assert.match(readme, /^\| `node bin\/setup\.mjs /m)
  })

  // operator-guide: The guide states what the script cannot do
  test('The limits are in the subsection', () => {
    assert.ok(script.includes('--source <target>=<path>'))
    assert.match(script, /a bundle file or a folder that holds a clone/)
    assert.match(script, /does not clone from a URL\. A clone by URL stays the by-hand step of section 1/)
    assert.match(script, /no source for a target, the script ends with that target listed as yours to provide/)
    assert.match(script, /takes effect in a new login window: open one before the next command/)
  })

  test('sections 1 and 3 and the opening say the same', () => {
    assert.match(sectionOf(GUIDE_LINES, HEADINGS[0]), /clones a target, such as kettle or griddle, from a bundle file or from a folder/)
    assert.match(sectionOf(GUIDE_LINES, HEADINGS[2]), /The setup script ends with the doctor's rows/)
    assert.ok(!GUIDE.includes('Nothing in it asks you to choose'))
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
    const pins = { claude: cli[0], openspec: readJson('arms', 'interlock', 'arm.json').pins.openspec, ...STATIC_TOOLS }
    const want = Object.fromEntries(Object.entries(NPM_PACKAGES).map(([tool, name]) => [name, pins[tool]]))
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

  // The by-hand route keeps both blocks beside the setup script (operator-guide: The setup script is presented
  // in the installing section).
  test('finds the profile blocks of both shapes', () => {
    const byHand = fencedBlocks(subsectionOf('### Install Node, the tools and the profile').split('\n')).filter(isProfileBlock)
    assert.equal(byHand.length, profileBlocks.length, 'a profile block sits outside the by-hand steps')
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

  test('A runner that is kept: what the setup script wrote is named, the profile block and the newer Node included', () => {
    const at = section.indexOf('**A runner you keep.**')
    assert.notEqual(at, -1, 'section 6 has no "A runner you keep"')
    const kept = section.slice(at)
    for (const marker of [BLOCK_OPEN, BLOCK_CLOSE]) assert.ok(kept.includes(`\`${marker}\``), marker)
    const disposable = profileBlock().split('\n').map(line => line.replace(/^export /, '')).find(line => /DISPOSABLE/.test(line))
    assert.ok(kept.includes(`\`${disposable}\``), disposable)
    assert.match(kept, /rm -rf [^\n]*~\/opt\/node [^\n]*~\/opt\/node26 /)
    for (const file of ['.zprofile', '.profile', '.bash_profile', '.bash_login']) assert.ok(kept.includes(`~/${file}`), file)
    const left = section.slice(section.indexOf('**What a phase leaves on the machine:**'), section.indexOf('**The commands.**'))
    assert.ok(left.includes(BLOCK_OPEN) && left.includes('~/opt/node<major>'), left)
  })
})


// --- the three-way comparison section (change three-way-comparison; spec: operator-guide) --------

describe('docs/operator-guide.md: griddle as a bundle, and its Node pin', () => {
  const section = sectionOf(GUIDE_LINES, HEADINGS[0])
  const griddleDir = join(REPO, 'targets', 'griddle')

  test('a bundle is made with --all on the owner machine and cloned from the file into the GRIDDLE_REPO default', () => {
    const blocks = fencedBlocks(section.split('\n'))
    const text = blocks.map(block => block.text).join('\n')
    assert.match(text, /owner\$ .*git .*bundle create \S+ --all/)
    const target = readJson('targets', 'griddle', 'target.json')
    const defaultPath = target.repo.default
    assert.match(text, new RegExp(`runner\\$ git -c credential\\.helper= clone \\S+\\.bundle ${defaultPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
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
    assert.match(sectionOf(GUIDE_LINES, HEADINGS[1]), /Node\.js for griddle \| 26\.0\.0 \(Node 26\)/)
  })
})

describe('docs/operator-guide.md: The three-way comparison', () => {
  const HEADING = '## The three-way comparison'
  const section = sectionOf(GUIDE_LINES, HEADING)
  const blocks = fencedBlocks(section.split('\n'))
  const commands = blocks.flatMap(block => block.text.split('\n')).map(line => line.replace(/^runner\$ |^operator\$ /, '').trim())
  const at = (pattern, from = 0) => {
    const index = commands.findIndex((line, position) => position >= from && pattern.test(line))
    assert.notEqual(index, -1, `no command matches ${pattern} after position ${from}`)
    return index
  }

  test('is followed only by the open tasks and the packs comparison, so the old closing section is gone', () => {
    // operator-guide: Packs comparison from an existing runner. `The packs comparison` is the last section, after
    // `The open tasks`, which follows this one.
    const all = headingsOf(GUIDE_LINES).map(entry => entry.text)
    assert.equal(all.at(-1), '## The packs comparison')
    assert.equal(all.at(-2), '## The open tasks')
    assert.equal(all.at(-3), HEADING)
    assert.ok(!GUIDE.includes('## Other target repositories'))
  })

  test('the command blocks run from the archive to the report, in order', () => {
    const order = [
      /^tar .*\bruns\b.*\bresults\b.*\bprobes\b/,
      /^git fetch\b/,
      /^git reset --hard\b/,
      /^node bin\/targets\.mjs install griddle --online$/,
      /^node bin\/targets\.mjs install griddle --task griddle-5 --online$/,
      /^node bin\/targets\.mjs selftest griddle$/,
      /^node bin\/tasks\.mjs oracle all$/,
      /^node bin\/grade\.mjs oracle all$/,
      /^node bin\/probe\.mjs builtin-skills\b/,
      /^node bin\/doctor\.mjs three-way-smoke$/,
      /^node bin\/probe\.mjs project-skill --phase three-way-smoke$/,
      /^node bin\/probe\.mjs openspec-chain --phase three-way-smoke$/,
      /^node bin\/probe\.mjs plugin-slash --phase three-way-smoke$/,
      /^node bin\/probe\.mjs interlock-chain --phase three-way-smoke$/,
      /node bin\/run\.mjs three-way-smoke$/,
      /node bin\/run\.mjs three-way$/,
      /node bin\/judge\.mjs three-way$/,
      /^node bin\/report\.mjs three-way$/,
    ]
    let from = 0
    for (const pattern of order) from = at(pattern, from) + 1
  })

  test('the first step archives runs, results and probes, and says clean --state deletes them and is not to be run first', () => {
    assert.ok(at(/^tar /) < at(/^git fetch/))
    const text = section.slice(0, section.indexOf('**2.'))
    assert.ok(text.includes('node bin/clean.mjs --state'))
    assert.match(text, /deletes `runs\/`, `results\/` and `probes\/`/)
    assert.match(text, /not to be run first/)
  })

  test('the checkout is updated by fetch and hard reset after the backup, not pull, and the reset drops local commits', () => {
    const text = section.slice(section.indexOf('**2.'), section.indexOf('**3.'))
    assert.match(text, /Do not pull/)
    assert.match(text, /rewritten history/)
    assert.match(text, /drops local commits, such as caps/)
    assert.ok(section.indexOf('**1.') < section.indexOf('**2.'))
    assert.ok(!commands.some(line => /^git pull\b/.test(line)))
  })

  test('the tasks are proved on the new Node, and a cached oracle check is said not to record it', () => {
    assert.match(section, /v26\.0\.0/)
    assert.ok(at(/^node bin\/grade\.mjs oracle all$/) > at(/^node bin\/targets\.mjs install griddle --online$/))
    assert.match(section, /cached oracle check does not record the Node it passed on/)
  })

  test('both installs pass --online, and griddle-5 and griddle-6 share the second entry', () => {
    const installs = commands.filter(line => /^node bin\/targets\.mjs install\b/.test(line))
    assert.equal(installs.length, 2)
    for (const line of installs) assert.ok(line.endsWith('--online'), line)
    assert.match(section, /`griddle-5` and `griddle-6`, which share it/)
  })

  test('the self-test is to be run in a plain terminal, outside a sandboxed session, and says why', () => {
    assert.match(section, /plain terminal, not inside a sandboxed session/)
    assert.match(section, /vitest writes temporary files/)
  })

  test('the caps step sits between the two phases: read the per-stage rows, set the four caps, commit, and the driver refuses until then', () => {
    const smoke = at(/node bin\/run\.mjs three-way-smoke$/)
    const full = at(/node bin\/run\.mjs three-way$/)
    assert.ok(smoke < full)
    const between = section.slice(section.indexOf('**10.'), section.indexOf('**12.'))
    assert.match(between, /per-stage rows of the report/)
    for (const cap of ['ceilingUsd', 'stepBudgetUsd', 'stepMaxTurns', 'stepWallClockMinutes']) assert.ok(between.includes(cap), cap)
    assert.match(between, /commit the file/)
    assert.match(between, /driver refuses it, naming each/)
  })

  test('lower caps need new verdicts: the four probes are rerun with --phase three-way', () => {
    const text = section.slice(section.indexOf('**11.'), section.indexOf('**12.'))
    for (const probe of ['project-skill', 'openspec-chain', 'plugin-slash', 'interlock-chain']) assert.ok(text.includes(probe), probe)
    assert.match(text, /--phase three-way`/)
    assert.match(text, /recorded under higher limits is refused/)
  })

  test('a smoke cap that stops a chain probe is raised in three-way-smoke and committed, before the phase has a row', () => {
    assert.match(section, /`interlock-chain` or `openspec-chain` stops at a cap of `three-way-smoke`/)
    assert.match(section, /raise that cap in `phases\/three-way-smoke\.json`, commit the file and rerun the probe, before the phase has a row/)
  })

  test('the vibe and plan-mode runs of griddle-1 are checked before three-way starts', () => {
    const text = section.slice(section.indexOf('**10.'), section.indexOf('**11.'))
    assert.match(text, /`vibe` and `plan-mode` runs of `griddle-1`/)
    assert.match(text, /changed source files and made no spec edits/)
    assert.match(text, /do not start `three-way`/)
  })

  test('a limit does not end the phase: the 75 loop, the ceiling and the capped rows', () => {
    const text = section.slice(section.indexOf('**When the phase stops at a limit.**'))
    assert.ok(text.includes(String(USAGE_LIMIT_EXIT)))
    assert.match(text, /while true; do .*node bin\/run\.mjs three-way; code=\$\?; \[ "\$code" -eq 75 \] \|\| break/)
    assert.match(text, /Raise `ceilingUsd`.*run the same command/)
    assert.match(text, /recorded as `capped` and is never retried/)
    assert.match(text, /per-step caps, the tasks and the targets stay as they are/)
  })

  test('T5 and T8 against the pilot: hidden results and cost compare with two caveats; scope, integrity and arm committed do not', () => {
    assert.match(section, /Hidden results and cost are comparable with the finished plan-mode pilot, with two caveats: the pilot ran on an older Node, and at Claude Code's default effort/)
    assert.match(section, /pin `"effort": "high"`/)
    assert.match(section, /`scope`, `integrity` and `arm committed` are not comparable, because their rules changed/)
  })

  test('the judge cost is not measured, the dry run counts the group calls, and a rerun asks only for what is missing', () => {
    assert.match(section, /The judge's cost is not measured/)
    assert.match(section, /latest scored run of each task/)
    assert.match(section, /two group calls per task/)
    assert.match(section, /`--dry-run` prints the count/)
    assert.match(section, /asks only for what is missing/)
  })

  test('the reading section explains the table of pairs and the per-stage table', () => {
    const reading = sectionOf(GUIDE_LINES, HEADINGS[4])
    assert.match(reading, /#### The table of pairs/)
    assert.match(reading, /#### The per-stage table/)
    assert.match(reading, /\*Mean diff\* is \*Arm\* minus \*Against\*/)
    assert.match(reading, /median \/ maximum/)
  })

  test('the guide no longer says that griddle is unused, not ready, or judged not at all', () => {
    assert.ok(!/no task or (?:shipped )?phase uses griddle/i.test(GUIDE.replace(/\n/g, ' ')))
    assert.ok(!/scores kettle runs only/.test(GUIDE))
    assert.ok(!/not ready for a phase/.test(GUIDE))
  })

  test('README.md points to the section', () => {
    assert.ok(read('README.md').includes('docs/operator-guide.md#the-three-way-comparison'))
  })
})

describe('docs/operator-guide.md: The open tasks', () => {
  const HEADING = '## The open tasks'
  const section = sectionOf(GUIDE_LINES, HEADING)
  const blocks = fencedBlocks(section.split('\n'))
  const commands = blocks.flatMap(block => block.text.split('\n')).map(line => line.trim().replace(/^runner\$ |^operator\$ /, '')).filter(Boolean)
  const OPEN = ['T11', 'T12', 'T13', 'griddle-7']
  const at = (pattern, from = 0) => {
    const index = commands.findIndex((line, position) => position >= from && pattern.test(line))
    assert.notEqual(index, -1, `no command matches ${pattern} after position ${from}`)
    return index
  }

  // operator-guide: The open tasks from an existing runner; The steps are in order
  test('the command blocks run from the update to the report, in the order of the requirement', () => {
    const order = [
      /^git merge --ff-only origin\/main$/,
      /^git -C \S*kettle fetch --tags origin$/,
      /^git -C \S*griddle fetch \S+\.bundle 'refs\/tags\/\*:refs\/tags\/\*'$/,
      ...OPEN.flatMap(id => [new RegExp(`^node bin/tasks\\.mjs precheck ${id}$`), new RegExp(`^node bin/tasks\\.mjs oracle ${id}$`), new RegExp(`^node bin/grade\\.mjs oracle ${id}$`)]),
      /^node bin\/doctor\.mjs open-tasks-pilot$/,
      /node bin\/run\.mjs open-tasks-pilot$/,
      /^node bin\/report\.mjs open-tasks-pilot$/,
      /^node bin\/doctor\.mjs open-tasks$/,
      /node bin\/run\.mjs open-tasks$/,
      /node bin\/judge\.mjs open-tasks$/,
      /^node bin\/report\.mjs open-tasks$/
    ]
    let from = 0
    for (const pattern of order) from = at(pattern, from) + 1
  })

  test('the first update is a fast-forward that refuses a diverged history', () => {
    assert.ok(!commands.some(line => /^git (pull|reset)\b/.test(line)), 'the update is a fast-forward only')
    const text = section.slice(section.indexOf('**1.'), section.indexOf('**2.'))
    assert.match(text, /fast-forward only/)
    assert.match(text, /A history that has diverged is refused/)
  })

  // operator-guide: Griddle's new tag arrives as a bundle
  test('griddle\'s tag comes with a new bundle, fetched into the existing checkout and never cloned, with no URL', () => {
    const text = section.slice(section.indexOf('**3.'), section.indexOf('**4.'))
    assert.match(text, /comes with a new bundle, made on the owner's machine as in section 1/)
    assert.match(text, /Do not clone it/)
    assert.ok(!commands.some(line => /\bclone\b/.test(line)))
    for (const line of commands.filter(text => /griddle/i.test(text))) assert.ok(!/(https?:\/\/|git@|ssh:\/\/)/.test(line), line)
  })

  test('kettle\'s tags are fetched before the tasks are proved', () => {
    assert.ok(at(/fetch --tags origin$/) < at(/^node bin\/tasks\.mjs precheck T11$/))
    assert.match(section, /tags named `eval\/<id>`/)
  })

  // operator-guide: The costs are marked as estimates
  test('the costs are about 11 USD and about 120 USD, scaled from three-way and not measured', () => {
    assert.match(section, /about 11 USD/)
    assert.match(section, /about 120 USD/)
    assert.match(section, /scaled from the three-way runs/)
    assert.match(section, /They are estimates, not measurements/)
    assert.match(GUIDE, /\| `open-tasks-pilot` \| 4 runs.*about \$11, scaled from the three-way runs, not measured/)
    assert.match(GUIDE, /\| `open-tasks` \| 20 runs.*about \$120, scaled from the three-way runs, not measured/)
  })

  // operator-guide: The pilot is read before the comparison
  test('every unmet behaviour of the pilot is read in the run\'s own code before open-tasks starts', () => {
    const text = section.slice(section.indexOf('**6.'), section.indexOf('**7.'))
    assert.match(text, /every behaviour that the pilot left unmet has been read in the run's own code/)
    assert.match(text, /whether the run or the test is wrong/)
    assert.ok(at(/^node bin\/report\.mjs open-tasks-pilot$/) < at(/^node bin\/doctor\.mjs open-tasks$/))
  })

  test('a wrong test is widened and re-pinned with adopt.mjs --again, regraded for free, and the report keeps the old row', () => {
    const text = section.slice(section.indexOf('**6.'), section.indexOf('**7.'))
    assert.match(text, /adopt\.mjs --again <id>/)
    assert.match(text, /new commit in the target and new pins/)
    assert.match(text, /reruns the precheck, the oracle check and the oracle grade/)
    assert.match(text, /commit the new pins, push a new kettle tag or carry a new griddle bundle, fetch it on the runner/)
    assert.match(text, /grade the pilot run again without paying for a new one/)
    assert.ok(commands.includes('node bin/grade.mjs run <run-dir>'))
    assert.match(text, /in that run's `grades\.json` and in what `bin\/grade\.mjs` prints/)
    assert.match(text, /The pilot's report keeps the old row/)
  })

  test('a task that vibe meets in full cannot show a better arm, and is left out or kept for cost and quality', () => {
    const text = section.slice(section.indexOf('**6.'), section.indexOf('**7.'))
    assert.match(text, /meets every behaviour of a task, the task cannot show a better arm on correctness/)
    assert.match(text, /leave it out of `phases\/open-tasks\.json` before that phase has a row, or keep it for cost and for code quality/)
  })

  test('no test is changed after open-tasks has rows', () => {
    const text = section.slice(section.indexOf('**6.'), section.indexOf('**7.'))
    assert.match(text, /Do not change a test after `open-tasks` has rows/)
    assert.match(text, /graded by a test that was fitted to their answers/)
  })

  test('the preamble and the cost table name the open tasks, and README.md lists them', () => {
    assert.match(GUIDE, /see "The open tasks" at the end/)
    const readme = read('README.md')
    for (const id of OPEN) assert.ok(readme.includes(`| ${id} |`), `README.md lists no ${id} row`)
    assert.match(readme, /open task/i)
    assert.match(readme, /The open tasks/)
  })

  test('the changelog holds one entry for the open tasks', () => {
    const entries = read('CHANGELOG.md').split('\n').filter(line => /^- /.test(line) && /open tasks/i.test(line) && /T11/.test(line))
    assert.equal(entries.length, 1)
  })
})

// --- the packs comparison and the readiness probes ---------------------------------------------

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
    const guideLine = sectionOf(GUIDE_LINES, HEADINGS[3]).split('\n').find(line => line.includes('`phase-0` lists the three packs'))
    assert.ok(guideLine, 'section 4 has no sentence on what phase-0 needs')
    const readmeLine = read('README.md').split('\n').find(line => line.startsWith('3. `node bin/probe.mjs all`'))
    assert.ok(readmeLine, 'README.md run order has no step 3')
    const planLine = read('docs', 'workflow-test-plan.md').split('\n').find(line => line.startsWith('`node bin/probe.mjs all` runs four probes'))
    assert.ok(planLine, 'the test plan has no §3 opening paragraph')
    for (const [name, line] of [['the guide section 4', guideLine], ['README.md step 3', readmeLine], ['the test plan §3', planLine]]) {
      assert.deepEqual(unnamedProbes(line, wanted), [], `${name} leaves out a probe that phase-0 needs`)
    }
  })

  test('the coverage check fails a sentence that leaves a probe out', () => {
    const wanted = declaredProbes('phase-0')
    assert.deepEqual(unnamedProbes('`phase-0` needs `plugin-slash` and `interlock-chain`', wanted).includes('mattpocock-chain'), true)
    assert.deepEqual(unnamedProbes(wanted.map(id => `\`${id}\``).join(' '), wanted), [])
  })

  test('the guide section 4 says the chains take the flags of the packs comparison', () => {
    const line = sectionOf(GUIDE_LINES, HEADINGS[3]).split('\n').find(text => text.includes('`phase-0` lists the three packs'))
    assert.match(line, /Run each by name with `--phase phase-0`, the chains with the cap flags of "The packs comparison"/)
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

describe('docs/operator-guide.md: The packs comparison', () => {
  const HEADING = '## The packs comparison'
  const section = sectionOf(GUIDE_LINES, HEADING)
  const blocks = fencedBlocks(section.split('\n'))
  const commands = blocks.flatMap(block => block.text.split('\n')).map(line => line.trim().replace(/^runner\$ |^operator\$ /, '')).filter(Boolean)
  const FLAGS = '--max-budget-usd 10 --max-turns 200 --timeout-minutes 45'
  const at = (pattern, from = 0) => {
    const index = commands.findIndex((line, position) => position >= from && pattern.test(line))
    assert.notEqual(index, -1, `no command matches ${pattern} after position ${from}`)
    return index
  }
  // The text of a step: from its bold lead to the next bold lead.
  const stepText = lead => {
    const start = section.indexOf(lead)
    assert.notEqual(start, -1, `the section has no "${lead}"`)
    const next = section.indexOf('\n**', start + lead.length)
    return section.slice(start, next === -1 ? undefined : next)
  }

  // operator-guide: Packs comparison from an existing runner; The steps are in order
  test('the command blocks run from the doctor to the report, the chains with the cap flags', () => {
    const order = [
      /^node bin\/doctor\.mjs packs-smoke$/,
      /^node bin\/probe\.mjs project-skill --phase packs-smoke$/,
      /^node bin\/probe\.mjs plugin-slash --phase packs-smoke$/,
      /^node bin\/probe\.mjs plugin-slash-user-only --phase packs-smoke$/,
      new RegExp(`^node bin/probe\\.mjs spec-kit-chain --phase packs-smoke ${FLAGS}$`),
      new RegExp(`^node bin/probe\\.mjs superpowers-chain --phase packs-smoke ${FLAGS}$`),
      new RegExp(`^node bin/probe\\.mjs mattpocock-chain --phase packs-smoke ${FLAGS}$`),
      /node bin\/run\.mjs packs-smoke$/,
      /^node bin\/doctor\.mjs packs$/,
      /node bin\/run\.mjs packs$/,
      /node bin\/judge\.mjs packs$/,
      /^node bin\/report\.mjs packs$/
    ]
    let from = 0
    for (const pattern of order) from = at(pattern, from) + 1
    // The three single-call probes take no cap flag.
    for (const line of commands.filter(text => /probe\.mjs (project-skill|plugin-slash)/.test(text))) assert.ok(!line.includes('--max-'), line)
  })

  test('is the last section of the guide, after the open tasks', () => {
    assert.equal(headingsOf(GUIDE_LINES).at(-1).text, HEADING)
  })

  // operator-guide: The section says what it builds on
  test('names the three-way steps that come first, the backup among them, and uv at its pin', () => {
    const intro = section.slice(0, section.indexOf('**1.'))
    assert.match(intro, /preparation steps of "The three-way comparison": steps 1 to 7/)
    assert.match(intro, /backup of `runs\/`, `results\/` and `probes\/` \(step 1, before anything else\)/)
    assert.match(intro, /spec-kit also needs `uv` at its pin, 0\.12\.24/)
    assert.ok(collectPins().some(pin => pin.value === '0.12.24' && pin.near === 'uv'), 'uv is no longer pinned at 0.12.24')
  })

  test('the two phases are named with their runs and caps, and the caps are called a choice', () => {
    const intro = section.slice(0, section.indexOf('**1.'))
    assert.match(intro, /`packs-smoke` is the three packs on T1 and `griddle-1`, 6 runs/)
    assert.match(intro, /30 USD, 400 turns and 90 minutes, a gate limit of 3 and a ceiling of 240 USD/)
    assert.match(intro, /`packs` is `vibe` and the three packs on T5, T8, `griddle-5` and `griddle-6`, 16 runs/)
    assert.match(intro, /100 USD, 2000 turns and 120 minutes/)
    assert.match(intro, /The caps are a choice, not a measurement/)
  })

  // operator-guide: The probe step states what the chains may cost
  test('each chain has a worst case at the flags, no ceiling bounds a probe, and the expected cost is one T1 run, unmeasured', () => {
    const text = stepText('**What the chains may cost.**')
    assert.match(text, /no phase ceiling bounds a probe/)
    assert.match(text, /`spec-kit-chain` 200 USD/)
    assert.match(text, /`superpowers-chain` 110 USD/)
    assert.match(text, /`mattpocock-chain` 160 USD/)
    assert.match(text, /number of calls times 10 USD/)
    assert.match(text, /about one T1 run, and it is unmeasured/)
  })

  test('the doctor\'s and the driver\'s printed chain command is not to be run, because it carries no cap flag', () => {
    const text = stepText('**Run the three chains with the commands above')
    assert.match(text, /not with the one that the doctor or the driver prints/)
    assert.match(text, /carries no cap flag/)
    assert.match(text, /smoke phase's caps/)
    assert.match(text, /600, 330 and 480 USD/)
  })

  // operator-guide: An arm that cannot finish is taken out
  test('a no from a chain takes the arm out of both packs phase files, commits, and notes it in NOTES.md', () => {
    const text = stepText('**2. Read each answer.**')
    assert.match(text, /`no` from a chain,\*\* at a stage that is neither `not fired` nor `capped`: take the arm out of `phases\/packs-smoke\.json` and `phases\/packs\.json`, commit, and note the answer in the arm's `NOTES\.md`/)
    assert.match(text, /For `superpowers-chain`, that means taking `superpowers` out of both/)
    assert.match(text, /before either phase has a row/)
  })

  test('a no from a single-call probe takes the arm out, and rewriting the prompts is a recipe change that reruns every probe', () => {
    const text = stepText('**2. Read each answer.**')
    assert.match(text, /`plugin-slash-user-only` answering `no` on its resumed form says that `mattpocock`'s commands would not run in that form: take `mattpocock` out of both phase files, commit, and note the answer in its `NOTES\.md`/)
    assert.match(text, /Rewriting the arm's prompts instead is a recipe change of its own, after which every probe of the arm is run again/)
  })

  test('unobserved is rerun, and the arm is not judged by it', () => {
    const text = stepText('**2. Read each answer.**')
    assert.match(text, /\*\*`unobserved`:\*\*[^\n]*Rerun the probe\. The arm is not judged by it/)
  })

  test('a cap is raised by flag up to the smoke cap, then in the phase file up to the cap of packs, with the worst case worked out first', () => {
    const text = stepText('**2. Read each answer.**')
    const cap = text.split('\n').find(line => line.startsWith('- **A cap:**'))
    assert.ok(cap, 'no line on a cap')
    assert.match(cap, /Raise that cap's flag, to no more than the same cap of `packs-smoke` \(30 USD, 400 turns, 90 minutes\), and rerun the probe/)
    assert.match(cap, /Work out the chain's worst case at the raised cap before each rerun, because the cost grows with it/)
    assert.match(cap, /raise the cap in `phases\/packs-smoke\.json`, to no more than the same cap of `packs`, before that phase has a row, and commit the file first/)
    assert.match(cap, /At the cap of `packs` the worst case of `spec-kit-chain` is 2000 USD/)
    assert.match(cap, /A chain still capped at the cap of `packs` takes the arm out, as a `no` does/)
  })

  // operator-guide: The arm did not fire
  test('not fired is no verdict on the workflow: a missing plugin points at the clone and the setup, extra skills at the runner or expectedSkills', () => {
    const text = stepText('**2. Read each answer.**')
    const fired = text.split('\n').find(line => line.startsWith('- **`not fired`:**'))
    assert.ok(fired, 'no line on not fired')
    assert.match(fired, /no verdict on the arm's workflow, so the arm is not taken out on it/)
    assert.match(fired, /For a missing plugin, check the arm's clone and the setup's output/)
    assert.match(fired, /For extra skills, find where they came from: the runner's own skills, or a pattern missing from the arm's `expectedSkills`, which is a recipe fix of its own/)
    assert.match(fired, /Then rerun the probe/)
  })

  // operator-guide: A pack fails in the smoke phase
  test('a smoke run that did not end ok is read before packs, and the arm is taken out of packs alone or fixed and smoked again in a new phase file', () => {
    const text = stepText('**3. Run the smoke phase and read it.**')
    assert.match(text, /`audit\.json` `autonomy`/)
    assert.match(text, /repeat counts in `steps\/<n>\/turns\.json`/)
    assert.match(text, /`setup\.log`/)
    assert.match(text, /did not end `ok`, read that run before `packs`/)
    assert.match(text, /take the arm out of `phases\/packs\.json` alone, which has no row yet, and note why in its `NOTES\.md`/)
    assert.match(text, /fix its recipe or cap, rerun its probes when the recipe changed, and smoke it again in a new phase file of its own, because `packs-smoke` already has rows/)
  })

  // operator-guide: The packs results are read through vibe
  test('a pack is set beside an arm of three-way by each one\'s difference from vibe, and no p-value covers the pair', () => {
    const text = stepText('**Reading the packs beside the three-way arms.**')
    assert.match(text, /compares arms within one phase only, and each phase has its own `vibe` runs/)
    assert.match(text, /by each one's difference from `vibe` in its own phase/)
    assert.match(text, /Check first that the two sets of `vibe` runs agree/)
    assert.match(text, /No p-value covers such a pair/)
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
