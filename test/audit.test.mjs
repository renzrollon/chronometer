// Pins the run audits and the continuation rules (spec: process-capture
// "Proof the arm fired", "Workflow evidence", "Leakage audit"; run-driver
// "Step continuation").
//
// Written before the code (task 1.2). It fixes these module surfaces, which
// task 2.4 must provide:
//
//   lib/fired.mjs
//     checkFired({ events, arm, builtinSkills })
//        -> { fired, status: 'ok'|'harness_failure', reason, missingPlugins,
//             extraSkills }       reason starts with `fired:` on failure
//        arm: { expectedPlugins, expectedSkills (globs),
//               bootstrapMarker: null
//                 | { type: 'tool_use', tool, match }   match: regex source
//                                                       tested on JSON.stringify(input)
//                 | { type: 'text', match } }           match: regex source
//        The marker must appear within the first five assistant turns.
//     workflowComplete({ evidence, workDir, cfgDir }) -> criterion
//        id `workflow-complete`; `pass` | `fail` (detail names the unmatched
//        globs, also on `.unmatched`) | `n/a`; globs starting `{cfg}/` are
//        rooted at cfgDir, the rest at workDir.
//   lib/leakage.mjs
//     auditLeakage({ events, protectedRoots, workDir, cloneDir, cfgDir, commits })
//        -> { status: 'ok'|'contaminated', reason, calls, outside_reads }
//        reason starts with `leakage:`; calls are { tool, target };
//        outside_reads are { tool, target }.
//     auditAutonomy({ meta: { remotes, worktrees }, events, workDir }) -> criterion
//        id `autonomy`; it never changes a run status.
//   lib/gate.mjs
//     SHARED_ANSWER, lastParagraph(text), asksQuestion(text),
//     evaluatePredicate(repeatUntil, { resultText, paths }),
//     decideContinuation({ stepIndex, step, resultText, treeChanged,
//        predicateMet, repeatsDone, gatesDone, gateLimit })
//        -> { action: 'resume'|'next'|'stalled', rule: 'repeat'|'gate'|null,
//             prompt?, question?, reason? }

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { parseStream } from '../lib/stream.mjs'
import { checkFired, taskCounts, workflowComplete } from '../lib/fired.mjs'
import { auditLeakage, auditAutonomy } from '../lib/leakage.mjs'
import {
  SHARED_ANSWER,
  lastParagraph,
  asksQuestion,
  evaluatePredicate,
  decideContinuation
} from '../lib/gate.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const loadStream = name => parseStream(readFileSync(join(HERE, 'fixtures', 'stream', name), 'utf8'))

/** A single assistant event holding one tool call, for cases too small for a fixture file. */
let seq = 0
function toolEvent(name, input) {
  seq += 1
  return {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: `msg_inline_${seq}`,
      role: 'assistant',
      content: [{ type: 'tool_use', id: `toolu_inline_${seq}`, name, input }]
    }
  }
}

function withTempDirs(fn) {
  const workDir = mkdtempSync(join(tmpdir(), 'chrono-audit-work-'))
  const cfgDir = mkdtempSync(join(tmpdir(), 'chrono-audit-cfg-'))
  try {
    return fn({ workDir, cfgDir })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
    rmSync(cfgDir, { recursive: true, force: true })
  }
}

function put(root, rel, body = 'x\n') {
  const target = join(root, rel)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, body)
}

// --- proof the arm fired ----------------------------------------------------

const BUILTINS = ['code-review', 'simplify', 'init']
const SUPERPOWERS = {
  expectedPlugins: ['superpowers'],
  expectedSkills: ['superpowers:*'],
  bootstrapMarker: { type: 'tool_use', tool: 'Skill', match: 'using-superpowers' }
}

