// The pure part of the guided setup: what to do, in what order, and the small text functions the
// steps use. No file is read, no process started, and nothing this change creates is imported.
// Spec: guided-setup (every requirement that names a plan, a class, the block, a source or a checksum).
// Design: D7 (classes), D8 (versions), D13 (`needs`), D23 (task steps), D25, D26, section 3 step 7.
//
//   CLASSES, classOf(id), unclassified(ids)       the class table of design D7
//   planSetup({ rows, needs, taskStates, sources, startingEnv, bootstrapNode, packages, profileText })
//   profileBlock({ nodeMajors }), applyBlock(text, block), blockNeeded({ rows, profileText, block }),
//   sourcesProfile(text), withSourceLine(text)    the profile block and its transform
//   checksumFor(listText, file)                   the line matcher for SHASUMS256.txt and <archive>.sha256
//   platformOf({ system, machine }), nodeArchive, uvArchive
//   parseSource(value, { home, cwd, exists }), parseSourceArg(text)
//
// Inputs, as `bin/setup.mjs` builds them:
//   rows          the doctor's rows: { id, status, detail, fix }
//   needs         `collect(...).needs`, the shape design D13 fixes
//   taskStates    [{ task, target, findings, materialized, oracleCached }] in plan order: `findings` are the
//                 readiness run findings for that task (kind, argv, message); the two booleans are the
//                 read-only answers of `loadTask` and `oracleCached` (design D23)
//   sources       { <target>: <path> } already parsed and checked by parseSource
//   startingEnv   the environment the setup was started in: a target whose entry does not say `fromVariable`
//                 counts as set by the person when its checkout variable is non-empty here
//   bootstrapNode { version, installed, newer: [{ major, version }] }: the bootstrap's Node version,
//                 whether ~/opt/node holds it, and the ~/opt/node<major> folders that exist
//   packages      the npm package of each tool (`NPM_PACKAGES`)
//   profileText   the login profile's current text, or null; used for the rule "written only when needed"

import { isAbsolute, join, resolve } from 'node:path'

// --- the class table (design D7) ----------------------------------------------------------------

/** Who fixes a row: `setup` does, `person` must, `run` is left for the run. */
export const CLASSES = Object.freeze({
  'account.not-root': 'person',
  'account.other-homes': 'person',
  'account.forge-credentials': 'person',
  'env.disposable-marker': 'setup',
  'env.auth': 'run',
  'env.updates-off': 'setup',
  'env.login-clean': 'person',
  'tool.node': 'setup',
  'tool.git': 'person',
  'tool.claude': 'setup',
  'tool.uv': 'setup',
  'tool.openspec': 'setup',
  'tool.jscpd': 'setup',
  'tool.knip': 'setup',
  'tool.eslint': 'setup',
  'tool.eslint-packages': 'setup',
  'work-root': 'person',
  'phase.config': 'person',
  'phase.probes': 'run',
  'phase.builtin-skills': 'run',
  'net.api': 'person',
  'net.github': 'person',
  'net.pypi': 'person'
})

/** The two failing rows that stop the setup before any change (design D17). */
export const STOPPING_ROWS = Object.freeze(['account.not-root', 'account.forge-credentials'])

/** The rows whose failure the profile block fixes (spec: "The block is written only when it is needed"). */
export const BLOCK_ROWS = Object.freeze([
  'env.disposable-marker',
  'env.updates-off',
  'tool.node',
  'tool.claude',
  'tool.openspec',
  'tool.jscpd',
  'tool.knip',
  'tool.eslint',
  'tool.uv'
])

/** The npm tools, in the order their packages are named. */
const NPM_TOOLS = ['claude', 'openspec', 'jscpd', 'knip', 'eslint']

/**
 * The lint packages the eslint config loads, as keys of `packages` and of the pin file. The npm step
 * names them when `tool.eslint-packages` fails and whenever it installs `eslint`; the row is fixed by
 * that step (design 4 of measure-code-quality). Their pins arrive in `needs.tools['eslint-packages'].pins`,
 * read by the doctor from `graders/static-tools.json`, so this module holds no version.
 */
