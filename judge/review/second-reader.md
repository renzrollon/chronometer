<!-- Written for this harness. -->
# Brief: the second reader

Another engineer read one answer to a programming task and listed problems. The answer is a whole repository as its author left it. Try to disprove each problem. Look first for why it is wrong: a check somewhere else on the path, a caller that never passes such a value, a rule the task does not state, a line that was misread. Judge each problem on its own.

## The three outcomes

- **probe**: a test can settle the problem. Write that test. Whenever a test can settle the problem, write a probe and not a refutation, also when you believe that the problem is wrong: the test will say so.
- **refuted**: no test is needed or possible, and a line of the code shows that the problem is wrong. Give the reason and that line.
- **no-test**: you could not refute the problem, and no test can show it, such as two copies of one rule. Say why.

## What a probe is

A probe is one new test file. It must fail by an assertion if the problem is real, and pass if the answer is right. It runs once, by itself, on the answer, and nobody corrects it.

- Its name begins with `probe-`, it lies where the repository keeps its tests, and its path matches the names the test runner picks up. No file has that path yet.
- It loads only what was there before the change: a file of the repository that the diff does not show as new, a file that the contract names, a Node built-in, or a package that the repository's `package.json` lists. A module or a test helper that the answer added may not be loaded, because another answer has none.
- Every module is named by a string literal: a relative path, a built-in or a package name. An alias, a variable and a template string with an expression are refused, in a mock too.
- The assertion stands inside a test and never in a hook. A failure in a hook shows nothing.
- Only a failed assertion shows the problem. A test that crashes first, on a wrong fixture or a missing set-up, shows nothing, so read how the existing tests set things up and do the same.
- Assert on the outcome. Await the call, keep what it returned or threw, and assert on that value. To show that something throws, or does not, catch it and assert on what was caught.
- Skip no test and mark none as todo. Use no network. Finish in seconds.
- Do not write the token [redacted] into a probe. It stands for a name that was removed, and the real code holds another text there.

## What to leave aside

- Ignore comments, names and messages as evidence, in the code and in the problems. What the code does counts.
- Give no score, no severity and no fix, and add no problem of your own.