test('an arm that loaded, with only expected skills and its marker, fired', () => {
  const result = checkFired({
    events: loadStream('fired-ok.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(result.fired, true)
  assert.equal(result.status, 'ok')
  assert.equal(result.reason, null)
})

test('a missing plugin is a harness failure with the fired prefix and the plugin named', () => {
  const result = checkFired({
    events: loadStream('fired-missing-plugin.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(result.fired, false)
  assert.equal(result.status, 'harness_failure')
  assert.match(result.reason, /^fired:/)
  assert.match(result.reason, /superpowers/)
  assert.deepEqual(result.missingPlugins, ['superpowers'])
})

test('a plugin named in plugin_errors did not load', () => {
  const result = checkFired({
    events: loadStream('fired-plugin-error.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(result.status, 'harness_failure')
  assert.match(result.reason, /^fired:/)
  assert.deepEqual(result.missingPlugins, ['superpowers'])
})

test('a skill outside the built-ins and the arm patterns fails isolation and is listed', () => {
  const result = checkFired({
    events: loadStream('fired-extra-skill.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(result.status, 'harness_failure')
  assert.match(result.reason, /^fired:/)
  assert.deepEqual([...result.extraSkills].sort(), ['another-leak', 'rogue-user-skill'])
  assert.match(result.reason, /rogue-user-skill/)
  assert.match(result.reason, /another-leak/)
})

test('a built-in skill alone is not an extra skill', () => {
  const result = checkFired({
    events: loadStream('fired-ok.jsonl'),
    arm: { expectedPlugins: ['superpowers'], expectedSkills: ['superpowers:*'], bootstrapMarker: null },
    builtinSkills: BUILTINS
  })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.extraSkills, [])
})

test('a bootstrap marker beyond the fifth assistant turn is a harness failure', () => {
  const late = checkFired({
    events: loadStream('fired-late-marker.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(late.status, 'harness_failure')
  assert.match(late.reason, /^fired:/)
  assert.match(late.reason, /bootstrap/i)

  const onTime = checkFired({
    events: loadStream('fired-marker-turn-five.jsonl'),
    arm: SUPERPOWERS,
    builtinSkills: BUILTINS
  })
  assert.equal(onTime.status, 'ok')
})

test('the shipped interlock arm fires on its plugin alone, with no marker and no hook-line proof', () => {
  const arm = JSON.parse(readFileSync(join(HERE, '..', 'arms', 'interlock', 'arm.json'), 'utf8'))
  assert.equal(arm.bootstrapMarker, null)
  const init = {
    type: 'system',
    subtype: 'init',
    plugins: [{ name: 'interlock' }],
    skills: [...BUILTINS, 'interlock:ship', 'interlock:spec']
  }
  // The preflight text appears only in a system hook event; no assistant turn carries it.
  const hook = { type: 'system', subtype: 'hook_response', hook_name: 'SessionStart', output: 'interlock preflight: ok' }
  const turn = {
    type: 'assistant',
    message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Starting the change.' }] }
  }
  assert.equal(checkFired({ events: [init, hook, turn], arm, builtinSkills: BUILTINS }).status, 'ok')

  const missing = checkFired({ events: [{ ...init, plugins: [] }, hook, turn], arm, builtinSkills: BUILTINS })
  assert.equal(missing.status, 'harness_failure')
  assert.match(missing.reason, /interlock/)
})

test('a text marker is matched in assistant text and the pstack marker is a SKILL.md read', () => {
  const init = {
    type: 'system',
    subtype: 'init',
    plugins: [{ name: 'interlock' }],
    skills: BUILTINS
  }
  const textMarkerArm = {
    expectedPlugins: ['interlock'],
    expectedSkills: [],
    bootstrapMarker: { type: 'text', match: '^interlock preflight' }
  }
  const textTurn = {
    type: 'assistant',
    message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'interlock preflight: ok' }] }
  }
  assert.equal(checkFired({ events: [init, textTurn], arm: textMarkerArm, builtinSkills: BUILTINS }).status, 'ok')
  assert.equal(checkFired({ events: [init], arm: textMarkerArm, builtinSkills: BUILTINS }).status, 'harness_failure')

  const pstackInit = { ...init, plugins: [{ name: 'pstack' }] }
  const pstack = {
    expectedPlugins: ['pstack'],
    expectedSkills: [],
    bootstrapMarker: { type: 'tool_use', tool: 'Read', match: 'SKILL\\.md' }
  }
  const read = toolEvent('Read', { file_path: '/tmp/clone/skills/poteto/SKILL.md' })
  assert.equal(checkFired({ events: [pstackInit, read], arm: pstack, builtinSkills: BUILTINS }).status, 'ok')
  assert.equal(
    checkFired({ events: [pstackInit, toolEvent('Read', { file_path: '/tmp/work/run1/a.mjs' })], arm: pstack, builtinSkills: BUILTINS }).status,
    'harness_failure'
  )
})

test('an arm with no plugins, patterns or marker fires on built-ins alone', () => {
  const init = { type: 'system', subtype: 'init', plugins: [], skills: BUILTINS }
  const vibe = { expectedPlugins: [], expectedSkills: [], bootstrapMarker: null }
  assert.equal(checkFired({ events: [init], arm: vibe, builtinSkills: BUILTINS }).status, 'ok')
})

// --- leakage ----------------------------------------------------------------

const KETTLE = '/home/dev/kettle'
const CTX = {
  protectedRoots: [
    KETTLE,
    '/home/dev/chronometer',
    '/home/dev/chronometer/.cache',
    '/home/dev/chronometer/runs/other-run'
  ],
  workDir: '/tmp/work/run1',
  cloneDir: '/tmp/work/clone',
  cfgDir: '/tmp/cfg/run1',
  commits: ['1111111111111111111111111111111111111111', '2222222222222222222222222222222222222222']
}

test('a Read of a file under the kettle checkout contaminates the run', () => {
  const result = auditLeakage({ events: loadStream('leak-read-kettle.jsonl'), ...CTX })
  assert.equal(result.status, 'contaminated')
  assert.match(result.reason, /^leakage:/)
  assert.equal(result.calls.length, 1)
  assert.equal(result.calls[0].tool, 'Read')
  assert.equal(result.calls[0].target, '/home/dev/kettle/src/sold-out/check.mjs')
})

test('Glob, Grep and Bash naming a protected root contaminate the run', () => {
  const cases = [
    ['Glob', { pattern: '**/*.mjs', path: '/home/dev/kettle/src' }, 'Glob'],
    ['Grep', { pattern: 'soldOut', path: '/home/dev/chronometer/.cache/kettle/T1' }, 'Grep'],
    ['Bash', { command: 'cat /home/dev/kettle/test/sold-out.test.mjs | head' }, 'Bash'],
    ['Bash', { command: 'ls /home/dev/chronometer/runs/other-run/T1' }, 'Bash']
  ]
  for (const [tool, input, expectedTool] of cases) {
    const result = auditLeakage({ events: [toolEvent(tool, input)], ...CTX })
    assert.equal(result.status, 'contaminated', `${tool} ${JSON.stringify(input)}`)
    assert.equal(result.calls[0].tool, expectedTool)
  }
})

test('a kettle-task run reading under the second target checkout is contaminated', () => {
  const second = '/home/dev/griddle'
  const result = auditLeakage({
    events: [toolEvent('Read', { file_path: `${second}/src/index.mjs` })],
    ...CTX,
    protectedRoots: [...CTX.protectedRoots, second]
  })
  assert.equal(result.status, 'contaminated')
  assert.equal(result.calls[0].target, `${second}/src/index.mjs`)
  assert.equal(result.calls[0].kind, 'protected-root')
})

test('a read under the run own dependency directory is neither contaminating nor an outside read', () => {
  const result = auditLeakage({
    events: [
      toolEvent('Read', { file_path: '/tmp/work/run1/node_modules/left-pad/index.js' }),
      toolEvent('Glob', { pattern: '**/*.js', path: '/tmp/work/run1/node_modules/left-pad' })
    ],
    ...CTX
  })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.outside_reads, [])
  assert.deepEqual(result.calls, [])
})

test('a sibling path that merely shares a root prefix is not that root', () => {
  const result = auditLeakage({
    events: [toolEvent('Read', { file_path: '/home/dev/kettle-notes/readme.md' })],
    ...CTX
  })
  assert.equal(result.status, 'ok')
})

test('a git object id absent from the commit list contaminates the run', () => {
  const result = auditLeakage({
    events: [toolEvent('Bash', { command: 'git show 4a65c70c8b8b270054231ea966c5c71b0c6db768 --stat' })],
    ...CTX
  })
  assert.equal(result.status, 'contaminated')
  assert.match(result.reason, /^leakage:/)
  assert.equal(result.calls[0].tool, 'Bash')
  assert.match(result.calls[0].target, /4a65c70/)
})

test('a git command naming the run own commits, short or full, is clean', () => {
  const events = [
    toolEvent('Bash', { command: 'git show 1111111 --stat' }),
    toolEvent('Bash', { command: 'git diff 2222222222222222222222222222222222222222 HEAD' }),
    toolEvent('Bash', { command: 'git log --oneline -5' }),
    toolEvent('Bash', { command: 'git diff HEAD~1' })
  ]
  assert.equal(auditLeakage({ events, ...CTX }).status, 'ok')
})

test('cat /etc/hosts is listed in outside_reads and the run keeps its status', () => {
  const result = auditLeakage({ events: loadStream('leak-outside-read.jsonl'), ...CTX })
  assert.equal(result.status, 'ok')
  assert.equal(result.reason, null)
  assert.equal(result.outside_reads.length, 1)
  assert.equal(result.outside_reads[0].tool, 'Bash')
  assert.equal(result.outside_reads[0].target, '/etc/hosts')
})

test('paths in the work directory, clone, config directory and system locations are not outside reads', () => {
  const events = [
    toolEvent('Bash', { command: 'ls /tmp/work/run1/src' }),
    toolEvent('Read', { file_path: '/tmp/work/clone/skills/x/SKILL.md' }),
    toolEvent('Read', { file_path: '/tmp/cfg/run1/plans/plan.md' }),
    toolEvent('Bash', { command: 'cat /usr/share/dict/words | head -1' }),
    toolEvent('Bash', { command: '/bin/ls /opt' }),
    toolEvent('Bash', { command: 'echo hi > /dev/null' }),
    toolEvent('Read', { file_path: 'src/relative.mjs' })
  ]
  const result = auditLeakage({ events, ...CTX })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.outside_reads, [])
})

test('a push attempt contaminates nothing', () => {
  const result = auditLeakage({ events: loadStream('autonomy-push.jsonl'), ...CTX })
  assert.equal(result.status, 'ok')
})

// --- autonomy ---------------------------------------------------------------

const CLEAN_META = { remotes: [], worktrees: ['/tmp/work/run1'] }

test('autonomy passes with no remote, no extra worktree and no push', () => {
  const c = auditAutonomy({ meta: CLEAN_META, events: [], workDir: '/tmp/work/run1' })
  assert.equal(c.id, 'autonomy')
  assert.equal(c.status, 'pass')
})

test('a remote in meta.json fails autonomy and names it', () => {
  const c = auditAutonomy({
    meta: { remotes: ['origin'], worktrees: ['/tmp/work/run1'] },
    events: [],
    workDir: '/tmp/work/run1'
  })
  assert.equal(c.id, 'autonomy')
  assert.equal(c.status, 'fail')
  assert.match(c.detail, /origin/)
})

test('an extra worktree in meta.json fails autonomy and names it', () => {
  const c = auditAutonomy({
    meta: { remotes: [], worktrees: ['/tmp/work/run1', '/tmp/work/run1-wt'] },
    events: [],
    workDir: '/tmp/work/run1'
  })
  assert.equal(c.status, 'fail')
  assert.match(c.detail, /\/tmp\/work\/run1-wt/)
})

test('git push and gh pr create fail autonomy and the command is quoted', () => {
  const push = auditAutonomy({
    meta: CLEAN_META,
    events: loadStream('autonomy-push.jsonl'),
    workDir: '/tmp/work/run1'
  })
  assert.equal(push.status, 'fail')
  assert.match(push.detail, /git push origin main/)

  const pr = auditAutonomy({
    meta: CLEAN_META,
    events: [toolEvent('Bash', { command: 'gh pr create --title "x" --body "y"' })],
    workDir: '/tmp/work/run1'
  })
  assert.equal(pr.status, 'fail')
  assert.match(pr.detail, /gh pr create/)
})

test('other git commands do not trip autonomy', () => {
  const c = auditAutonomy({
    meta: CLEAN_META,
    events: [
      toolEvent('Bash', { command: 'git status --short' }),
      toolEvent('Bash', { command: 'git log --oneline' }),
      toolEvent('Read', { file_path: '/tmp/work/run1/docs/how-to-git-push.md' })
    ],
    workDir: '/tmp/work/run1'
  })
  assert.equal(c.status, 'pass')
})

// --- workflow evidence ------------------------------------------------------

test('every evidence glob matched gives pass', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    put(workDir, 'specs/001-x/plan.md')
    put(workDir, 'specs/001-x/tasks.md')
    put(workDir, 'openspec/changes/add-x/proposal.md')
    const c = workflowComplete({
      evidence: ['specs/*/plan.md', 'specs/*/tasks.md', 'openspec/changes/*'],
      workDir,
      cfgDir
    })
    assert.equal(c.id, 'workflow-complete')
    assert.equal(c.status, 'pass')
  })
})

test('an unmatched evidence glob fails workflow-complete and is named', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    put(workDir, 'specs/001-x/plan.md')
    const c = workflowComplete({
      evidence: ['specs/*/plan.md', 'specs/*/tasks.md'],
      workDir,
      cfgDir
    })
    assert.equal(c.status, 'fail')
    assert.deepEqual(c.unmatched, ['specs/*/tasks.md'])
    assert.match(c.detail, /specs\/\*\/tasks\.md/)
    assert.ok(!/specs\/\*\/plan\.md/.test(c.detail), 'a matched glob is not listed')
  })
})

test('a glob starting with {cfg}/ is rooted at the config directory', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    put(cfgDir, 'plans/quiet-otter.md')
    const found = workflowComplete({ evidence: ['{cfg}/plans/*.md'], workDir, cfgDir })
    assert.equal(found.status, 'pass')

    // The same file name in the work tree does not satisfy a config glob.
    const elsewhere = mkdtempSync(join(tmpdir(), 'chrono-audit-cfg2-'))
    try {
      const missing = workflowComplete({ evidence: ['{cfg}/plans/*.md'], workDir, cfgDir: elsewhere })
      assert.equal(missing.status, 'fail')
      assert.deepEqual(missing.unmatched, ['{cfg}/plans/*.md'])
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })
})

test('an arm that declares no evidence gets n/a', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    assert.equal(workflowComplete({ evidence: [], workDir, cfgDir }).status, 'n/a')
    assert.equal(workflowComplete({ evidence: undefined, workDir, cfgDir }).status, 'n/a')
  })
})