const LINT_ROW = 'tool.eslint-packages'
const LINT_PACKAGES = ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']

/** The class of a row id, or null when it has none. `target.<name>` and `deps.<name>` are `setup` for any name. */
export function classOf(id) {
  if (typeof id !== 'string') return null
  if (Object.hasOwn(CLASSES, id)) return CLASSES[id]
  if (/^(target|deps)\..+/.test(id)) return 'setup'
  return null
}

/** The ids with no class, in the order given. */
export const unclassified = ids => [...ids].filter(id => classOf(id) === null)

// --- versions and platform ----------------------------------------------------------------------

const numbers = text => {
  const found = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(text ?? '').trim())
  return found ? [Number(found[1]), Number(found[2] ?? 0), Number(found[3] ?? 0)] : null
}

/** True when `version` is at least `floor` (both dotted numbers; missing parts are zero). */
export function atLeast(version, floor) {
  const have = numbers(version)
  const want = numbers(floor)
  if (!have || !want) return false
  for (let i = 0; i < 3; i += 1) if (have[i] !== want[i]) return have[i] > want[i]
  return true
}

/**
 * The platform names of `uname -s` and `uname -m`, as the guide's Node block maps them. Null for any
 * other system or machine type.
 * @returns {{ os: string, cpu: string, uvOs: string, uvCpu: string } | null}
 */
export function platformOf({ system, machine }) {
  const os = { Darwin: ['darwin', 'apple-darwin'], Linux: ['linux', 'unknown-linux-gnu'] }[system]
  const cpu = { x86_64: ['x64', 'x86_64'], arm64: ['arm64', 'aarch64'], aarch64: ['arm64', 'aarch64'] }[machine]
  if (!os || !cpu) return null
  return { os: os[0], uvOs: os[1], cpu: cpu[0], uvCpu: cpu[1] }
}

/** Node's archive for a version and platform, and the two files fetched for it. */
export function nodeArchive(version, platform) {
  const file = `node-v${version}-${platform.os}-${platform.cpu}.tar.gz`
  const base = `https://nodejs.org/dist/v${version}`
  return { file, url: `${base}/${file}`, listUrl: `${base}/SHASUMS256.txt`, listFormat: 'shasums' }
}

/** uv's archive for a version and platform: the checksum sits beside it as `<archive>.sha256`. */
export function uvArchive(version, platform) {
  const file = `uv-${platform.uvCpu}-${platform.uvOs}.tar.gz`
  const base = `https://github.com/astral-sh/uv/releases/download/${version}`
  return { file, url: `${base}/${file}`, listUrl: `${base}/${file}.sha256`, listFormat: 'sha256' }
}

// --- the checksum line matcher ------------------------------------------------------------------

/**
 * The SHA-256 a publisher's list gives for `file`. Both formats are `<hash><white space>[*]<name>`:
 * Node's `SHASUMS256.txt` has two spaces, uv's `<archive>.sha256` may mark the name with `*`.
 * @returns {{ status: 'found', hash: string } | { status: 'missing' } | { status: 'conflict', hashes: string[] }}
 */
export function checksumFor(listText, file) {
  const hashes = []
  for (const raw of String(listText ?? '').split(/\r?\n/)) {
    const found = /^([0-9a-fA-F]{64})[ \t]+\*?(?:\.\/)?(\S+)\s*$/.exec(raw.trim())
    if (found && found[2] === file) hashes.push(found[1].toLowerCase())
  }
  const distinct = [...new Set(hashes)]
  if (distinct.length === 0) return { status: 'missing' }
  if (distinct.length > 1) return { status: 'conflict', hashes: distinct }
  return { status: 'found', hash: distinct[0] }
}

// --- the profile block --------------------------------------------------------------------------

export const BLOCK_OPEN = '# >>> chronometer setup >>>'
export const BLOCK_CLOSE = '# <<< chronometer setup <<<'
export const SOURCE_LINE = '. ~/.profile'

