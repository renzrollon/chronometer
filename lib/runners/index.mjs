// The runner adapters by name (eval-targets spec: Test runner adapters; design 7).
//
//   adapterOf(target) -> the adapter module of the target's declared runner:
//                        { argv, parse, failures, counts, version, workerEnv }, and optionally
//                        failureReasons (vitest only: node --test's TAP on stdout already holds them)
//                        `failures` takes what `parse` takes and gives [{ name, reason, assertion }],
//                        one per failing test of `parse` (answer-review: An assertion is told by the
//                        kind of error).
//
// `runnerOf` (lib/targets.mjs) validates the name; this file maps it to the module, so a grader
// never imports a runner by name.

import * as nodeTest from './node-test.mjs'
import * as vitest from './vitest.mjs'
import { runnerOf } from '../targets.mjs'

const ADAPTERS = Object.freeze({ 'node-test': nodeTest, vitest })

/** The adapter for a target's runner. Throws, naming the target, for an undeclared runner. */
export function adapterOf(target) {
  return ADAPTERS[runnerOf(target)]
}