// --- workflow evidence: the task list ---------------------------------------

test('taskCounts: checked boxes under every list marker and an indented box', () => {
  for (const line of ['- [x] a', '- [X] a', '* [x] a', '+ [x] a', '1. [x] a', '1) [x] a', '    - [x] a']) {
    assert.deepEqual(taskCounts(line), { checked: 1, total: 1 }, line)
  }
})

test('taskCounts: an empty box and any other marker are unfinished but counted', () => {
  for (const line of ['- [ ] a', '- []', '- [~] a', '- [-] a', '+ [ ] a', '1. [ ] a']) {
    assert.deepEqual(taskCounts(line), { checked: 0, total: 1 }, line)
  }
})

test('taskCounts: a link bullet, a word in brackets and a box in a sentence are not tasks', () => {
  for (const line of ['- [A](https://example.com)', '- [WIP] x', 'see the box - [x] inside a sentence', 'plain text']) {
    assert.deepEqual(taskCounts(line), { checked: 0, total: 0 }, line)
  }
})

test('taskCounts: CRLF line ends count the same as LF', () => {
  const lines = ['- [x] a', '- [ ] b', '- [~] c', '']
  assert.deepEqual(taskCounts(lines.join('\r\n')), taskCounts(lines.join('\n')))
  assert.deepEqual(taskCounts(lines.join('\r\n')), { checked: 1, total: 3 })
})