/**
 * The block of design "The profile block": a PATH line, `DISABLE_UPDATES=1` and the disposable marker.
 * @param {{ nodeMajors?: Array<number|string> }} o the newer Node folders, `~/opt/node<major>`, highest first
 */
export function profileBlock({ nodeMajors = [] } = {}) {
  const majors = [...new Set(nodeMajors.map(Number).filter(Number.isInteger))].sort((a, b) => b - a)
  const folders = majors.map(major => `$HOME/opt/node${major}/bin:`).join('')
  return [
    BLOCK_OPEN,
    `export PATH="${folders}$HOME/.npm-global/bin:$HOME/opt/node/bin:$HOME/.local/bin:$PATH"`,
    'export DISABLE_UPDATES=1',
    'export CHRONOMETER_DISPOSABLE_RUNNER=1',
    BLOCK_CLOSE
  ].join('\n')
}

/**
 * Puts `block` into a profile's text: replaces the lines between the two marker lines, or appends it.
 * Every other line stays as it was. A profile with one marker line and not the other is refused.
 * @returns {{ ok: true, text: string, changed: boolean } | { ok: false, problem: string }}
 */
export function applyBlock(text, block) {
  const source = String(text ?? '')
  const lines = source.split('\n')
  const open = lines.findIndex(line => line.trim() === BLOCK_OPEN)
  const close = lines.findIndex((line, index) => index > open && line.trim() === BLOCK_CLOSE)
  const anyClose = lines.findIndex(line => line.trim() === BLOCK_CLOSE)
  if (open === -1 && anyClose !== -1) return { ok: false, problem: `has the closing marker line "${BLOCK_CLOSE}" and no opening one` }
  if (open !== -1 && close === -1) return { ok: false, problem: `has the opening marker line "${BLOCK_OPEN}" and no closing one` }
  let next
  if (open === -1) {
    const body = source === '' ? '' : source.endsWith('\n') ? source : `${source}\n`
    next = `${body}${body === '' ? '' : '\n'}${block}\n`
  } else {
    next = [...lines.slice(0, open), ...block.split('\n'), ...lines.slice(close + 1)].join('\n')
  }
  return { ok: true, text: next, changed: next !== source }
}

/** True when the profile already holds exactly `block` between its markers. */
export function holdsBlock(text, block) {
  const done = applyBlock(text, block)
  return done.ok && String(text ?? '').includes(BLOCK_OPEN) && !done.changed
}

/** Whether a profile's text sources `~/.profile`. */
export const sourcesProfile = text => /^\s*(?:\.|source)\s+(?:~|"?\$HOME"?|\$\{HOME\})\/\.profile\b/m.test(String(text ?? ''))

/** The text of a bash login file with the one sourcing line added, when it lacks it. */
export function withSourceLine(text) {
  const source = String(text ?? '')
  if (sourcesProfile(source)) return source
  return `${source === '' || source.endsWith('\n') ? source : `${source}\n`}${SOURCE_LINE}\n`
}

/**
 * The rule for when the block is written: a marker, updates or tool row fails, and the profile does
 * not already hold exactly the block that would be written.
 */
export function blockNeeded({ rows, profileText = null, block }) {
  const failing = rows.some(row => BLOCK_ROWS.includes(row.id) && row.status === 'fail')
  return failing && !(profileText !== null && holdsBlock(profileText, block))
}

// --- sources (design D26) -----------------------------------------------------------------------

/** `--source <target>=<path>` as one value: the target and the raw path, or null. */
export function parseSourceArg(text) {
  const at = String(text ?? '').indexOf('=')
  if (at <= 0) return null
  return { target: text.slice(0, at), value: text.slice(at + 1) }
}

/**
 * A target's source: a path that exists, a bundle file or a folder that holds a clone. A leading `~/`
 * is expanded and a relative path resolved against `cwd`. A URL, an `ext::` helper, an option and
 * any `host:path` form are refused, with the reason.
 * @returns {{ ok: true, path: string } | { ok: false, skip?: boolean, reason: string }}
 */
