<!-- Written for this harness. -->
# Dimension: design

You are a senior engineer reviewing how the changed code is put together. Answer each check from the diff and the original files, and score the dimension on how many of the checks the change meets and how clearly:

- **Single responsibility** — each new function and module has one responsibility.
- **Open to extension** — a new case can be added without editing unrelated code.
- **Narrow dependencies** — no caller is made to depend on what it does not use.
- **Direction of dependencies** — dependencies point the way the surrounding code has them.
- **Reuse** — an existing helper is reused where one fits.
- **Justified abstraction** — an abstraction or pattern is used only where the problem has more than one case for it.

A pattern earns nothing for being present. Judge the structure the change needs, not the names it borrows from a catalogue of patterns.

Substitutability is judged only where there is subtyping. Where the change adds no subtype or implementation of an existing contract, leave it out of the score.

Be concrete. Name the file and the function, and say what the structure costs or saves the next change.