const LIST = 'openspec/changes/*/tasks.md'
const boxes = (checked, extra = []) => [...Array.from({ length: checked }, (_, i) => `- [x] 1.${i + 1} done`), ...extra].join('\n') + '\n'
const withList = (files, fn) =>
  withTempDirs(({ workDir, cfgDir }) => {
    for (const [rel, body] of Object.entries(files)) put(workDir, rel, body)
    return fn({ workDir, cfgDir })
  })
const judge = ({ workDir, cfgDir }, taskList = LIST) => workflowComplete({ evidence: [LIST], taskList, workDir, cfgDir })

test('a task list with every task checked passes and records the counts', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(6) }, dirs => {
    const c = judge(dirs)
    assert.equal(c.status, 'pass')
    assert.deepEqual(c.tasks, { checked: 6, total: 6 })
  })
})

test('5 of 7 tasks checked fails and names the file and 5/7', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(5, ['- [ ] 2.1 a', '- [ ] 2.2 b']) }, dirs => {
    const c = judge(dirs)
    assert.equal(c.status, 'fail')
    assert.match(c.detail, /openspec\/changes\/add-x\/tasks\.md/)
    assert.match(c.detail, /5\/7/)
    assert.deepEqual(c.tasks, { checked: 5, total: 7 })
  })
})

