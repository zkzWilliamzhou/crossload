# Crossload Glossary
- **Entry** — A resolvable module file inside a package that is the subject of verification.
- **Condition** — One execution environment: ESM, CJS, Worker or no-DOM.
- **Verdict** — The pass/fail result for one Entry under one Condition, with code and duration.
- **Matrix** — The ordered set of Verdicts for an Entry.
- **Child** — An isolated Node process that performs one import and reports a single JSON line.
- **Report** — The human or JSON rendering of a Matrix.