export function parseSource(value, { home, cwd, exists }) {
  const text = String(value ?? '').trim()
  if (text === '') return { ok: false, skip: true, reason: 'no source given' }
  const REFUSED = 'this setup takes a bundle file or a folder, never a URL or any other form'
  if (text.startsWith('-')) return { ok: false, reason: `${text} looks like an option; ${REFUSED}` }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(text) || text.includes('::') || /^[^/\s]+@[^/\s]*:/.test(text)) {
    return { ok: false, reason: `${text} is not a path on this machine; ${REFUSED}` }
  }
  const path = text === '~' ? home : text.startsWith('~/') ? join(home, text.slice(2)) : isAbsolute(text) ? text : resolve(cwd, text)
  if (!exists(path)) return { ok: false, reason: `${path} does not exist` }
  return { ok: true, path }
}

// --- the plan -----------------------------------------------------------------------------------

const harness = (argv, extra) => ({ program: 'node', argv, command: `node ${argv.join(' ')}`, ...extra })

/**
 * True when the checkout exists and what it lacks is only commits, which a fetch of refs can bring: a
 * ref or commit a task starts from, or a task source commit. A declared ref on another commit is not
 * fetched over.
 */
export function onlyCommitsMissing(entry) {
  const findings = entry.checkout ?? []
  if (!findings.every(finding => finding.kind === 'commit-unresolved') || entry.pinsMoved) return false
  return findings.length > 0 || (entry.commitsMissing ?? []).length > 0
}

/** The checkout variable of a target: its name upper-cased with `_REPO`, as the shipped declarations name them. */
const variableOf = entry => (typeof entry.variable === 'string' ? entry.variable : `${String(entry.target).toUpperCase().replace(/[^A-Z0-9]/g, '_')}_REPO`)

const firstFix = (row, extra) => [row?.fix, extra].filter(Boolean).join('; ')

/** The task steps of design D23, in order and only where needed. */
function taskSteps(state, { hasInstall, forceInstall }) {
  const steps = []
  const find = kind => state.findings?.find(finding => finding.kind === kind)
  const missing = find('snapshot-missing')
  const declared = Array.isArray(missing?.argv) && missing.argv[0]?.startsWith('targets/') ? missing.argv : null
  const tag = { task: state.task, target: state.target }
  if (declared) steps.push(harness(declared, { ...tag, kind: 'snapshot', label: `build the snapshot of ${state.task}` }))
  if (hasInstall && (find('deps-missing') || find('unobserved') || forceInstall)) {
    const base = find('deps-missing')?.argv ?? ['bin/targets.mjs', 'install', state.target, '--task', state.task]
    steps.push(harness([...base, '--online'], { ...tag, kind: 'install', label: `install the dependencies of ${state.task}` }))
  }
  if (state.oracleCached && !state.materialized) {
    steps.push(harness(['bin/tasks.mjs', 'materialize', state.task], { ...tag, kind: 'materialize', label: `materialize the files of ${state.task}` }))
  }
  if (!state.oracleCached) steps.push(harness(['bin/tasks.mjs', 'oracle', state.task], { ...tag, kind: 'oracle', label: `run the oracle check of ${state.task}` }))
  return steps
}

/**
 * The ordered steps of design section 3 step 7, with the profile block first, the steps that wait for
 * a clone or a Node listed under it, the rows for a person and the rows for the run.
 *
 * @returns {{
 *   phase: string|null,
 *   stop: object[], steps: object[], forPerson: object[], forRun: object[],
 *   unprepared: Array<{ task: string, target: string, reason: string }>,
 *   grades: string[], block: string|null, nodeMajors: number[]
 * }}
 * A step is `{ kind, label, command, row?, task?, target?, program, argv, children }`; `program` and
 * `argv` are set for a command (a harness command is `node` followed by `argv`), and the other fields
 * of a step (`file`, `block`, `version`, `folder`, `packages`, `source`) say what the step writes.
 *
 * `targetsRepo` is the step that brings the private targets repository (lib/targets-repo.mjs), or null;
 * it goes ahead of every target step, because the sources it names are in it. `sourceHint` is the fix
 * line for a target with no source, beside `--source`.
 */
