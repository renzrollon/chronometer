# Design

## Context

See `proposal.md` for the motivation. What shapes the approach:

- `graders/static.mjs` keeps one whole-tree number per tool. The eslint config matches no TypeScript, and griddle lists no tool.
- The judge prompt says "You see only the code diff" (`judge/rubric.mjs`, `judgeRules`). `parseGroupJudgment` in `lib/judge-prep.mjs` keeps scores and verdicts and drops the prose.
- The report compares hidden pass fraction and cost only (`METRICS` in `bin/report.mjs`) and prints a `pass` column for every criterion id, the measurements included.
- A regrade writes `grades.json` and never the ledger row, and the report reads the row.
- The harness has zero dependencies. The measuring tools are programs on the runner at pinned versions, as `jscpd`, `knip` and `eslint` are today.
- `eval-targets` requires that a stored kettle run regrades to the same numbers.

Checked on 2026-12-18 with the pinned tools in a scratch folder:

- `eslint` 10.12.0 with `eslint-plugin-sonarjs` 4.2.3 and `@typescript-eslint/parser` 8.76.0 reports a cyclomatic value for every function and a cognitive value for every function whose value is above 0. `.ts` parses with no project configuration.
- Each nested function is reported on its own by both rules. This holds for a callback and for an inner declaration, also when the outer function has an `if` or a loop of its own. The callback got the same cognitive value, 6, in both places. The artifact review suspected that the rule folds such a callback into the outer function; at this version it does not.
- The `complexity` rule also reports `Class field initializer` and `Class static block`. For `handler = (x) => ...` in a class it reports two messages: one for the arrow function, placed at the start of the field and so before the arrow, and one for the initializer, placed on the arrow. An arrow or function in an object property is placed at the start of the property in the same way.
- With the setup's command, `npm install --global --prefix <dir>`, and all three packages named, one `typescript` sits beside `eslint` and both packages load it. This held on an empty prefix, with `eslint` already there, with an older `typescript` 5.9.3 already there, and after an install that had not named `typescript`. In that last case each package first held a private copy, and naming `typescript` removed both.
- Checked again on 2026-12-19, for the scenario "Private copies of typescript are replaced", which no test of the suite can confirm because it needs the registry. With a private `typescript` 5.9.3 under the parser and under the plugin, the setup's command with the three packages named removed both copies and left one `typescript` 6.0.3 beside `eslint`, which both load. This held with npm 10.9.3, the npm of the Node 22.20.0 that `setup.sh` installs, and with npm 11.20.0. The setup's whole command for a fresh account, run by that Node and npm, left every tool at its pin.
- `jscpd` 5.4.0 reports each clone with its two files and their first and last lines. `javascript` covers `.js`, `.mjs` and `.cjs`, and `typescript` covers `.ts`, `.mts` and `.cts`. A `.jsx` file is read only when `jsx` is in the list, and a `.tsx` file only with `tsx`.

## What the research supports

The owner asked that the choice of measures rest on published work. Three investigators searched on 2026-12-18. Sources marked (checked) were fetched again by the session that wrote this design; the others were read once, by an investigator.

**Size comes first.**

- In 1,210 merged agent pull requests, the differences between agents in issue counts "largely disappear after normalizing by code churn" (Cynthia, Muttakin, Roy, arXiv 2601.20109, checked).
- Method size predicts later change and bug activity across 785,000 Java methods (Chowdhury, Uddin, Holmes, arXiv 2205.01842).
- Cyclomatic complexity and lines of code are only moderately correlated per method, and strongly once summed per file (Landman et al., ICSME 2014). So a sum of complexity is mostly a measure of size.

**Complexity.**

