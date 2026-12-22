// The run conditions a phase may switch on (spec: run-driver "Run conditions").
//
// Each one gives every arm of the phase something the graders or the driver already have. Before them
// one arm alone was hit by each gap: it was the only arm asked to commit, the only one stopped by a
// whole-suite run at the runner's default parallelism, and the only one with a `shell` step.
//
//   git-identity   the work repository has a local git identity and signs nothing, so `git commit`
//                  works whatever the runner's own git settings are
//   test-workers   every step's environment carries the target's `armWorkers` cap, in the variable its
//                  test runner reads (kettle declares none, so its runs do not change)
//   shell-model    a `shell` step's environment names the phase's model in ANTHROPIC_MODEL. A `claude`
//                  it starts with a `--model` of its own keeps that one: the flag wins over the variable
//
// A phase lists them under `conditions`. Without the key none is on, which is how every phase before
// them ran, so a phase that already has rows keeps its conditions. A row records the list.

// `graderRules` is the other key: which version of the graders' rules the phase's runs are graded by.
// Version 1 is what every phase before it used. Version 2 repairs three verdicts that failed for
// harmless edits or passed by luck: a reworded test title and a test runner's own time limit are not
// integrity violations, a version bump and an edit of the living specs do not fail scope, and the arm's
// own suite runs five times. The driver writes the version into meta.json and the graders read it there,
// so a stored run is always regraded by the rules it was made under.

import { adapterOf } from './runners/index.mjs'
import { git } from './workdir.mjs'

export const RUN_CONDITIONS = Object.freeze(['git-identity', 'test-workers', 'shell-model'])

/** The identity of the driver's own commits (lib/workdir.mjs), so a commit does not name an arm. */
export const ARM_IDENTITY = Object.freeze({ name: 'chronometer', email: 'eval@chronometer.invalid' })

/** Why `list` is not a usable `conditions` value: one message per problem, none when it is absent. */
export function conditionProblems(list) {
  if (list === undefined) return []
  if (!Array.isArray(list)) return [`conditions must be a list of names from ${RUN_CONDITIONS.join(', ')}`]
  const problems = list.filter(name => !RUN_CONDITIONS.includes(name)).map(name => `conditions names ${JSON.stringify(name)}, which is not one of ${RUN_CONDITIONS.join(', ')}`)
  if (new Set(list).size !== list.length) problems.push('conditions must not repeat a name')
  return problems
}

export const GRADER_RULES = Object.freeze([1, 2])

/** The version of the graders' rules a phase or a stored run names; 1 when it names none. */
export const graderRulesOf = holder => holder?.graderRules ?? 1

/** Why `value` is not a usable `graderRules`, as a list; empty when it is absent or known. */
export function graderRulesProblems(value) {
  return value === undefined || GRADER_RULES.includes(value) ? [] : [`graderRules must be ${GRADER_RULES.join(' or ')}; got ${JSON.stringify(value)}`]
}

const has = (phase, name) => Array.isArray(phase?.conditions) && phase.conditions.includes(name)

/** Give the work repository its identity when the phase asks for it. Local to that repository. */
export function applyRepositoryConditions({ phase, workDir }) {
  if (!has(phase, 'git-identity')) return false
  for (const [key, value] of [['user.name', ARM_IDENTITY.name], ['user.email', ARM_IDENTITY.email], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) {
    git(workDir, ['config', '--local', key, value])
  }
  return true
}

/** The test-worker cap the phase gives its arms on this target, or null. */
export function armWorkersOf({ phase, target }) {
  return has(phase, 'test-workers') && target?.armWorkers !== undefined ? target.armWorkers : null
}

/** What the conditions add to the environment of a step of `kind` (`claude` or `shell`). */
export function conditionEnv({ phase, target, kind }) {
  const workers = armWorkersOf({ phase, target })
  return {
    ...(workers === null ? {} : adapterOf(target).workerEnv(workers)),
    ...(kind === 'shell' && has(phase, 'shell-model') ? { ANTHROPIC_MODEL: phase.model } : {})
  }
}

/** What a row records: the phase's list, and the cap this target got from it. */
export function conditionFields({ phase, target }) {
  return { conditions: Array.isArray(phase?.conditions) ? [...phase.conditions] : [], armWorkers: armWorkersOf({ phase, target }) }
}
