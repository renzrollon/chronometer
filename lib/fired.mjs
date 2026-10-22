// Proof the arm fired, and the workflow-evidence check (spec: process-capture; design D18, D28).
//
// checkFired judges the first step's `system/init`: every plugin the arm declares is listed and
// none is in `plugin_errors`; every listed skill is either a built-in skill of the pinned CLI
// (probes/builtin-skills.json, from the built-in skill baseline probe) or matches one of the arm's
// declared patterns; and the arm's bootstrap marker appears within the first five assistant turns.
// Plain equality with the arm's skill set would fail every run, because the CLI ships skills of
// its own (D18).
//
// workflowComplete checks the arm's declared evidence globs before cleanup. It is a criterion, not
// a status: a run that skipped its workflow is still scored on what it produced.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { dedupeByMessageId, findInit } from './stream.mjs'
import { matchGlob } from './globs.mjs'
import { criterion, STATUS } from './criterion.mjs'

export const MARKER_TURNS = 5

/**
 * Read `probes/builtin-skills.json` and return its skill names. Refuses a file recorded for a
 * different CLI than `cli`, or one without a skill list.
 *
 * @param {string} file
 * @param {{ cli: string }} o
 */
export function loadBuiltinSkills(file, { cli }) {
  if (!existsSync(file)) {
    throw new Error(`${file} does not exist; run the builtin-skills probe before a measured phase`)
  }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.cli !== cli) {
    throw new Error(`${file} was recorded for CLI ${data.cli}, not the pinned ${cli}; re-run the builtin-skills probe`)
  }
  if (!Array.isArray(data.skills)) throw new Error(`${file} has no skills list`)
  return data.skills
}

const nameOf = item => (typeof item === 'string' ? item : item?.name)

function pluginLoaded(listed, erroring, name) {
  const matches = n => n === name || (typeof n === 'string' && n.startsWith(`${name}@`))
  return listed.some(matches) && !erroring.some(matches)
}

function markerSeen(events, marker) {
  const turns = dedupeByMessageId(events.filter(e => !e.parent_tool_use_id)).slice(0, MARKER_TURNS)
  const re = new RegExp(marker.match, 'm')
  for (const turn of turns) {
    for (const block of turn.message.content) {
      if (marker.type === 'tool_use') {
        if (block?.type === 'tool_use' && block.name === marker.tool && re.test(JSON.stringify(block.input ?? {}))) {
          return true
        }
      } else if (marker.type === 'text') {
        if (block?.type === 'text' && re.test(String(block.text ?? ''))) return true
      } else {
        throw new Error(`unknown bootstrap marker type ${marker.type}`)
      }
    }
  }
  return false
}

/**
 * @param {{
 *   events: object[],
 *   arm: { expectedPlugins?: string[], expectedSkills?: string[], bootstrapMarker?: object|null },
 *   builtinSkills: string[]
 * }} o
 * @returns {{ fired: boolean, status: 'ok'|'harness_failure', reason: string|null, missingPlugins: string[], extraSkills: string[] }}
 */
export function checkFired({ events, arm, builtinSkills }) {
  if (!Array.isArray(builtinSkills)) {
    throw new Error('the built-in skill baseline is required; run the builtin-skills probe first')
  }
  const failure = (reason, extra = {}) => ({
    fired: false,
    status: 'harness_failure',
    reason: `fired: ${reason}`,
    missingPlugins: [],
    extraSkills: [],
    ...extra
  })

  const init = findInit(events)
  if (!init) return failure('the first step carried no system/init event')

  const listed = (init.plugins ?? []).map(nameOf).filter(Boolean)
  const erroring = (init.plugin_errors ?? []).map(e => e?.plugin ?? e?.name ?? e).filter(n => typeof n === 'string')
  const missingPlugins = (arm.expectedPlugins ?? []).filter(name => !pluginLoaded(listed, erroring, name))

  const patterns = arm.expectedSkills ?? []
  const extraSkills = (init.skills ?? [])
    .map(nameOf)
    .filter(Boolean)
    .filter(skill => !builtinSkills.includes(skill) && !patterns.some(p => matchGlob(p, skill)))

  const problems = []
  if (missingPlugins.length) problems.push(`arm did not fire: ${missingPlugins.join(', ')} missing`)
  if (extraSkills.length) problems.push(`skills outside the built-ins and the arm: ${extraSkills.join(', ')}`)
  if (arm.bootstrapMarker && !markerSeen(events, arm.bootstrapMarker)) {
    problems.push(`bootstrap marker not seen within the first ${MARKER_TURNS} assistant turns`)
  }
  if (problems.length) return failure(problems.join('; '), { missingPlugins, extraSkills })

  return { fired: true, status: 'ok', reason: null, missingPlugins: [], extraSkills: [] }
}

/** Every path under `root`, relative to it with forward slashes, directories included. */
function walk(root) {
  const out = []
  if (!existsSync(root)) return out
  const visit = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      out.push(relative(root, full).split(sep).join('/'))
      if (entry.isDirectory() && entry.name !== '.git' && entry.name !== 'node_modules') visit(full)
    }
  }
  visit(root)
  return out
}

/**
 * The `workflow-complete` criterion. A glob is rooted at the work tree, or at the config directory
 * when it starts with `{cfg}/`. `pass` when every glob matched at least one path; `fail`, naming the
 * unmatched globs (also on `.unmatched`), otherwise; `n/a` for an arm that declares none. It never
 * changes a run's status.
 *
 * @param {{ evidence?: string[], workDir: string, cfgDir: string }} o
 */
export function workflowComplete({ evidence, workDir, cfgDir }) {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    return criterion('workflow-complete', {
      status: STATUS.NOT_APPLICABLE,
      detail: 'the arm declares no workflow evidence',
      unmatched: []
    })
  }
  const trees = {}
  const pathsOf = root => (trees[root] ??= walk(root))
  const unmatched = []
  for (const glob of evidence) {
    const inCfg = glob.startsWith('{cfg}/')
    const root = inCfg ? cfgDir : workDir
    const pattern = inCfg ? glob.slice('{cfg}/'.length) : glob
    if (!pathsOf(root).some(p => matchGlob(pattern, p))) unmatched.push(glob)
  }
  if (unmatched.length === 0) {
    return criterion('workflow-complete', {
      status: STATUS.PASS,
      detail: `every evidence glob matched: ${evidence.join(', ')}`,
      unmatched
    })
  }
  return criterion('workflow-complete', {
    status: STATUS.FAIL,
    detail: `unmatched: ${unmatched.join(', ')}`,
    unmatched
  })
}
