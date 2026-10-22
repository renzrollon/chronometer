// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs STATUS
// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs criterion
// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs tallyCriteria
//
// The one criterion record every grader returns, and the tally over a set of them. Copied
// verbatim (design D21). A criterion carries a value and the reason for it; an `unobserved`
// criterion is never a pass (CLAUDE.md: `unobserved` over a guess).

/** Statuses a criterion may carry. */
export const STATUS = Object.freeze({
  PASS: 'pass',
  FAIL: 'fail',
  UNOBSERVED: 'unobserved',
  NOT_APPLICABLE: 'n/a'
})


/**
 * One graded criterion.
 *
 * `met` is the field a reader should branch on: `true` only for a pass, `null`
 * for not-applicable, `false` for everything else. It exists so that neither an
 * unobserved criterion nor an inapplicable one can be mistaken for a clean
 * result by a reader that only looked at the status string.
 */
export function criterion(id, { status, command = null, exitCode = null, detail = null, ...rest }) {
  return {
    id,
    status,
    met: status === STATUS.PASS ? true : status === STATUS.NOT_APPLICABLE ? null : false,
    // The command that decided it and the code it returned, on every criterion,
    // so a graded run can be re-derived by hand from the row alone.
    command,
    exitCode,
    detail,
    ...rest
  }
}

/** Tally criteria without issuing a verdict: counts and a denominator, nothing else. */
export function tallyCriteria(criteria) {
  const list = Array.isArray(criteria) ? criteria : []
  const applicable = list.filter(c => c.met !== null)
  return {
    met: applicable.filter(c => c.met === true).length,
    applicable: applicable.length,
    notApplicable: list.length - applicable.length,
    unobserved: list.filter(c => c.status === STATUS.UNOBSERVED).length
  }
}