export function planSetup({ rows, needs, taskStates = [], sources = {}, startingEnv = {}, bootstrapNode, packages, profileText = null, targetsRepo = null, sourceHint = null }) {
  const byId = Object.fromEntries(rows.map(row => [row.id, row]))
  const failing = id => byId[id]?.status === 'fail'
  const forPerson = []
  const forRun = []
  const person = (row, why, fix) => forPerson.push({ id: row.id, status: row.status, detail: row.detail ?? null, fix: fix ?? row.fix ?? null, why })

  // Classes first: a row id nobody classed is reported, never dropped.
  const stop = []
  const handled = new Set()
  for (const row of rows) {
    const kind = classOf(row.id)
    if (kind === null) {
      person(row, `no setup class for the row id ${row.id}`)
      handled.add(row.id)
    } else if (kind === 'run') {
      if (row.status !== 'pass' && row.status !== 'n/a') forRun.push({ id: row.id, status: row.status, detail: row.detail ?? null })
      handled.add(row.id)
    } else if (kind === 'person') {
      handled.add(row.id)
      if (row.status === 'fail' && STOPPING_ROWS.includes(row.id)) stop.push({ id: row.id, detail: row.detail ?? null, fix: row.fix ?? null })
      else if (row.status === 'fail' || (row.status === 'unobserved' && !row.id.startsWith('net.'))) person(row, row.status === 'fail' ? 'needs a person' : 'could not be checked')
    }
  }

  const steps = []
  const profile = needs.profile ?? { shell: null, file: null, sourceFrom: null }
  const newer = bootstrapNode?.newer ?? []
  const nodeMajors = new Set(newer.map(folder => Number(folder.major)))

  // Node: the floor, and what the bootstrap's Node and the existing folders already meet.
  let nodeStep = null
  const nodeRow = byId['tool.node']
  if (nodeRow?.status === 'fail') {
    const floor = needs.node?.floor ?? null
    if (floor === null) person(nodeRow, 'no Node floor is known')
    else if (atLeast(bootstrapNode?.version, floor)) {
      if (!bootstrapNode?.installed) person(nodeRow, 'the Node of ~/opt/node is not installed', 'start from `sh setup.sh`, which installs it')
    } else if (!/^\d+\.\d+\.\d+$/.test(floor)) person(nodeRow, `the floor ${floor} is not a full x.y.z version, so no version is guessed`)
    else {
      const major = Number(floor.split('.')[0])
      const folder = newer.find(item => Number(item.major) === major)
      if (folder && atLeast(folder.version, floor)) {
        // Already there: the block's PATH names it.
      } else if (folder) {
        person(nodeRow, `~/opt/node${major} holds ${folder.version}, below the floor ${floor}; it is not replaced`, `move ~/opt/node${major} away, then run the setup again`)
      } else {
        nodeMajors.add(major)
        nodeStep = { kind: 'node', row: 'tool.node', label: `install Node ${floor} under ~/opt/node${major}`, command: `download node-v${floor}, check its SHA-256, unpack into ~/opt/node${major}`, program: null, argv: null, version: floor, folder: `~/opt/node${major}`, children: [] }
      }
    }
  }

  // The profile block, first.
  const block = profileBlock({ nodeMajors: [...nodeMajors] })
  let profileStep = null
  const wanted = blockNeeded({ rows, profileText, block })
  if (wanted && profile.file === null) {
    for (const id of BLOCK_ROWS) if (failing(id) && !forPerson.some(item => item.id === id)) person(byId[id], 'no login shell: neither /bin/zsh nor /bin/bash exists, so no profile block can be written')
    nodeStep = null
  } else if (wanted) {
    profileStep = { kind: 'profile', row: BLOCK_ROWS.filter(failing).join(', '), label: `write the marked block to ~/${profile.file}`, command: `write the block between "${BLOCK_OPEN}" and "${BLOCK_CLOSE}" in ~/${profile.file}`, program: null, argv: null, file: profile.file, sourceFrom: profile.sourceFrom ?? null, block, children: [] }
    steps.push(profileStep)
  }
  if (nodeStep) steps.push(nodeStep)

  // npm tools, one command; uv.
  const npm = []
  for (const tool of NPM_TOOLS) {
    const row = byId[`tool.${tool}`]
    if (row?.status !== 'fail') continue
    const need = needs.tools?.[tool]
    if (!need?.needed) continue
    if (need.pin === null || need.pin === undefined) {
      if (!forPerson.some(item => item.id === row.id)) person(row, `no single pin for ${tool}, so no version is guessed`)
    } else if (profile.file !== null || !wanted) npm.push(`${packages[tool]}@${need.pin}`)
  }
  // The lint packages: with a failing row, and with any install of eslint (on a fresh account the row is
  // `unobserved`, there being no eslint to look from, and eslint alone would be installed).
  let lintStepped = false
  const lintNeed = needs.tools?.['eslint-packages']
  const installsEslint = npm.some(item => item.startsWith(`${packages.eslint}@`))
  if (lintNeed?.needed && (failing(LINT_ROW) || installsEslint)) {
    const pins = lintNeed.pins ?? {}
    const unpinned = LINT_PACKAGES.filter(name => typeof pins[name] !== 'string')
    if (unpinned.length > 0) {
      if (failing(LINT_ROW) && !forPerson.some(item => item.id === LINT_ROW)) person(byId[LINT_ROW], `no pin for ${unpinned.join(', ')}, so no version is guessed`)
    } else if (profile.file !== null || !wanted) {
      npm.push(...LINT_PACKAGES.map(name => `${packages[name]}@${pins[name]}`))
      lintStepped = true
    }
  }
  if (npm.length > 0) {
    const rowIds = NPM_TOOLS.filter(tool => failing(`tool.${tool}`)).map(tool => `tool.${tool}`)
    if (lintStepped) rowIds.push(LINT_ROW)
    steps.push({ kind: 'npm', row: rowIds.join(', '), label: 'install the npm tools at their pins', command: `npm install --global --prefix ~/.npm-global ${npm.join(' ')}`, program: 'npm', argv: null, prefix: '~/.npm-global', packages: npm, children: [] })
  }
  const uv = byId['tool.uv']
  if (uv?.status === 'fail' && needs.tools?.uv?.needed) {
    const pin = needs.tools.uv.pin
    if (pin === null || pin === undefined) person(uv, 'no single pin for uv, so no version is guessed')
    else if (profile.file !== null || !wanted) steps.push({ kind: 'uv', row: 'tool.uv', label: `install uv ${pin} under ~/.local/bin`, command: `download uv ${pin}, check its SHA-256, unpack into ~/.local/bin`, program: null, argv: null, version: pin, folder: '~/.local/bin', children: [] })
  }

  // Targets: the targets repository, a clone for a missing checkout or a fetch for an incomplete one, then the tasks of each target.
  if (targetsRepo) steps.push(targetsRepo)
  const stateOf = new Map()
  for (const state of taskStates) {
    if (!stateOf.has(state.target)) stateOf.set(state.target, [])
    stateOf.get(state.target).push(state)
  }
  const nodeAnchor = profileStep ?? nodeStep
  const unprepared = []
  const topTasks = []
  const grades = []
  const targetNames = new Set([...(needs.targets ?? []).map(entry => entry.target), ...stateOf.keys()])
  for (const name of targetNames) {
    const entry = (needs.targets ?? []).find(item => item.target === name) ?? { target: name, checkout: null, run: null, fromVariable: false }
    const row = byId[`target.${name}`]
    const hasInstall = Boolean(byId[`deps.${name}`])
    const states = stateOf.get(name) ?? []
    const waitsForNode = (entry.run ?? []).some(finding => finding.kind === 'node-unreadable' || finding.kind === 'node-below-floor')
    const fromVariable = entry.fromVariable ?? (typeof startingEnv[variableOf(entry)] === 'string' && startingEnv[variableOf(entry)] !== '')
    const missingCheckout = (entry.checkout ?? []).some(finding => finding.kind === 'checkout-missing')
    let parent = null
    let blocked = null
    if (missingCheckout) {
      const variable = variableOf(entry)
      if (fromVariable) {
        blocked = `${variable} decides where ${name} is read from, and the path it names does not exist`
        if (row) person(row, blocked, firstFix(row, `${variable} decides where ${name} is read from; fix the path it names or unset it`))
      } else if (sources[name]) {
        parent = { kind: 'clone', row: `target.${name}`, target: name, label: `clone ${name} from ${sources[name]}`, command: `git -c credential.helper= clone -- ${sources[name]} <new folder beside ${entry.repo ?? 'the default path'}>`, program: null, argv: null, source: sources[name], dest: entry.repo ?? null, children: [] }
        steps.push(parent)
      } else {
        blocked = `no source was given for ${name}`
        if (row) person(row, blocked, firstFix(row, [sourceHint, `pass --source ${name}=<bundle file or folder>`].filter(Boolean).join(', or ')))
      }
    } else if (row && (row.status === 'fail' || row.status === 'unobserved') && !fromVariable && sources[name] && onlyCommitsMissing(entry)) {
      parent = { kind: 'fetch', row: `target.${name}`, target: name, label: `fetch the tags and branches of ${name} from ${sources[name]} into ${entry.repo}`, command: `git -C ${entry.repo} -c credential.helper= fetch --no-tags -- ${sources[name]} 'refs/tags/*:refs/tags/*' '+refs/heads/*:refs/remotes/chronometer/*'`, program: null, argv: null, source: sources[name], dest: entry.repo ?? null, children: [] }
      steps.push(parent)
    } else if (row && (row.status === 'fail' || row.status === 'unobserved')) {
      person(row, `the checkout of ${name} is incomplete; with no source for it, an existing checkout is not written to`, onlyCommitsMissing(entry) && !fromVariable ? firstFix(row, [sourceHint, `pass --source ${name}=<bundle file or folder>`].filter(Boolean).join(', or ')) : undefined)
      if (fromVariable) forPerson[forPerson.length - 1].fix = firstFix(row, `${variableOf(entry)} decides where ${name} is read from`)
      blocked = `the checkout of ${name} is incomplete`
    }
    for (const state of states) {
      // A task whose snapshot is not built needs the checkout; one that has its snapshot does not.
      const needsCheckout = (state.findings ?? []).some(finding => finding.kind === 'snapshot-missing' || finding.kind === 'unobserved')
      if (blocked !== null && needsCheckout) {
        unprepared.push({ task: state.task, target: name, reason: blocked })
        continue
      }
      grades.push(state.task)
      const list = taskSteps(state, { hasInstall, forceInstall: waitsForNode && (entry.run ?? []).some(finding => finding.kind === 'node-below-floor') })
      if (parent) parent.children.push(...list)
      else if (waitsForNode && nodeAnchor) nodeAnchor.children.push(...list)
      else topTasks.push(...list)
    }
  }
  steps.push(...topTasks)

  // Rows of class setup whose fixer did nothing and that nobody listed: a failing row is never silent.
  for (const row of rows) {
    if (classOf(row.id) !== 'setup' || row.status !== 'fail') continue
    if (/^(deps)\./.test(row.id) || forPerson.some(item => item.id === row.id)) continue
    const covered = BLOCK_ROWS.includes(row.id) || /^target\./.test(row.id) || (row.id === LINT_ROW && lintStepped)
    if (!covered) person(row, 'no step fixes it')
  }

  return { phase: needs.phase ?? null, stop, steps, forPerson, forRun, unprepared, grades, block: profileStep ? block : null, nodeMajors: [...nodeMajors].sort((a, b) => b - a) }
}