- Cognitive complexity correlates with the time people need to understand a snippet (r about 0.54, about 24,000 ratings; Muñoz Barón, Wyrich, Wagner, arXiv 2007.12520). The study does not control for size, and nobody has validated the value divided by lines. A later study reports it no better than older measures (Lavazza et al., J. Syst. Softw. 2023; the publisher's page could not be fetched, so this one is unconfirmed).
- Erosion is the one complexity measure shown to separate runs of one model under different instructions: a quality prompt lowered it by 34, 45 and 58 percent on three models (SlopCodeBench, Orlanski et al., arXiv 2603.24755, checked). Its abstract says "up to a third" for erosion and verbosity together, which its own section 3.4 exceeds. It is a share, so size does not drive it. It was measured on whole Python codebases that the model itself had grown over many steps, never on a change of a few hundred lines in code that others wrote.
- 10 and 15 are SonarSource's defaults for cyclomatic and cognitive complexity. 10 is also the cutoff of SlopCodeBench's erosion, which takes it from the Python tool Radon. ESLint's own default for `complexity` is 20. No study sets any of them.

**Duplication.**

- SlopCodeBench counts clone lines in its verbosity measure, which also fell under the quality prompt. For code people write, the harm of clones is disputed and comes mainly from later edits that miss a copy (Juergens et al., arXiv 1701.05472).

**What computed measures cannot show.**

- "static metrics fail to accurately reflect maintainability and even contradict each other", while measures taken by changing the code later agree (MaintainCoder, Wang et al., arXiv 2503.24260, checked).
- Accepted and rejected agent pull requests look alike on complexity, lint issues and security checks (Hasan, Rabbi, Zibran, arXiv 2601.21102).
- Maintainers would not merge about a quarter of the agent patches that pass the tests, and code quality is one of their reasons (METR research note, 2026-03-10, checked).

**Model judges.**

- No study was found that checks a model judge against people on the design of a whole patch. The nearest published design gives three judges the surrounding code and has them grade six dimensions; 91.4 percent of patches passed the tests and 48.9 percent passed every judge (GoodCodeBench, Liu et al., arXiv 2612.07307, checked).
- Judges given the requirements reject correct code more often, and more so when asked to explain and to fix (Jin, Chen, arXiv 2603.00539).
- Comparing candidates works better than scoring one alone, and the order shown changes the answer (CodeJudgeBench, arXiv 2507.10535).
- A shared rubric of concrete items raises agreement between a judge and people (kappa 0.29 free-form, 0.57 with the rubric; Shi et al., arXiv 2511.10865).
- Judges misalign with developers on most code quality criteria and favour longer answers (Mittal et al., arXiv 2603.24586). Models are brittle on coupling when the question is open (Saad et al., arXiv 2511.20933).
- Splitting a judge into one call per dimension gave no gain (Rajan, arXiv 2511.16708).

**What a handful of labels shows.** With six labels that all agree, the exact 95 percent lower bound of the true agreement is 0.025^(1/6) = 0.54. Six labels can show that a judge is unusable. They cannot show that it is good.

## Goals / Non-Goals

**Goals:**

- Numbers per change that a reader can check by hand from the diff, on both targets.
- A judge whose every score has a reason that points at a real line, and whose known weaknesses are counted in the report.
- Three tested quality measures, fixed before `open-tasks` has a row. `three-way` and older phases show them under the label `chosen afterwards`.
- Stored rows and stored judge files still read.

**Non-Goals:**

- A second task on each run's code to measure ease of change. The research names it the best measure of maintainability. It costs model runs and changes what a phase is, so it is the next change.
- A judge from a second model family. The harness calls one CLI.
- Lint issue counts, the maintainability index, Halstead measures, dependency graphs.
- Judging the stored `three-way` runs again (D5).
- Rewriting any ledger row.

## Decisions

Each decision names its row in `decisions.md`.

### 1. The measures, and which three are tested (D4)

Tested against `vibe`, fixed in the `eval-report` delta: **added code lines**, **erosion**, and the **cloned share of added lines**.

- Added code lines replaces the brief's "complexity per added line". Every source above says size drives the rest, so it is measured as a result of its own and never used as a divisor in a tested measure. This also answers the brief's worry that smaller diffs win every total: size is one row that a reader can see, and the other two tested measures are shares.
- Erosion is kept because it is the only complexity measure with evidence of telling apart runs of one model. It is taken over the complexity the run added, see decision 3.
- The cloned share is kept because the published verbosity measure counts clones and because jscpd already found copied helpers in `three-way`. So for `three-way` this measure was chosen with its output in view. The report labels every quality comparison of such a phase `chosen afterwards` (D22). The mark it reads is in the rows: every row written after this change has a quality field, and no earlier row has one.
- Cyclomatic and cognitive complexity are shown beside size (largest value, count above the limit) and are not tested. This is what the owner asked for on both, in the form the evidence allows.
- Judged `design` is not in the tested three. It stays out of the headline under the calibration rule that already stands.

Alternatives: cognitive complexity per added line (no validation, and the ratio hides size); a regression of complexity on size (four runs per task cannot carry one); a lint issue density (the differences vanished with size in the study above).

If erosion turns out to be 0 in every run of a phase, its tests show a difference of 0. No measure is swapped after rows exist.

### 2. The test family (D8)

Each arm against `vibe` on the three measures: nine tests for four arms, with a smallest reachable adjusted p-value of 2/2^9 × 9 = 0.035 at nine tasks. All six pairs would be eighteen tests and 0.070, which can never pass 0.05. Pairs without `vibe` get a difference and an interval. `open-tasks` has five tasks, so every test there prints `underpowered` and the differences and intervals are the result.

### 3. Touched functions and erosion (D13, D18, D21)

One eslint run per tree, with this repository's config and no lookup in the tree. The config holds three rules: the built-in `complexity` at a maximum of 0, `sonarjs/cognitive-complexity` at 0, and one inline rule of the harness. For every file that rule reports each function with its span, the code lines, and for each code line the functions that are innermost around one of its tokens. A line that any part of a token covers is a code line, unless it is blank: the middle lines of a template literal count.

- A function that is the direct value of a method, an accessor, a class field or an object property has the span of that definition, because eslint places the message at its start, which lies before the function.
- Messages that begin with `Class field initializer` or `Class static block` are dropped. They are no functions, and one of them would share the span of a field's arrow function.
- Every other message of either complexity rule belongs to the innermost span that holds its place. In a file the run touched, a message with no span, or two messages of one rule on one span, makes the criterion `unobserved`. Nothing is guessed. A file the run left alone cannot void the measure.
- A function with no cognitive message has cognitive complexity 0. This is safe because a missing plugin fails the eslint run.
- A run touches a function when it adds a code line holding a token whose innermost function it is. Going by tokens and not by lines matters for one-line callbacks: `return rows.map(row => row.id)` touches the callback and the function around it, where a rule on lines would hide the outer one. Removals alone do not count: they rarely add complexity, and a removed line has no place at HEAD.
- A function's code lines include those of functions nested in it. Its cyclomatic value does not, as eslint counts each function alone.

**Erosion over added mass.** SlopCodeBench takes the share over a codebase that the model wrote alone. Here a run edits code that was there. Taken over the whole mass of each touched function, one added line in a function of complexity 25 would give the run nearly all of that mass, and erosion would measure which old function a task leads to. So each touched function counts with its mass at HEAD less its mass at the base, never below 0. For new functions this is the published definition.

- A function's base version is found through unchanged tokens, not through its name, so a rename or a changed signature keeps it and an anonymous callback can have one. The inline rule reports, for each code line, the innermost function of each of its tokens in order. On a line the run left unchanged, the owner at HEAD and the owner at the base are paired token by token. The two functions with the most tokens in common are matched first, and each function is matched once. A line whose tokens differ in number between the trees, because a comment now covers it, is skipped.
- Counting lines by span does not work: an outer function holds every line of its callback and would take the callback's base.
- The unchanged lines come from a second `git diff` with `--ignore-all-space`, used for this match only, so re-indented code keeps its base. Git prints nothing there for a file that changed only in white space, so a file of the plain diff that the second one leaves out maps every line to itself. Which lines were added still comes from the plain diff.
- A prototype on the pinned parser on 2026-12-18 gave the expected masses for a string edited in an outer function and in its callback, a callback that takes in a line of the outer one, a rename, a body wrapped in an `if`, and a helper split off (which is new).
- A function rewritten in place shares at least its closing brace with the old one, so it keeps that base and is charged for the rise only. A one-line function whose line is edited has no unchanged token and is new; its mass is small.
- Alternatives: the whole mass with a count of old functions beside it (the tested number stays wrong); matching by name (callbacks have none).
- A refactoring that lowers complexity earns nothing here. It shows in the largest value and in the count above 10.
- Only erosion needs the base tree, so a base that cannot be measured costs a run its erosion and not its size.

The existing whole-tree `complexity` reads the same eslint output, so each tree is linted once.

The pure parts (touched functions, base versions, erosion, the summary, cloned added lines) go in a new `lib/change-quality.mjs`, so they are tested without a tool.

### 4. Lint packages and their pins (D1, D7)

`graders/eslint.config.mjs` is the one tracked file that names the packages, and only the `eslint` program runs it. No module of the harness imports them. `CLAUDE.md` gains that sentence beside the one for `setup.sh`.

`graders/static-tools.json` gains three keys named after their npm packages: `eslint-plugin-sonarjs` 4.2.3, `@typescript-eslint/parser` 8.76.0 and `typescript` 6.0.3. The first two are the versions the brief measured with. `typescript` 6.0.3 is what both resolved to on 2026-12-18; it is pinned because both accept any version below 6.1.0, so an unpinned one would drift.

- The config resolves the plugin and the parser from the real path of the eslint program (`createRequire`). One helper returns each package's found version; the grader and the doctor both use it.
- `typescript` is checked as the parser loads it and as the plugin loads it. After the setup's command both load the one copy beside `eslint`. On a runner where an earlier install left private copies, the row fails if one is off its pin, and the same command repairs it (checked, see Context).
- The file's keys stay strings, so its readers keep working. `test/operator-guide.test.mjs` walks every key and requires the guide to name each pin, and the same file requires `README.md` and `docs/workflow-test-plan.md` to name every pin the guide names. So all three documents gain the pins in the task that adds the keys.
- `NPM_PACKAGES` gains the three names. The setup's npm step names them when `tool.eslint-packages` fails, and whenever it installs `eslint`: on a fresh account the row is `unobserved`, because there is no `eslint` to look from, and a plan that waited for a failing row would install `eslint` alone. The step counts as the fix of that row, so the plan does not also list the row for a person.

### 5. Duplication (D12)

jscpd runs once on HEAD for both `duplication` and `change-duplication`. Its format list becomes `javascript,jsx,typescript,tsx`, so that every production file type can hold a clone. Kettle has only JavaScript files that `javascript` already covers, so its number stays as it was. jscpd compares within one format, so a copy from a `.ts` file into a `.tsx` file is not found; `docs/code-quality.md` says so. Cloned added lines are the added lines whose line number lies inside a fragment of a reported clone in that file. jscpd keeps its default thresholds and the empty config it has today.

`knip` stays off for griddle: it is the one tool that executes code from the run, and unused exports are not among the measures the research supports.

### 6. The whole-tree criteria stay (D11)

`duplication`, `unused-exports` and `complexity` keep their ids, fields and numbers, so "Kettle results are unchanged" holds and the static table of old reports still renders. The two new criteria stand beside them. One list of measurement ids, exported from one module, is read by the grade command, the summary and the report to print `measured` and to leave pass rates. The stored status stays `pass`, so no row and no tally changes. `artifacts` is on the list as well: it records files and bytes and passes whenever it was observed, which is the fault this list removes.

`test/kettle-unchanged.test.mjs` compares the criteria of two graded runs with a recorded file that is never edited. It goes red twice: its stub `eslint` has no lint packages beside it, and a run now has two more criteria. The file changes in how it calls the harness and not in what it expects: fake package folders beside the stub, and a comparison limited to the criterion ids the recorded file holds.

### 7. The row and old runs (D17)

`gradeFields` in `bin/run.mjs` copies the measures into a new `quality` field of the row, keyed by the two criterion ids. Each entry holds the values, or `{ status: 'unobserved', reason }`. A run that was not graded gets both entries with the reason in its `grading` field, so a missing field means one thing only: the row was written before this change.

For a criterion that the row holds no values for, the report and the summary read it from the run's `grades.json`, and nothing else from that file. This covers a run graded on a runner without the packages and regraded later. One function resolves the source for both readers. The driver's part is stated in the `eval-report` delta, as the scope split already is.

### 8. The judge sees the task, with guards (D9)

The judge gets `task-brief.md`, `task-contract.md` and the original files, because without them it called failing runs mergeable. The study above says this can make a judge reject correct code. The guards:

- The prompt says the task files are context and that scores are for the quality of the code.
- Completeness has its own place, the unmet list, and no score. A run counts as flagged when either order lists a claim, so the figure shows the judge at its worst.
- Reasons are short and no fix is asked for.
- The report counts how often the judge claims an unmet requirement on a run that passed every hidden test, and how many of those quotes are not in the task.

`judgeRules` drops "You see only the code diff" and gains the two rules on the task files and on completeness. Every call that reads files gets the time limit of a group call, 45 minutes, which `--timeout-minutes` still replaces; today an absolute call has 15, set for one turn. The limit stays at 45 for a call with more files, since more turns are allowed only to look things up. Two standing rules change with it: the one that says a diff stands in an untrusted-diff block now names the diffs, the task files and the originals as untrusted, and the one that says to judge "from the diff and the repository conventions alone" no longer says so.

**Originals (D20).** They come from the task's snapshot and not from the grading base, because `lib/scaffold.mjs` writes the arm's own text into `CLAUDE.md` before the grading base is taken. Only source files get one, tests included. That keeps out the instruction file, whose workflow sections no prompt may quote, and lock files, which cost turns and help no score. The instruction file leaves the judged diff as well: a run that adds a line at its end would show the arm's own text as context, and the scrub takes out names and not sentences. Stored diffs are not changed; the strip runs when the judge prepares a call.

`callJudge` writes files under `original/` after checking each path, and every file passes the scrub and the blindness check. The absolute call becomes a file call, so a run judged alone has the same context. The turn bound of a file call is 60, plus one for each file in the call, and at most 200. The prompt says that the originals are for looking up. A call that reaches the bound is `unobserved` like any other call without an answer, and the operator's next run of the command asks again, as it does today.

### 9. The design dimension (D10)

A sixth brief, `judge/dimensions/design.md`, written here as six checks. It overlaps `architecture`, which already asks about pattern fitness, needless abstraction and coupling. It is added because the owner asked for SOLID and patterns twice and because concrete checks are what the rubric study supports. The report does not treat the two as independent evidence, and `docs/code-quality.md` says so. `loadBriefs` accepts a brief that begins with a "written for this harness" line as well as a provenance line.

### 10. Reasons, the unmet list and their checks (D15, D19)

The group and absolute blocks gain `reasons` (dimension, then label, then text, file and line) and `unmet` (label, then a list of quote and why). They are stored in the group's entry beside its scores, by label. The judge reuses a stored group answer from the file of one run and then writes the files of all its runs, so reasons kept per run would be lost on the second run of the command. The same entry therefore stands in the file of every run of the group. A reader takes from it only the label of the run whose file it reads: the summary prints that run's reasons and claims, and the report counts each reason and claim once. Parsing follows the rule the scores have: one bad entry is absent with why and voids nothing else. Two mechanical checks cost nothing and catch an invented citation: the anchor check against the run's diff, and the quote check against the scrubbed task files.

The judge reads `A.diff` with a tool that numbers the lines of that file. Asked for the line at HEAD, it would have to add up hunk offsets, and the check would measure its arithmetic. So it cites the line it sees, and the harness maps it to the place in the code with the very text it wrote to the file. A removed line can be cited this way too. The judge names the file as well, so that a made-up number is caught when it falls in another file. A reason about something that is missing has no line and is counted apart.

Alternative: write the HEAD line number into each line of the diff file. The judge would then see two numbers on every line.

### 11. Schema 2 (D2, D3, D16)

The judge keeps its model, its two orders and its blindness rules. `JUDGE_SCHEMA` becomes `chronometer.judge/2`, and readers accept 1 and 2. A schema 1 file is moved to `judge.1.json` before a new one is written, so the old and the new judgment of one run can be laid side by side. A name that is taken is never overwritten, and a dry run moves nothing. The schema constants and the reader move to a new `lib/judge-file.mjs`, which the judge, the report and the summary import. An answer in a schema 1 file is never reused, because it answered another prompt. The report builds its judged tables from one schema per phase.

### 12. Calibration (D6)

`calibrate` adds the count and the exact lower bound to each figure. A column now also needs a lower bound of at least 0.6 to count as calibrated. Agreement of 0.8 alone let one agreeing label open the headline. The bound is a rule on evidence and not a fixed number: 8 pass when all agree, 12 with one miss, 16 with two. What is counted is what the figure rests on: labelled pairs for a winner column, labelled runs for a score column and the verdict. A label line holds one pair and two runs, so 4 lines can open a score column, and a winner column needs 8.

No labels exist today, so no stored column changes its status.

### 13. Limits (D14)

An original file over 256 KiB is named and not written. The judge reads files with a tool, so a large file costs only if the judge opens it, and the turn bound caps that. There is no cap on the number of files.

## Risks / Trade-offs

- [A base version is matched wrongly, so a run is charged for old complexity or let off] → The match uses only unchanged tokens and is tested on a nested callback, a rename, a re-indented body and a split. The report shows how many functions above 10 were above it before.
- [A run renames a file or moves a function to another file, and its old complexity counts as added] → Accepted. The diff is read without renames, as every other grader reads it, so the added code lines rise as well. `docs/code-quality.md` says so.
- [A change touches few functions, so one run's erosion jumps between 0 and a large share] → The table shows the count of touched functions beside it, and the tests work on task means.
- [A run that did less adds fewer lines and looks better on size] → The fixed note says so, and the hidden result stands in the same report.
- [Erosion was never tested on changes this small] → Stated in `docs/code-quality.md`. A measure that never varies shows as a difference of 0.
- [Showing the task pulls quality scores toward correctness] → The unmet list is apart, and the report counts the judge's claims on runs that passed.
- [`design` and `architecture` move together] → Stated, and both stay out of the headline until labelled.
- [The judge reads more, so it costs more] → A dry run prints the calls. The first paid call shows the cost before a phase is judged.
- [A runner set up earlier lacks the packages] → The doctor row fails with the command, and the setup installs them.
- [Griddle's source reaches the judge as original files] → Its diffs already do. The scrub and the blindness check cover the new files.

## Migration Plan

1. Land this change. On the runner, run the setup again: it installs the three packages.
2. To get numbers for `three-way`: bring the stored runs to a checkout and run `node bin/grade.mjs phase three-way`, then the report. This costs nothing. Its quality comparisons carry the label `chosen afterwards`.
3. `three-way` is not judged again (D5). Its judged tables stay as they are, from schema 1 files.

Rollback is a revert. Rows written meanwhile keep a `quality` field that an older report ignores. An older report reads a run with a schema 2 judge file as not judged, so move each `judge.1.json` back over its `judge.json` where the earlier judgment is wanted.

## Open Questions

None. D1, D5 and D6 were resolved with the session's recommendations, on the owner's instruction of 2026-12-18.
