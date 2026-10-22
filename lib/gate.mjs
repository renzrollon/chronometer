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
 * is a regular expression source tested on the result text. A predicate that declares both is met
 * only when both hold. One that declares neither is a configuration error.
 *
 * @param {{ glob?: string, resultPattern?: string }} repeatUntil
 * @param {{ resultText?: string, paths?: string[] }} o
 */
export function evaluatePredicate(repeatUntil, { resultText = '', paths = [] } = {}) {
  const hasGlob = typeof repeatUntil?.glob === 'string'
  const hasPattern = typeof repeatUntil?.resultPattern === 'string'
  if (!hasGlob && !hasPattern) {
    throw new Error('repeatUntil declares neither glob nor resultPattern')
  }
  if (hasGlob && !paths.some(p => matchGlob(repeatUntil.glob, p))) return false
  if (hasPattern && !new RegExp(repeatUntil.resultPattern).test(String(resultText ?? ''))) return false
  return true
}

/**
 * @param {{
 *   stepIndex: number,
 *   step: { kind?: string, repeatUntil?: { glob?: string, resultPattern?: string, max: number, continuePrompt: string } },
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
      const what = repeat.glob ?? repeat.resultPattern
      return { action: 'stalled', rule: null, reason: `repeat: ${what} unmet after ${repeat.max}` }
    }
    return { action: 'resume', rule: 'repeat', prompt: repeat.continuePrompt }
  }

  if (treeChanged || !asksQuestion(resultText)) return { action: 'next', rule: null }
  if (gatesDone >= gateLimit) {
    return { action: 'stalled', rule: null, reason: `gate: limit ${gateLimit} at step ${stepIndex}` }
  }
  return { action: 'resume', rule: 'gate', prompt: SHARED_ANSWER, question: lastParagraph(resultText) }
}