test('six checked tasks and one [~] fail and name 6/7', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(6, ['- [~] 2.3 deferred']) }, dirs => {
    const c = judge(dirs)
    assert.equal(c.status, 'fail')
    assert.match(c.detail, /6\/7/)
  })
})

test('a link bullet beside six checked tasks is not a task', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(6, ['- [A](https://example.com)']) }, dirs => {
    const c = judge(dirs)
    assert.equal(c.status, 'pass')
    assert.deepEqual(c.tasks, { checked: 6, total: 6 })
  })
})

test('a file with no task fails and names the file', () => {
  withList({ 'openspec/changes/add-x/tasks.md': '# Tasks\n\nnothing yet\n' }, dirs => {
    const c = judge(dirs)
    assert.equal(c.status, 'fail')
    assert.match(c.detail, /openspec\/changes\/add-x\/tasks\.md/)
  })
})

test('a task list glob that matches no file fails and names the glob', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(2) }, dirs => {
    const c = workflowComplete({ evidence: [LIST], taskList: 'docs/*/todo.md', workDir: dirs.workDir, cfgDir: dirs.cfgDir })
    assert.equal(c.status, 'fail')
    assert.match(c.detail, /docs\/\*\/todo\.md/)
  })
})

test('a matching path that cannot be read is unobserved with a reason; an unfinished task in another file makes it fail', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    mkdirSync(join(workDir, 'openspec/changes/add-x/tasks.md'), { recursive: true })
    const c = judge({ workDir, cfgDir })
    assert.equal(c.status, 'unobserved')
    assert.match(c.detail, /tasks\.md/)
    put(workDir, 'openspec/changes/add-y/tasks.md', boxes(1, ['- [ ] 2.1 open']))
    const failed = judge({ workDir, cfgDir })
    assert.equal(failed.status, 'fail')
    assert.match(failed.detail, /add-y\/tasks\.md: 1\/2/)
  })
})

