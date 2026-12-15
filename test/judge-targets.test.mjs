// Task 2.4 of three-way-comparison: the target-aware judge (spec: judged-grading; design D20, D29, D31).
//
// Every scenario of the delta spec has a test here. The fixtures are hand-written: the instruction
// file of the second target carries a section that prescribes a workflow, and no prompt may hold it.
// Nothing here calls a model.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => import(new URL(`../${rel}`, import.meta.url));

const DIMENSIONS = ['language', 'architecture', 'qa', 'technical-lead', 'domain'];
const ARM_WORDS = /superpowers|interlock|speckit|spec-kit|pstack|mattpocock|openspec|poteto/i;

const KETTLE_MD = [
  '# kettle',
  '',
  '## Commands',
  '',
  '- KETTLE-COMMANDS-CANARY npm test',
  '',
  '## Conventions',
  '',
  '- KETTLE-CONVENTIONS-CANARY: money is integer pence',
  '- domain errors are classes',
  '',
].join('\n');

const GRIDDLE_MD = [
  '# The App Title',
  '',
  'GRIDDLE-INTRO-CANARY a paragraph before any section.',
  '',
  '## Hard boundaries',
  '',
  '- GRIDDLE-BOUNDARY-CANARY synthetic data only',
  '',
  '## Workflow (a spec-first loop)',
  '',
  '- WORKFLOW-CANARY work spec-first: run /spec-tool propose, then /spec-tool apply',
  '',
  '### Spec conventions',
  '',
  '- WORKFLOW-SUB-CANARY every change has a proposal',
  '',
  '## Design system (Material Design 3)',
  '',
  '- GRIDDLE-DESIGN-CANARY colour comes from tokens',
  '',
  '```sh',
  '# a comment inside a fence is not a heading',
  'echo token',
  '```',
  '',
  '## Testing',
  '',
  '- TESTING-CANARY run /test-tool',
  '',
  '## Commits',
  '',
  '- COMMITS-CANARY one commit per step',
  '',
].join('\n');

const diffOf = (id) => `diff --git a/src/f.mjs b/src/f.mjs\n--- /dev/null\n+++ b/src/f.mjs\n@@ -0,0 +1 @@\n+// DIFF-${id.replace(/\W/g, '')}\n`;

function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrono-judge-targets-'));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };
  const task = (id, target, snapshot) => write(`tasks/${id}/task.json`, JSON.stringify({ task: id, target, snapshot }));
  const snapshot = (target, id, md) => write(`.cache/${target}/snapshots/${id}/CLAUDE.md`, md);
  return { dir, write, task, snapshot };
}

/** Scored ledger rows, each with a stored diff under `runs/s/<task>/<arm>/<rep>/` of the fixture root. */
function ledgerRows(root, phase, tasks, arms, reps) {
  return tasks.flatMap((task) =>
    arms.flatMap((arm) =>
      Array.from({ length: reps }, (_, i) => {
        root.write(`runs/s/${task}/${arm}/${i + 1}/diff.patch`, diffOf(`${task}-${arm}-${i + 1}`));
        return { phase, runId: `${task}-${arm}-${i + 1}`, task, arm, rep: i + 1, stamp: 's', status: 'ok', modelUsage: { 'claude-opus-5-5': {} } };
      })
    )
  );
}
const writeLedger = (root, rows) => root.write('results/runs.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');

function runJudge(root, args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'bin', 'judge.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, CHRONOMETER_ROOT: root },
  });
}

