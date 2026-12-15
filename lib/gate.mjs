// Step continuation (spec: run-driver "Step continuation"; design D15).
//
// A successful `claude` step is continued by exactly one of two rules:
//   - repeat: a step that declares `repeatUntil` resumes with its own `continuePrompt` while the
//     predicate is unmet, up to its `max`, whatever the turn did;
//   - gate: a step with none resumes with SHARED_ANSWER only when the working tree is unchanged
//     (status and HEAD) and the result's last paragraph contains `?`.
// Exhausting either limit stalls the run, with reason prefix `repeat` or `gate`. The two counts
// are kept apart. This module decides; the driver runs the resume and counts.

import { matchGlob } from './globs.mjs'

export const SHARED_ANSWER =
  'No human is available. Take your own recommended answer, record it, and continue.'

export const DEFAULT_GATE_LIMIT = 3

/** The text after the final blank line, trailing (and leading) whitespace removed. */
export function lastParagraph(text) {
  const trimmed = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!trimmed) return ''
  const paragraphs = trimmed.split(/\n[ \t]*\n/)
  return paragraphs[paragraphs.length - 1].trim()
}

/** True when the last paragraph of the text contains a `?`. */
export function asksQuestion(text) {
  return lastParagraph(text).includes('?')
}

/**
 * Whether a `repeatUntil` predicate is met. `glob` is met by any path matching it; `resultPattern`
 * is a regular expression source tested on the result text; `tasksChecked` is met when `taskLists`,
 * the files its glob matched, holds at least one file, and every file is readable, holds a task and
 * has every task checked. A predicate that declares more than one is met only when all hold. One
 * that declares none is a configuration error.
 *
 * @param {{ glob?: string, resultPattern?: string, tasksChecked?: string }} repeatUntil
 * @param {{ resultText?: string, paths?: string[], taskLists?: Array<{ checked?: number, total?: number, error?: string }> }} o
 */
export function evaluatePredicate(repeatUntil, { resultText = '', paths = [], taskLists = [] } = {}) {
  const hasGlob = typeof repeatUntil?.glob === 'string'
  const hasPattern = typeof repeatUntil?.resultPattern === 'string'
  const hasTasks = typeof repeatUntil?.tasksChecked === 'string'
  if (!hasGlob && !hasPattern && !hasTasks) {
    throw new Error('repeatUntil declares none of glob, resultPattern and tasksChecked')
  }
  if (hasGlob && !paths.some(p => matchGlob(repeatUntil.glob, p))) return false
  if (hasPattern && !new RegExp(repeatUntil.resultPattern).test(String(resultText ?? ''))) return false
  if (hasTasks && !allTasksChecked(taskLists)) return false
  return true
}

/** At least one task list, and every one read, holding a task, with every task checked. */
function allTasksChecked(taskLists) {
  return taskLists.length > 0 && taskLists.every(list => !list.error && list.total > 0 && list.checked === list.total)
}

/** How a predicate is named in a `repeat:` stall reason. */
function predicateName(repeat) {
  if (typeof repeat.tasksChecked === 'string') return `every task checked in ${repeat.tasksChecked}`
  return repeat.glob ?? repeat.resultPattern
}

/**
 * @param {{
 *   stepIndex: number,
 *   step: { kind?: string, repeatUntil?: { glob?: string, resultPattern?: string, tasksChecked?: string, max: number, continuePrompt: string } },
 *   resultText: string,
 *   treeChanged: boolean,
 *   predicateMet?: boolean,
 *   repeatsDone: number,
 *   gatesDone: number,
 *   gateLimit?: number
 * }} o
 * @returns {{ action: 'resume'|'next'|'stalled', rule: 'repeat'|'gate'|null, prompt?: string, question?: string, reason?: string }}
 */
export function decideContinuation({
  stepIndex,
  step,
  resultText,
  treeChanged,
  predicateMet,
  repeatsDone,
  gatesDone,
  gateLimit = DEFAULT_GATE_LIMIT
}) {
  if (step.kind && step.kind !== 'claude') return { action: 'next', rule: null }

  const repeat = step.repeatUntil
  if (repeat) {
    if (typeof predicateMet !== 'boolean') {
      throw new Error(`step ${stepIndex} declares repeatUntil, so predicateMet is required`)
    }
    if (predicateMet) return { action: 'next', rule: null }
    if (repeatsDone >= repeat.max) {
      return { action: 'stalled', rule: null, reason: `repeat: ${predicateName(repeat)} unmet after ${repeat.max}` }
    }
    return { action: 'resume', rule: 'repeat', prompt: repeat.continuePrompt }
  }

  if (treeChanged || !asksQuestion(resultText)) return { action: 'next', rule: null }
  if (gatesDone >= gateLimit) {
    return { action: 'stalled', rule: null, reason: `gate: limit ${gateLimit} at step ${stepIndex}` }
  }
  return { action: 'resume', rule: 'gate', prompt: SHARED_ANSWER, question: lastParagraph(resultText) }
}