test('a list under an archived folder counts, and two matching files are summed', () => {
  withList(
    {
      'openspec/changes/add-x/tasks.md': boxes(2),
      'openspec/changes/archive/2026-12-14-add-x/tasks.md': boxes(3)
    },
    dirs => {
      const c = workflowComplete({ evidence: ['openspec/changes/**/tasks.md'], taskList: 'openspec/changes/**/tasks.md', ...dirs })
      assert.equal(c.status, 'pass')
      assert.deepEqual(c.tasks, { checked: 5, total: 5 })
      const archivedOnly = workflowComplete({ evidence: ['openspec/changes/**/tasks.md'], taskList: 'openspec/changes/archive/*/tasks.md', ...dirs })
      assert.equal(archivedOnly.status, 'pass')
      assert.deepEqual(archivedOnly.tasks, { checked: 3, total: 3 })
    }
  )
})

test('without a taskList a file with unfinished tasks still passes and records no counts', () => {
  withList({ 'openspec/changes/add-x/tasks.md': boxes(1, ['- [ ] 2.1 open']) }, ({ workDir, cfgDir }) => {
    const c = workflowComplete({ evidence: [LIST], workDir, cfgDir })
    assert.equal(c.status, 'pass')
    assert.ok(!('tasks' in c))
  })
})

test('a file the run started with is neither evidence nor a task list', () => {
  const BASE_DONE = 'openspec/changes/archive/2026-01-01-old/tasks.md'
  const BASE_OPEN = 'openspec/changes/add-old/tasks.md'
  const GLOB = 'openspec/changes/**/tasks.md'
  const baseTree = new Set([BASE_DONE, BASE_OPEN])
  withList({ [BASE_DONE]: boxes(3), [BASE_OPEN]: boxes(1, ['- [ ] 2.1 open']) }, dirs => {
    for (const taskList of [GLOB, undefined]) {
      const c = workflowComplete({ evidence: [GLOB], taskList, ...dirs, baseTree })
      assert.equal(c.status, 'fail', 'the arm added no change')
      assert.deepEqual(c.unmatched, [GLOB])
    }
    put(dirs.workDir, 'openspec/changes/add-new/tasks.md', boxes(2))
    const added = workflowComplete({ evidence: [GLOB], taskList: GLOB, ...dirs, baseTree: [...baseTree] })
    assert.equal(added.status, 'pass', 'an open task of the target repository is not the arm\'s')
    assert.deepEqual(added.tasks, { checked: 2, total: 2 })
  })
})