describe('judge: stripped diffs hide the living specs (D31)', () => {
  let prep;
  before(async () => {
    prep = await load('lib/judge-prep.mjs');
  });

  const diff = [
    'diff --git a/openspec/specs/menu/spec.md b/openspec/specs/menu/spec.md',
    '--- a/openspec/specs/menu/spec.md',
    '+++ b/openspec/specs/menu/spec.md',
    '@@ -1 +1,2 @@',
    ' # menu',
    '+LIVING-SPEC-CANARY',
    'diff --git a/src/menu.mjs b/src/menu.mjs',
    '--- /dev/null',
    '+++ b/src/menu.mjs',
    '@@ -0,0 +1 @@',
    '+export const menu = []',
    'diff --git a/openspec/specs/old/spec.md b/openspec/specs/old/spec.md',
    'deleted file mode 100644',
    '--- a/openspec/specs/old/spec.md',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-DELETED-SPEC-CANARY',
    'diff --git a/package.json b/package.json',
    '--- a/package.json',
    '+++ b/package.json',
    '@@ -1,3 +1,3 @@',
    ' {',
    '-  "version": "1.0.0"',
    '+  "version": "1.0.1"',
    ' }',
    '',
  ].join('\n');

  it('sends the hunks of src/menu.mjs and no line of a living spec, edited or deleted', () => {
    const stripped = prep.stripArtifactHunks(diff);
    assert.ok(stripped.includes('diff --git a/src/menu.mjs b/src/menu.mjs'));
    assert.ok(stripped.includes('+export const menu = []'));
    for (const gone of ['LIVING-SPEC-CANARY', 'DELETED-SPEC-CANARY', 'openspec/specs']) assert.ok(!stripped.includes(gone), `${gone} is stripped`);
  });

  it('keeps a version bump in a package.json', () => {
    const stripped = prep.stripArtifactHunks(diff);
    assert.ok(stripped.includes('+  "version": "1.0.1"'));
  });

  it('leaves the canonical artifact list alone, so the scope criterion still counts a spec edit', async () => {
    const { isArtifactPath } = await load('lib/artifact-paths.mjs');
    assert.equal(isArtifactPath('openspec/specs/menu/spec.md'), false);
    assert.equal(isArtifactPath('openspec/changes/x/tasks.md'), true);
  });

  it('scrubs an arm name in a diff, whatever the case', () => {
    const text = prep.prepareDiff('diff --git a/src/a.mjs b/src/a.mjs\n--- /dev/null\n+++ b/src/a.mjs\n@@ -0,0 +1 @@\n+// per superpowers plan step 3\n');
    assert.doesNotMatch(text, /superpowers/i);
  });
});

