// Builds the kettle-derived grading files on demand, so no kettle source is ever committed here.
// Spec: kettle-target, "Kettle-derived files are materialized, never committed". Design: D3.
//
//   materializeTask({ manifest, kettleRepo, cacheDir }) -> { dir }
//
// `materializeTask` is kettle's wrapper over the generic one in lib/materialize.mjs, which holds the
// body (read each hidden and oracle path at the task's commit, verify its SHA-256, write the
// finished directory into place in one rename). The wrapper keeps the signature its callers use
// and passes kettle's declaration, so the messages name kettle's declared checkout variable.
//
// Command line: node targets/kettle/materialize.mjs T1 [T2 ...]
// The checkout and the cache (.cache/kettle) resolve through lib/targets.mjs.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CODE_ROOT, cacheDir, loadTargets, repoPath } from '../../lib/targets.mjs'
import { materializeTask as materializeForTarget } from '../../lib/materialize.mjs'

/** Kettle's wrapper: `kettleRepo` is the checkout, kettle's declaration is the target. */
export async function materializeTask({ manifest, kettleRepo, cacheDir: into }) {
  return materializeForTarget({ manifest, repo: kettleRepo, target: loadTargets().kettle, cacheDir: into })
}

// --- command line -----------------------------------------------------------

const ROOT = CODE_ROOT

async function main(tasks) {
  if (tasks.length === 0) {
    console.error('usage: node targets/kettle/materialize.mjs T1 [T2 ...]')
    process.exitCode = 2
    return
  }
  const target = loadTargets(ROOT).kettle
  const kettleRepo = repoPath(target)
  for (const task of tasks) {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'tasks', task, 'task.json'), 'utf8'))
    const { dir } = await materializeForTarget({ manifest, repo: kettleRepo, target, cacheDir: cacheDir(ROOT, target) })
    console.log(`${task} -> ${dir}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