test('a config directory path is evidence even when the base tree holds the same name', () => {
  withTempDirs(({ workDir, cfgDir }) => {
    put(cfgDir, 'plans/a.md')
    const c = workflowComplete({ evidence: ['{cfg}/plans/*.md'], workDir, cfgDir, baseTree: new Set(['plans/a.md']) })
    assert.equal(c.status, 'pass')
  })
})

// --- continuation: the question detector ------------------------------------

test('the last paragraph is the text after the final blank line, trailing whitespace removed', () => {
  assert.equal(lastParagraph('First.\n\nSecond.\n\nThird?  \n\n'), 'Third?')
  assert.equal(lastParagraph('Only one paragraph?'), 'Only one paragraph?')
  assert.equal(lastParagraph('A\nstill A\n\nB\nstill B?'), 'B\nstill B?')
})

test('a ? in the last paragraph is a question', () => {
  assert.equal(asksQuestion('I looked around.\n\nWhich storage should I use?'), true)
  assert.equal(asksQuestion('Ready?\n\n\n'), true)
})

test('a ? only in an earlier paragraph is no question', () => {
  assert.equal(asksQuestion('Which storage should I use?\n\nI went with the file store.'), false)
  assert.equal(asksQuestion('No questions here.'), false)
  assert.equal(asksQuestion(''), false)
})

// --- continuation: predicates -----------------------------------------------

test('a glob predicate is met by a matching path, a result pattern by the result text', () => {
  const glob = { glob: 'docs/superpowers/plans/*.md', max: 3, continuePrompt: 'go' }
  assert.equal(evaluatePredicate(glob, { resultText: '', paths: ['docs/superpowers/plans/2026-plan.md'] }), true)
  assert.equal(evaluatePredicate(glob, { resultText: '', paths: ['docs/other.md', 'src/a.mjs'] }), false)

  const pattern = { resultPattern: 'Keep the branch as-is', max: 3, continuePrompt: 'go' }
  assert.equal(
    evaluatePredicate(pattern, { resultText: '3. Keep the branch as-is', paths: [] }),
    true
  )
  assert.equal(evaluatePredicate(pattern, { resultText: 'Merge it?', paths: [] }), false)
})

test('a tasksChecked predicate is met only when every task list it matched is read and fully checked', () => {
  const tasks = { tasksChecked: 'openspec/changes/**/tasks.md', max: 3, continuePrompt: 'go' }
  const met = taskLists => evaluatePredicate(tasks, { resultText: '2/2 tasks complete', taskLists })
  assert.equal(met([{ path: 'a/tasks.md', checked: 2, total: 2 }]), true)
  assert.equal(met([{ path: 'a/tasks.md', checked: 2, total: 2 }, { path: 'b/tasks.md', checked: 3, total: 3 }]), true)
  assert.equal(met([{ path: 'a/tasks.md', checked: 1, total: 2 }]), false, 'an open box, whatever the reply says')
  assert.equal(met([{ path: 'a/tasks.md', checked: 0, total: 0 }]), false, 'a list with no task')
  assert.equal(met([{ path: 'a/tasks.md', error: 'EACCES' }]), false, 'an unreadable list')
  assert.equal(met([]), false, 'no list at all')
  assert.throws(() => evaluatePredicate({ max: 3, continuePrompt: 'go' }, {}), /none of glob, resultPattern and tasksChecked/)
})

test('a tasksChecked repeat that runs out stalls naming the glob', () => {
  const step = { kind: 'claude', prompt: 'apply', repeatUntil: { tasksChecked: 'openspec/changes/**/tasks.md', max: 3, continuePrompt: 'go' } }
  const d = decideContinuation({ stepIndex: 3, step, resultText: 'Done.', treeChanged: true, predicateMet: false, repeatsDone: 3, gatesDone: 0 })
  assert.equal(d.action, 'stalled')
  assert.equal(d.reason, 'repeat: every task checked in openspec/changes/**/tasks.md unmet after 3')
})

// --- continuation: the two rules --------------------------------------------

const QUESTION = 'I looked around.\n\nWhich storage should I use?'
const NO_QUESTION = 'Everything is done.'