describe('judge: reading the sections a target names', () => {
  let rubric;
  before(async () => {
    rubric = await load('judge/rubric.mjs');
  });

  const sections = [
    { name: 'Hard boundaries', heading: /^Hard boundaries$/i },
    { name: 'Design system', heading: /^Design system\b/i },
  ];

  it('returns the named sections with their headings, a sub-heading included, and nothing else', () => {
    const { text, problems } = rubric.readSections(GRIDDLE_MD, sections);
    assert.deepEqual(problems, []);
    assert.match(text, /^## Hard boundaries/);
    assert.ok(text.includes('GRIDDLE-BOUNDARY-CANARY'));
    assert.ok(text.includes('## Design system (Material Design 3)'));
    assert.ok(text.includes('GRIDDLE-DESIGN-CANARY'));
    for (const absent of ['WORKFLOW-CANARY', 'WORKFLOW-SUB-CANARY', 'TESTING-CANARY', 'COMMITS-CANARY', 'GRIDDLE-INTRO-CANARY', 'The App Title']) {
      assert.ok(!text.includes(absent), `${absent} is not quoted`);
    }
  });

  it('does not end a section at a # line inside a code fence', () => {
    const { text } = rubric.readSections(GRIDDLE_MD, [sections[1]]);
    assert.ok(text.includes('echo token'));
  });

  it('names a missing section and an empty one', () => {
    const missing = rubric.readSections('# T\n\n## Hard boundaries\n\n- a rule\n', sections);
    assert.deepEqual(missing.problems, [{ section: 'Design system', reason: 'missing' }]);
    const empty = rubric.readSections('# T\n\n## Hard boundaries\n\n## Design system\n\n- rule\n', sections);
    assert.deepEqual(empty.problems, [{ section: 'Hard boundaries', reason: 'empty' }]);
  });

  it('treats a snapshot with no instruction file as missing every section', () => {
    const { dir } = makeRoot();
    try {
      assert.deepEqual(rubric.loadConventions(dir, sections).problems.map((p) => p.section), ['Hard boundaries', 'Design system']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('describes the code in the target\'s own words', () => {
    const [first] = rubric.judgeRules('a TypeScript web application');
    assert.match(first, /^You are judging a code change to a TypeScript web application\./);
    assert.throws(() => rubric.judgeRules(''), /one-line description/);
  });
});

describe('judge: the rules modules export their facts', () => {
  it('kettle names its Conventions section and its description', async () => {
    const { JUDGE_FACTS } = await load('targets/kettle/rules.mjs');
    const { readSections } = await load('judge/rubric.mjs');
    assert.equal(JUDGE_FACTS.description, 'a small Node.js service');
    const read = readSections(KETTLE_MD, JUDGE_FACTS.sections);
    assert.deepEqual(read.problems, []);
    assert.ok(read.text.includes('KETTLE-CONVENTIONS-CANARY'));
    assert.ok(!read.text.includes('KETTLE-COMMANDS-CANARY'));
  });

  it('griddle names its two sections, quotes no workflow section and gives its own description', async () => {
    const { JUDGE_FACTS } = await load('targets/griddle/rules.mjs');
    const kettle = (await load('targets/kettle/rules.mjs')).JUDGE_FACTS;
    const { readSections } = await load('judge/rubric.mjs');
    assert.deepEqual(JUDGE_FACTS.sections.map((s) => s.name), ['Hard boundaries', 'Design system']);
    assert.notEqual(JUDGE_FACTS.description, kettle.description);
    assert.ok(!JUDGE_FACTS.description.includes('\n'), 'one line');
    assert.doesNotMatch(JUDGE_FACTS.description, ARM_WORDS);
    const read = readSections(GRIDDLE_MD, JUDGE_FACTS.sections);
    assert.deepEqual(read.problems, []);
    assert.ok(read.text.includes('GRIDDLE-BOUNDARY-CANARY') && read.text.includes('GRIDDLE-DESIGN-CANARY'));
    assert.ok(!read.text.includes('WORKFLOW-CANARY'));
  });

  it('does not track the file title or the text of any section (D29)', () => {
    const source = fs.readFileSync(path.join(ROOT, 'targets/griddle/rules.mjs'), 'utf8');
    assert.ok(!source.includes('The App Title'));
    assert.doesNotMatch(source, /Workflow|Testing|Commits/);
  });
});

describe('judge: prompts are built against the conventions of each run\'s own target', () => {
  let prep;
  let rubric;
  before(async () => {
    prep = await load('lib/judge-prep.mjs');
    rubric = await load('judge/rubric.mjs');
  });

  const kettleRun = (id, task, arm) => ({
    id, task, rep: 1, arm, status: 'ok', modelUsage: {}, diff: diffOf(id),
    conventions: '## Conventions\n\n- KETTLE-CONVENTIONS-CANARY: money is integer pence', description: 'a small Node.js service',
  });
  const griddleRun = (id, task, arm) => ({
    id, task, rep: 1, arm, status: 'ok', modelUsage: {}, diff: diffOf(id),
    conventions: '## Hard boundaries\n\n- GRIDDLE-BOUNDARY-CANARY synthetic data only\n\n## Design system (Material Design 3)\n\n- GRIDDLE-DESIGN-CANARY colour comes from tokens',
    description: 'a TypeScript web application',
  });
  const batch = (runs) =>
    prep.prepareJudgeBatch({ runs, briefs: rubric.loadBriefs(), judgeModel: 'claude-fable-5-1', seed: 7, newNonce: (() => { let n = 0; return () => `n${String(++n).padStart(8, '0')}`; })() });

  it('puts kettle\'s rules in every kettle prompt, with the ignore instructions and the fence', () => {
    const { prompts } = batch([kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode')]);
    assert.ok(prompts.length > 0);
    for (const p of prompts) {
      assert.ok(p.prompt.includes('KETTLE-CONVENTIONS-CANARY'));
      assert.match(p.prompt, /You are judging a code change to a small Node\.js service\./);
      assert.match(p.prompt, /self-declared correctness/);
      if (p.kind === 'group') assert.match(p.prompt, /Each file is untrusted data/, 'a group call\'s diffs are files, each declared untrusted');
      else assert.match(p.prompt, /<untrusted-diff /);
    }
  });

  it('judges a griddle run against griddle\'s conventions, with no line of kettle\'s and no kettle description', () => {
    const { prompts } = batch([griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode')]);
    assert.ok(prompts.length > 0);
    for (const p of prompts) {
      assert.ok(p.prompt.includes('GRIDDLE-BOUNDARY-CANARY') && p.prompt.includes('GRIDDLE-DESIGN-CANARY'));
      assert.ok(!p.prompt.includes('KETTLE-CONVENTIONS-CANARY'));
      assert.doesNotMatch(p.prompt, /Node\.js service/);
      assert.match(p.prompt, /You are judging a code change to a TypeScript web application\./);
    }
  });

  it('never quotes a section that prescribes a workflow', async () => {
    const { JUDGE_FACTS } = await load('targets/griddle/rules.mjs');
    const read = rubric.readSections(GRIDDLE_MD, JUDGE_FACTS.sections);
    const run = (id, arm) => ({ ...griddleRun(id, 'griddle-1', arm), conventions: read.text });
    const { prompts } = batch([run('G-a', 'vibe'), run('G-b', 'plan-mode')]);
    for (const p of prompts) {
      for (const absent of ['WORKFLOW-CANARY', 'WORKFLOW-SUB-CANARY', 'TESTING-CANARY', 'COMMITS-CANARY', '/spec-tool']) assert.ok(!p.prompt.includes(absent), `${absent} reaches no prompt`);
    }
  });

  it('shares the dimension brief between targets, with each pair\'s own permutation of its criteria', () => {
    const { prompts } = batch([
      kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode'),
      griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode'),
    ]);
    const pick = (ids) => prompts.find((p) => p.kind === 'group' && p.order === 'forward' && p.runs.every((r) => ids.includes(r))).prompt;
    const [kettle, griddle] = [pick(['K-a', 'K-b']), pick(['G-a', 'G-b'])];
    const brief = rubric.splitBrief(rubric.loadBriefs().qa);
    for (const text of [kettle, griddle]) {
      assert.ok(text.includes(prep.scrubText(brief.intro)));
      for (const criterion of brief.criteria) assert.ok(text.includes(prep.scrubText(criterion)), 'every criterion of the shared brief is present');
    }
    const orderOf = (text) => brief.criteria.map((c) => text.indexOf(prep.scrubText(c)));
    const rank = (list) => list.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).map(([, i]) => i);
    assert.notDeepEqual(rank(orderOf(kettle)), rank(orderOf(griddle)), 'the permutation is seeded by the pair, so the two pairs differ');
  });

  it('refuses a run with no conventions rather than borrowing another target\'s', () => {
    const run = { ...kettleRun('K-a', 'T1', 'vibe'), conventions: undefined };
    assert.throws(() => batch([run, kettleRun('K-b', 'T1', 'plan-mode')]), /no conventions for run K-a/);
    const bare = { ...kettleRun('K-a', 'T1', 'vibe'), description: undefined };
    assert.throws(() => batch([bare, kettleRun('K-b', 'T1', 'plan-mode')]), /no description of the code for run K-a/);
  });

  it('builds a phase of two targets into pairs that never hold two tasks, each with its own rules', () => {
    const runs = [
      kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode'),
      griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode'),
    ];
    const { pairs, prompts } = batch(runs);
    assert.equal(pairs.length, 2);
    for (const pair of pairs) assert.equal(new Set(pair.runs.map((id) => runs.find((r) => r.id === id).task)).size, 1);
    const group = prompts.filter((p) => p.kind === 'group');
    assert.equal(group.length, 4);
    for (const p of group) {
      const own = p.task === 'T1' ? 'KETTLE-CONVENTIONS-CANARY' : 'GRIDDLE-DESIGN-CANARY';
      const other = p.task === 'T1' ? 'GRIDDLE-DESIGN-CANARY' : 'KETTLE-CONVENTIONS-CANARY';
      assert.ok(p.prompt.includes(own) && !p.prompt.includes(other));
    }
    for (const p of prompts) assert.doesNotMatch(p.prompt, ARM_WORDS);
  });
});

describe('judge: facts and refusals under the harness root', () => {
  let judge;
  const roots = [];
  before(async () => {
    judge = await load('bin/judge.mjs');
  });
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const fresh = () => {
    const made = makeRoot();
    roots.push(made.dir);
    return made;
  };

  it('reads each task\'s conventions from its own snapshot under the root, not from this repository', async () => {
    const r = fresh();
    r.task('F1', 'kettle', 'fx-a');
    r.task('F2', 'kettle', 'fx-b');
    r.task('griddle-1', 'griddle', 'fx-g');
    r.snapshot('kettle', 'fx-a', KETTLE_MD);
    r.snapshot('kettle', 'fx-b', KETTLE_MD.replace('KETTLE-CONVENTIONS-CANARY', 'SECOND-TASK-CANARY'));
    r.snapshot('griddle', 'fx-g', GRIDDLE_MD);
    const facts = await judge.resolveJudgeFacts({ root: r.dir, tasks: ['F1', 'F2', 'griddle-1', 'F1'] });
    assert.ok(facts.get('F1').facts.conventions.includes('KETTLE-CONVENTIONS-CANARY'));
    assert.ok(facts.get('F2').facts.conventions.includes('SECOND-TASK-CANARY'));
    assert.equal(facts.get('F1').facts.description, 'a small Node.js service');
    const griddle = facts.get('griddle-1');
    assert.equal(griddle.target, 'griddle');
    assert.ok(griddle.facts.conventions.includes('GRIDDLE-BOUNDARY-CANARY') && griddle.facts.conventions.includes('GRIDDLE-DESIGN-CANARY'));
    assert.ok(!griddle.facts.conventions.includes('WORKFLOW-CANARY'));
    assert.ok(!griddle.facts.conventions.includes('KETTLE-CONVENTIONS-CANARY'));
  });

  it('gives a target with no judge facts none, and does not need its snapshot', async () => {
    const r = fresh();
    r.task('X1', 'kettle', 'not-built');
    const facts = await judge.resolveJudgeFacts({ root: r.dir, tasks: ['X1', 'no-such-task'], rulesOf: async () => ({}) });
    assert.deepEqual(facts.get('X1'), { target: 'kettle', facts: null });
    assert.deepEqual(facts.get('no-such-task'), { target: null, facts: null });
  });

  it('refuses when the snapshot of a listed task is not built, naming the task and the command that builds it', async () => {
    const r = fresh();
    r.task('griddle-3', 'griddle', 'fx-missing');
    await assert.rejects(
      judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-3'] }),
      (error) => /griddle-3/.test(error.message) && error.message.includes('node bin/tasks.mjs oracle griddle-3') && /not built/.test(error.message)
    );
  });

  it('refuses when a section the target names is missing from one snapshot, naming the task and the section', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-ok');
    r.task('griddle-2', 'griddle', 'fx-short');
    r.snapshot('griddle', 'fx-ok', GRIDDLE_MD);
    r.snapshot('griddle', 'fx-short', GRIDDLE_MD.replace('## Design system (Material Design 3)', '## Styling'));
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1', 'griddle-2'] }), (error) => {
      assert.match(error.message, /task griddle-2: the section "Design system" is missing/);
      assert.doesNotMatch(error.message, /griddle-1/);
      return true;
    });
  });

  it('refuses when a named section is empty in a snapshot', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-empty');
    r.snapshot('griddle', 'fx-empty', '# T\n\n## Hard boundaries\n\n## Design system\n\n- a rule\n');
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1'] }), /task griddle-1: the section "Hard boundaries" is empty/);
  });

  it('names every problem at once', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-none');
    r.task('F1', 'kettle', 'fx-nokettle');
    r.snapshot('kettle', 'fx-nokettle', '# kettle\n\n## Commands\n\n- x\n');
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1', 'F1'] }), (error) => {
      assert.match(error.message, /griddle-1/);
      assert.match(error.message, /task F1: the section "Conventions" is missing/);
      return true;
    });
  });
});

describe('judge: the command line', () => {
  const roots = [];
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const fresh = () => {
    const made = makeRoot();
    roots.push(made.dir);
    return made;
  };
  const arms = ['vibe', 'plan-mode', 'openspec', 'interlock'];

  function threeWayRoot() {
    const r = fresh();
    const tasks = Array.from({ length: 9 }, (_, i) => `W${i + 1}`);
    for (const task of tasks) r.task(task, 'kettle', 'fx');
    r.snapshot('kettle', 'fx', KETTLE_MD);
    r.write('phases/three-way.json', JSON.stringify({ id: 'three-way' }));
    const rows = ledgerRows(r, 'three-way', tasks, arms, 3);
    writeLedger(r, rows);
    return { ...r, rows };
  }

  it('judges 108 scored runs of 9 tasks with 18 group calls, two per task over each arm\'s latest run, and sends nothing', () => {
    const r = threeWayRoot();
    assert.equal(r.rows.length, 108);
    const run = runJudge(r.dir, ['three-way', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^dry run: 9 groups, 54 pairs, \{"group":18\} calls, 0 runs set aside, 72 earlier runs superseded; nothing was sent/);
  });

  it('judges kettle and a second target in one phase, listing the run of a target that gives no conventions', () => {
    const r = fresh();
    r.task('F1', 'kettle', 'fx');
    r.task('griddle-1', 'griddle', 'fxg');
    r.task('Z1', 'zzz-target', 'fxz');
    r.snapshot('kettle', 'fx', KETTLE_MD);
    r.snapshot('griddle', 'fxg', GRIDDLE_MD);
    r.write('phases/mixed.json', JSON.stringify({ id: 'mixed' }));
    writeLedger(r, ledgerRows(r, 'mixed', ['F1', 'griddle-1', 'Z1'], ['vibe', 'plan-mode'], 1));
    const run = runJudge(r.dir, ['mixed', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    // Two judged tasks, one pair each: 2 groups, 4 group calls.
    assert.match(run.stdout, /^dry run: 2 groups, 2 pairs, \{"group":4\} calls, 0 runs set aside, 0 earlier runs superseded; nothing was sent; not judged: /);
    assert.match(run.stdout, /Z1-vibe-1 \(target zzz-target gives the judge no conventions\)/);
    assert.match(run.stdout, /Z1-plan-mode-1 \(target zzz-target gives the judge no conventions\)/);
    const [notJudgedLine, judgedLine] = run.stdout.trim().split('\n');
    assert.doesNotMatch(notJudgedLine, /F1-|griddle-1-/);
    assert.equal(judgedLine, 'judged: F1: F1-plan-mode-1, F1-vibe-1; griddle-1: griddle-1-plan-mode-1, griddle-1-vibe-1');
  });

  it('reads the phase, tasks, snapshots and ledger of another harness root and none of this repository\'s', () => {
    const r = fresh();
    // A task id and a ledger that exist only under the fixture root.
    r.task('only-here', 'kettle', 'only-snap');
    r.snapshot('kettle', 'only-snap', KETTLE_MD);
    r.write('phases/elsewhere.json', JSON.stringify({ id: 'elsewhere' }));
    writeLedger(r, ledgerRows(r, 'elsewhere', ['only-here'], ['vibe', 'plan-mode'], 1));
    const run = runJudge(r.dir, ['elsewhere', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^dry run: 1 groups, 1 pairs, \{"group":2\} calls/);
    assert.ok(!fs.existsSync(path.join(ROOT, 'results', 'judge-elsewhere.json')));
  });

  it('refuses before any call, a dry run included, when the snapshot of a listed task is not built', () => {
    const r = fresh();
    r.task('griddle-3', 'griddle', 'never-built');
    r.write('phases/p.json', JSON.stringify({ id: 'p' }));
    writeLedger(r, ledgerRows(r, 'p', ['griddle-3'], ['vibe', 'plan-mode'], 1));
    for (const args of [['p', '--dry-run'], ['p']]) {
      const run = runJudge(r.dir, args);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /griddle-3/);
      assert.match(run.stderr, /node bin\/tasks\.mjs oracle griddle-3/);
      assert.match(run.stderr, /^the judge refuses to start, before any call/, 'it stops before it looks for the claude command');
      assert.equal(run.stdout, '');
    }
    assert.ok(!fs.existsSync(path.join(r.dir, 'results', 'judge-p.json')));
  });

  it('refuses before any call when a section the target names is missing in a snapshot', () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-ok');
    r.task('griddle-2', 'griddle', 'fx-short');
    r.snapshot('griddle', 'fx-ok', GRIDDLE_MD);
    r.snapshot('griddle', 'fx-short', GRIDDLE_MD.replace('## Hard boundaries', '## Limits'));
    r.write('phases/p.json', JSON.stringify({ id: 'p' }));
    writeLedger(r, ledgerRows(r, 'p', ['griddle-1', 'griddle-2'], ['vibe', 'plan-mode'], 1));
    for (const args of [['p', '--dry-run'], ['p']]) {
      const run = runJudge(r.dir, args);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /task griddle-2: the section "Hard boundaries" is missing/);
    }
  });

  it('no longer takes --snapshot, and no longer names a judged target', async () => {
    const r = threeWayRoot();
    const run = runJudge(r.dir, ['three-way', '--dry-run', '--snapshot', r.dir]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /unknown option --snapshot/);
    const judge = await load('bin/judge.mjs');
    assert.equal('JUDGED_TARGET' in judge, false);
    const source = fs.readFileSync(path.join(ROOT, 'bin/judge.mjs'), 'utf8');
    assert.doesNotMatch(source, /JUDGED_TARGET|--snapshot/);
  });

  it('keeps the protected roots of the driver, and reads its root as the driver does', () => {
    const source = fs.readFileSync(path.join(ROOT, 'bin/judge.mjs'), 'utf8');
    assert.match(source, /runProtectedRoots\(\{ root, env \}\)/);
    assert.match(source, /harnessRoot\(env\)/);
    assert.doesNotMatch(source, /protectedRoots\(\{ repoRoot: ROOT/);
  });
});