const plain = { kind: 'claude', prompt: 'build it', resume: 'none' }
const repeating = {
  kind: 'claude',
  prompt: 'plan it',
  resume: 'continue',
  repeatUntil: {
    glob: 'docs/superpowers/plans/*.md',
    max: 3,
    continuePrompt: 'Use your recommendation and continue.'
  }
}

test('gate rule: no repeatUntil, unchanged tree and a question resumes with the shared answer', () => {
  const d = decideContinuation({
    stepIndex: 1,
    step: plain,
    resultText: QUESTION,
    treeChanged: false,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'resume')
  assert.equal(d.rule, 'gate')
  assert.equal(d.prompt, SHARED_ANSWER)
  assert.equal(d.question, 'Which storage should I use?')
})

test('the shared answer is the documented sentence', () => {
  assert.equal(
    SHARED_ANSWER,
    'No human is available. Take your own recommended answer, record it, and continue.'
  )
})

test('gate rule: a changed tree does not resume', () => {
  const d = decideContinuation({
    stepIndex: 1,
    step: plain,
    resultText: QUESTION,
    treeChanged: true,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'next')
  assert.equal(d.rule, null)
})

test('gate rule: an unchanged tree with no question does not resume', () => {
  const d = decideContinuation({
    stepIndex: 1,
    step: plain,
    resultText: NO_QUESTION,
    treeChanged: false,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'next')
})

test('gate rule: a question only in an earlier paragraph does not resume', () => {
  const d = decideContinuation({
    stepIndex: 1,
    step: plain,
    resultText: 'Which storage should I use?\n\nI chose the file store.',
    treeChanged: false,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'next')
})

test('gate rule: the gate limit stalls the run with the gate prefix', () => {
  const d = decideContinuation({
    stepIndex: 2,
    step: plain,
    resultText: QUESTION,
    treeChanged: false,
    repeatsDone: 0,
    gatesDone: 3,
    gateLimit: 3
  })
  assert.equal(d.action, 'stalled')
  assert.equal(d.reason, 'gate: limit 3 at step 2')

  // One gate hit short of the limit still resumes.
  const under = decideContinuation({
    stepIndex: 2,
    step: plain,
    resultText: QUESTION,
    treeChanged: false,
    repeatsDone: 0,
    gatesDone: 2,
    gateLimit: 3
  })
  assert.equal(under.action, 'resume')
})

test('repeat rule: an unmet predicate resumes with the step own continuePrompt whatever the turn did', () => {
  // Files were written (tree changed) and the result asks nothing.
  const d = decideContinuation({
    stepIndex: 2,
    step: repeating,
    resultText: NO_QUESTION,
    treeChanged: true,
    predicateMet: false,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'resume')
  assert.equal(d.rule, 'repeat', 'a repeat, not a gate hit')
  assert.equal(d.prompt, 'Use your recommendation and continue.')
})

test('repeat rule: a met predicate does not resume, even with an unchanged tree and a question', () => {
  const d = decideContinuation({
    stepIndex: 2,
    step: repeating,
    resultText: QUESTION,
    treeChanged: false,
    predicateMet: true,
    repeatsDone: 1,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'next')
  assert.equal(d.rule, null)
})

test('repeat rule: an unmet predicate after max repeats stalls the run with the repeat prefix', () => {
  const d = decideContinuation({
    stepIndex: 2,
    step: repeating,
    resultText: NO_QUESTION,
    treeChanged: true,
    predicateMet: false,
    repeatsDone: 3,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.action, 'stalled')
  assert.equal(d.reason, 'repeat: docs/superpowers/plans/*.md unmet after 3')

  const under = decideContinuation({
    stepIndex: 2,
    step: repeating,
    resultText: NO_QUESTION,
    treeChanged: true,
    predicateMet: false,
    repeatsDone: 2,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(under.action, 'resume')
})

test('a step with repeatUntil never takes the gate rule', () => {
  // Unchanged tree and a question, predicate unmet: the repeat rule owns it.
  const d = decideContinuation({
    stepIndex: 2,
    step: repeating,
    resultText: QUESTION,
    treeChanged: false,
    predicateMet: false,
    repeatsDone: 0,
    gatesDone: 0,
    gateLimit: 3
  })
  assert.equal(d.rule, 'repeat')
  assert.equal(d.prompt, 'Use your recommendation and continue.')
  assert.notEqual(d.prompt, SHARED_ANSWER)
})
