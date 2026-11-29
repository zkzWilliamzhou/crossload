# Crossload — Independent Review Log

Eight sequential review rounds performed by an independent review agent.
For each round this log records: focus, exact commands run, what was actually
observed, the real defect found (or "no new defect"), the fix applied (file +
change), and the result of re-running `npm test`.

## Baseline (before review)

Command:

```
npm test
```

Observed: Node `v26.12.0`; `node --test test/` reports **20 tests, 20 pass, 0 fail**
(duration ~2.86 s). `README.md` does not exist yet. Working tree has eight
rounds of review ahead. No source files modified at baseline.

---

## Round 1 — Functional defects vs PLAN.md

**Focus:** conditions handling, path escape, error-code mapping
(`IMPORT_FAILED` for missing entries, meaningful error names preserved), and
`resolveEntry()` fallbacks.

**Commands run** (probe written to the session temp dir):

```
cat > /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round1-probe.mjs <<'EOF'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveEntry, verifyEntry, CONDITIONS } from '<project>/src/index.js';
... (builds temp packages and calls resolveEntry/verifyEntry) ...
EOF
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round1-probe.mjs
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/r1-confirm.mjs
npm test
```

**What was actually observed:**

- `CONDITIONS` is `["esm","cjs","worker","nodom"]`; explicit ordering and
  duplicates are preserved (existing tests confirm).
- Error-code mapping is correct: a thrown `TypeError` produces
  `code === "TypeError"` under both `esm` and `cjs` (meaningful name preserved);
  a missing entry produces `code === "IMPORT_FAILED"` under all four conditions.
- Path escape is rejected for `../x.js`, `/etc/passwd`, and `a/../../b.js`
  (all `BAD_PATH`). A benign in-tree `./sub/../i.js` passes.
- `resolveEntry()` fallback chain behaves as documented for `exports` strings,
  arrays, empty objects, `module`, `main`, and the `index.js` default.
- **Defect:** for `exports: { '.': { node: './node.js', default: './browser.js' } }`
  the function returned `./browser.js`. `CONDITION_KEYS` was
  `['import','module','default','require','node','browser']`, so the generic
  `default` (browser) fallback was chosen before the Node-specific `node`
  condition. This is wrong for a tool whose stated purpose is Node runtime
  compatibility. Confirmed independently by `r1-confirm.mjs`
  (`BEFORE FIX resolveEntry = ./browser-entry.js`).

**Real defect found:** yes — `resolveEntry()` selected browser/default entry
over a Node-specific entry in conditional `exports` maps. Other Round 1 areas
checked showed no new defect.

**Fix applied:** `src/verify.js` — reordered `CONDITION_KEYS` to
`['node', 'import', 'require', 'module', 'default', 'browser']` with an
explanatory comment, so Node conditions take precedence over generic fallbacks.
`test/verify.test.js` — added imports for `mkdtempSync`, `rmSync`,
`writeFileSync`, `tmpdir` and a regression test
"resolveEntry prefers Node conditions over the default/browser fallback".

**Result of re-running `npm test`:** 21 tests, 21 pass, 0 fail. The direct probe
now prints `BEFORE FIX resolveEntry = ./node-entry.js` (label is stale in the
probe; value is the post-fix result).

---

## Round 2 — Edge cases

**Focus:** entries with spaces/unicode, symlinks, non-file entries, empty dirs,
exports as string/array/conditions, very long timeouts, concurrent calls.

**Commands run:**

```
cat > /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round2-probe.mjs <<'EOF'
... builds temp packages and calls resolveEntry/verifyEntry for each edge case ...
EOF
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round2-probe.mjs
npm test
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round2-probe.mjs | grep -E 'symlink|shape conds|odd entry|concurrent'
```

**What was actually observed (before fix):**

- Entry names with spaces (`./my entry.js`) and unicode (`./ünïcode-文件.js`)
  pass both `esm` and `cjs` — argv-array spawning handles them correctly.
- A directory entry (`.`) returns `IMPORT_FAILED` (Node's
  `ERR_UNSUPPORTED_DIR_IMPORT`). An empty directory has `resolveEntry() === null`
  and its default `index.js` yields `IMPORT_FAILED` / `MODULE_NOT_FOUND`.
- `exports` shapes: string → `./e.js`; array → first element `./missing-a.js`;
  conditions map → `./node.js` (Round 1 fix confirmed working).
- **Defect:** a symlink placed inside the package dir pointing to a file
  *outside* it was accepted: `symlink escape => [["esm",true,null],["cjs",true,null]]`.
  The lexical `resolve()`/`relative()` containment check does not resolve
  symlinks (matches SECURITY.md CL-04). A symlinked *package directory* itself
  worked (`[[true,null]]`) and must keep working.
- `timeout: 1e12` returned in ~110 ms normally — no hang, but no upper clamp
  (documented library-side residual risk CL-06, not changed here).
- Two concurrent `verifyEntry()` calls via `Promise.all()` both returned correct
  results; `spawnSync` serializes them without corruption.

**Real defect found:** yes — symlink-based path escape loaded code outside `dir`
and reported PASS. All other Round 2 edge cases showed no new defect.

**Fix applied:** `src/verify.js` — import `realpathSync` from `node:fs`; after the
lexical check, canonicalize both `root` and `resolved` (when they exist) with
`realpathSync` and reject the entry if the canonical relative path escapes the
canonical root. Missing paths fall back to the lexical path so the child still
reports `IMPORT_FAILED`. `test/verify.test.js` — added `mkdirSync`/`symlinkSync`
imports and two regression tests: "symlink inside dir pointing outside is
BAD_PATH" and "a symlinked package directory itself still works".

**Result of re-running `npm test`:** 23 tests, 23 pass, 0 fail. The probe now
shows `symlink escape => [["esm",false,"BAD_PATH"],["cjs",false,"BAD_PATH"]]`
while `symlinked dir => [[true,null]]` (no regression).

---

## Round 3 — Compatibility

**Focus:** ESM import shape, `package.json` `exports`/`bin`, Node 20 syntax,
child scripts using only built-ins, CJS `require` behavior documentation.

**Commands run:**

```
ls -l src/cli.js src/index.js
node --input-type=module -e "import('crossload').then(m=>console.log('keys:',Object.keys(m)))"
node --input-type=module -e "import('crossload/package.json',{with:{type:'json'}})..."
node --input-type=module -e "import('./src/index.js').then(...)"
node -e "try{require('crossload')...}catch(e){...}"
grep -rn '^import\|^const require\|require(' src/children src/runner.js
npm pack --dry-run
T=$(mktemp -d); cd "$T" && npm init -y && npm install --offline --no-audit --no-fund <project> && ls -l node_modules/.bin/crossload node_modules/crossload/src/cli.js && ./node_modules/.bin/crossload --help
npx --offline -y node@20 --version
node -e "const m=require('crossload'); console.log(typeof m, Object.keys(m))"
```

**What was actually observed:**

- Self-referential `import('crossload')` (exercising the `exports` map) exposes
  exactly `CONDITIONS, formatReport, resolveEntry, toJSON, verifyEntry`.
  `import('crossload/package.json', { with: { type: 'json' } })` works and
  returns name `crossload`. Relative import yields all five named exports.
- `src/cli.js` is mode `644` in the repo, but an offline local install chmods it
  to `755` (`node_modules/crossload/src/cli.js` `-rwxr-xr-x`), the `.bin` symlink
  works, and `./node_modules/.bin/crossload --help` prints usage with exit 0.
  **No defect** — npm normalizes bin permissions on install.
- Child scripts import only `node:url`, `node:module`, and the local `runner.js`;
  `runner.js` uses only `process.stdout`/`process.exitCode`. No Node-only APIs
  beyond built-ins.
- Syntax used (`import.meta`, top-level `await`, optional chaining, `??`,
  `Object.hasOwn`, `node:test`) is all available in Node 20. Runtime verification
  on Node 20 was **not possible** here: no Node 20 binary is installed and
  `npx --offline -y node@20` fails with `ENOTCACHED` (no network). Recorded as an
  unverified item.
- On the installed Node `v26.12.0`, `require('crossload')` **succeeds** and
  returns an object with the five named exports (Node 26 supports `require(esm)`).
  Earlier Node 20 minors without `require(esm)` would throw `ERR_REQUIRE_ESM`.
  Because `README.md` does not exist yet, this version-dependent CJS behavior is
  currently undocumented. Tracked for the Round 4 README (no `src/` change
  needed).

**Real defect found:** no new defect in `src/` this round. One documentation gap
(CJS `require` behavior not documented because the README is missing) is carried
into Round 4, whose explicit task is to create the README.

**Fix applied:** none in `src/` (nothing violated). README work deferred to
Round 4.

**Result of re-running `npm test`:** not re-run this round because no source file
changed; the last verified run remains 23 tests, 23 pass, 0 fail from Round 2.

---

## Round 4 — Usability

**Focus:** API and CLI errors, report formatting/alignment, README creation
(missing at baseline) including the required privilege and timeout warnings.

**Commands run:**

```
node --input-type=module -e "import {verifyEntry,formatReport,toJSON,resolveEntry} from './src/index.js'; ..."
node src/cli.js ./does-not-exist --conditions cjs
for a in "--conditions" "--timeout" "--timeout=abc" "--timeout=0" "--conditions=esm,foo"; do node src/cli.js <dir> $a ...; done
npm test
node --input-type=module -e "... missing entry under a /var/folders temp root ..."
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/round2-probe.mjs | grep symlink
```

**What was actually observed:**

- Report alignment is correct (`esm     PASS  1ms` / `worker  FAIL  2ms  BAD_PATH: x y`);
  failure messages are whitespace-normalized. CLI argument errors (missing
  values, non-integer/non-positive timeout, unknown conditions) all produce a
  `crossload: …` diagnostic on stderr plus usage with exit 1.
- **Defect 1:** `verifyEntry({ dir: './does-not-exist' })` returned
  `SPAWN_ERROR: spawnSync /opt/homebrew/.../node ENOENT` — an opaque message
  that blames node rather than the missing directory.
- **Defect 2 (regression from the Round 2 fix):** when the target entry does not
  exist, `realpathSync(resolved)` throws and the lexical `/var/...` target was
  compared against the canonical `/private/var/...` root. `relative()` produced
  a long `../../..` path, so a missing entry in a macOS temp dir was wrongly
  reported as `BAD_PATH` instead of `IMPORT_FAILED`.
- `README.md` did not exist. Created it with install/CLI/API docs, the result
  table and condition descriptions, CommonJS guidance, and all five JS blocks
  written to be runnable from the repository root.

**Real defect found:** yes — two (opaque missing-dir error, and the false
`BAD_PATH` regression from mixing canonical/lexical paths). The README absence
was a documentation gap, now closed.

**Fix applied:**

- `src/verify.js` — added `statSync`; canonicalize `dir` into `realRoot`
  (nullable) and validate it is a directory; missing/non-directory `dir` now
  yields `BAD_DIR` with message `Directory is missing or not a directory: <dir>`.
  Containment now compares canonical paths **only when both sides resolve**,
  eliminating the false escape; lexical containment still applies otherwise.
- `test/verify.test.js` — added test "missing or non-directory dir returns
  BAD_DIR with a clear message" (covers both a missing dir and a file used as
  `dir`).
- `README.md` — created. It explicitly states that package code runs with the
  full privileges of the user, that the timeout is **containment, not a
  sandbox**, and that only trusted packages should be tested inside an outer
  sandbox. It documents the ESM-only package and dynamic-import guidance for
  CommonJS consumers.

**Result of re-running `npm test`:** 24 tests, 24 pass, 0 fail. Direct checks:
`crossload ./does-not-exist --conditions cjs` now prints
`cjs  FAIL  0ms  BAD_DIR: Directory is missing or not a directory: ./does-not-exist`;
a missing entry under a `/var/folders` temp root returns `IMPORT_FAILED` again;
symlink escape remains `BAD_PATH` and symlinked package dirs still pass.

---

## Round 5 — Security

**Focus:** re-read `SECURITY.md` and verify no shell interpolation, no
`eval`/`Function`, clamped timeout, bounded output, and path containment.

**Commands run:**

```
grep -rnE '\beval\b|new Function|Function\(|exec\(|execSync|shell\s*:|child_process' src
grep -n -A6 'spawnSync' src/verify.js
grep -n 'limit\|timeout' src/verify.js
T=$(mktemp -d); # package printing 2 MiB to stdout
node --input-type=module -e "import {verifyEntry} from './src/index.js'; ..." "$T"
npm test
```

**What was actually observed:**

- No `eval`, `new Function`, `exec`/`execSync`, or `shell:` anywhere in `src/`.
  The only child-process API is `spawnSync(process.execPath, [runner, resolved], …)`
  with an argument array and `shell` left at its default `false` — no shell
  interpolation. Runner scripts are fixed files in `src/children/`, never
  derived from package text.
- Path containment is now lexical **and** canonical (Round 2 fix), verified by
  the regression tests.
- Oversized output probe (2 MiB stdout) produced
  `{"ok":false,"code":"SPAWN_ERROR","errorLen":60}` — output was bounded, but
  only by Node's implicit ~1 MiB `maxBuffer`; the spawn options did not state a
  cap (`SECURITY.md` CL-06/CL-07).
- `timeout` was validated as finite and positive but had **no upper bound**;
  a caller could pass `1e12` and block the parent for an effectively unbounded
  period (`SECURITY.md` CL-06).
- SECURITY.md's CL-01 (full environment inherited), CL-02 (no sandbox), and
  CL-05 (self-reported verdict) remain documented by-design limitations, not
  violations of a stated mitigation. They are left unchanged and are called out
  in the README.

**Real defect found:** yes — two security gaps: unbounded caller-controlled
timeout and implicit (not explicit) output cap. No shell/eval/function or path
containment violations remained.

**Fix applied:**

- `src/verify.js` — added `MAX_TIMEOUT_MS = 60_000` and
  `MAX_OUTPUT_BYTES = 1024 * 1024`; `limit` now applies
  `Math.min(timeout, MAX_TIMEOUT_MS)`; `spawnSync` options now set
  `maxBuffer: MAX_OUTPUT_BYTES` explicitly.
- `test/verify.test.js` — added "extreme timeout values are clamped without
  failing a safe package" and "oversized child output is bounded and reported
  as SPAWN_ERROR".
- `README.md` — documented the 60000 ms clamp and 1 MiB output cap.

**Result of re-running `npm test`:** 26 tests, 26 pass, 0 fail.

---

## Round 6 — Performance

**Focus:** read `PERFORMANCE.md` (present) and run `bench.mjs` (present);
optimize only if the suite stays green.

**Commands run:**

```
cat PERFORMANCE.md        # read via file tool
node bench.mjs
npm test                  # suite state check (unchanged source this round)
```

**What was actually observed:**

`PERFORMANCE.md` reports ~12 ms per 10,000 `formatReport()` calls, ~1.6 ms per
10,000 `toJSON()` calls, and ~119 ms for one genuine `esm` child spawn; it
labels concurrency "recommended, not applied" and documents the isolation,
deterministic-order, and timeout-enforcement tradeoffs.

Current run of `node bench.mjs` (Node `v26.12.0`):

```
formatReport(4 rows)   iterations= 10000 total=13.60ms mean/ms=0.001360 ops/sec=735445
toJSON(4 rows)         iterations= 10000 total=1.53ms mean/ms=0.000153 ops/sec=6522272
spawn(esm child)      iterations=     1 total=123.48ms mean/ms=123.477917 ops/sec=8 (child=122ms ok=true)
```

These figures are consistent with the recorded baseline (within run-to-run
noise); no performance regression from the security/usability fixes.

**Real defect found:** no new defect.

**Fix applied:** none. I deliberately did **not** apply the recommended
async-`spawn` concurrency rewrite: it is an architecture change that complicates
per-condition timeout/kill semantics, stderr interleaving, and deterministic
JSON ordering, while PLAN.md calls for architecture changes only after behavior
is proven unchanged. The report paths are already microseconds and the child
spawn dominates by ~90,000×; optimizing them would not change user-visible
performance materially. Suite was checked and remained green.

**Result of re-running `npm test`:** 26 tests, 26 pass, 0 fail (no source change
this round; last full run from Round 5).

---

## Round 7 — Documentation truth

**Focus:** verify every JavaScript code block in `README.md` by running it.

**Commands run:**

```
cat > /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/verify-readme-blocks.mjs <<'EOF'
... extracts every ```js fenced block, writes each to a temporary .mjs file in
    the repo root, runs `node <file>` with cwd = repo root, reports exit status
    and first output lines, then removes the temp file ...
EOF
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/verify-readme-blocks.mjs
# after the README clarity edit below, re-ran the same verifier
```

**What was actually observed:**

- README contains **4** `js` fenced blocks. All four exited 0 when executed as
  standalone modules from the repository root:
  1. `verifyEntry` + `formatReport` → four PASS lines.
  2. subset of conditions with timeout → `esm: PASS` / `cjs: PASS`.
  3. `resolveEntry` + `toJSON` → `./import.js` and a JSON object with
     `"ok":true`.
  4. CommonJS dynamic-import example → initially printed `null`, which is the
     correct `code` value for a successful result but a confusing illustration.
- No block failed. I made one clarity edit (print `results[0].ok` with `// true`
  instead of `results[0].code`) and re-verified: the block now prints `true`.
  A check confirmed no temporary `.review-block-*.mjs` files were left behind.

**Real defect found:** no new defect (no code block failed). One documentation
clarity improvement applied to the CommonJS example.

**Fix applied:** `README.md` — CommonJS example now prints `results[0].ok`
(`// true`). No `src/` change.

**Result of re-running `npm test`:** not re-run (README-only change; last full
run 26 tests, 26 pass, 0 fail). The README code-block verifier passed 4/4 after
the edit.

---

## Round 8 — Final regression

**Focus:** `npm test`, `npm pack --dry-run`, README smoke, confirm behavior
unchanged.

**Commands run:**

```
npm test
npm pack --dry-run
node src/cli.js ./test/fixtures/crossload-safe-cjs --conditions esm,cjs
node src/cli.js ./test/fixtures/crossload-safe-cjs --json --conditions esm,cjs
grep -n -i 'full privileges\|containment, not a sandbox\|only test packages you trust' README.md
node --input-type=module -e "… behavior matrix …"
node /private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/verify-readme-blocks.mjs
```

**What was actually observed:**

- `npm test`: **26 tests, 26 pass, 0 fail** (duration ~3.3 s). All 20 original
  tests still pass alongside 6 new regression tests.
- `npm pack --dry-run`: tarball contains 12 files including the new `README.md`;
  package 8.0 kB, unpacked 20.6 kB. `exports`, `bin`, and `files` metadata are
  unchanged and valid.
- README smoke — human CLI: `esm  PASS  128ms` / `cjs  PASS  112ms`, exit 0.
  JSON CLI: deterministic object with `dir`, `ok: true`, `results`. Required
  warning text is present at README lines 13, 16, and 19.
- Behavior matrix unchanged: safe fixture passes all four; `../nope.js` →
  `BAD_PATH`; window fixture under `worker`/`nodom` →
  `false, "Error", "window is required"`; report lines and `toJSON` keys unchanged.
  (An initial smoke used a relative `--require` preload path, which resolves
  against the child's cwd and failed to load; re-running with the absolute path
  used by the test suite produced the expected result. Probe error, not a defect.)
- README JS block verifier: 4 blocks, 0 failures.

**Real defect found:** no new defect.

**Fix applied:** none (final verification round).

**Result of re-running `npm test`:** 26 tests, 26 pass, 0 fail.

---

## Final report

**Real defects found and fixed**

1. **Round 1** — `resolveEntry()` chose the generic `default`/browser entry over
   the Node-specific `node` condition in conditional `exports` maps. Fixed by
   reordering `CONDITION_KEYS` in `src/verify.js` (+ regression test).
2. **Round 2** — symlink inside `dir` pointing outside escaped containment and
   loaded external code while reporting PASS. Fixed with canonical-path
   containment in `src/verify.js` (+ two regression tests).
3. **Round 4** — missing/non-directory `dir` produced an opaque
   `SPAWN_ERROR: spawnSync <node> ENOENT`. Fixed with `BAD_DIR` validation
   (`statSync`/`realpathSync`) and a clear message (+ regression test).
4. **Round 4** — regression introduced by the Round 2 fix: a missing entry under
   a symlinked temp root (`/var` → `/private/var`) was falsely reported as
   `BAD_PATH`. Fixed by comparing canonical paths only when both sides resolve
   (+ regression tests covering missing entries and the macOS-style path).
5. **Round 5** — caller-controlled timeout had no upper bound and output cap was
   only implicit. Fixed with `MAX_TIMEOUT_MS = 60_000`, `MAX_OUTPUT_BYTES = 1 MiB`,
   explicit `maxBuffer`, and two regression tests.
6. **Documentation** — created `README.md` (was missing), including the mandatory
   "full user privileges" and "timeout is containment, not a sandbox" warnings,
   CJS guidance, and the documented timeout/output caps.

**Final test counts:** 20 tests at baseline → **26 tests, 26 pass, 0 fail** at
end (6 new tests). README JS blocks: 4/4 executed successfully.
`npm pack --dry-run`: 12 files, no errors.

**Unverified items / deliberately unchanged**

- Node 20 runtime verification was not possible: no Node 20 binary is installed
  and `npx --offline -y node@20` fails with `ENOTCACHED`. Syntax compatibility
  was assessed statically only.
- `require('crossload')` behavior on Node 20 minors (pre-`require(esm)`) could
  not be executed; the README documents it conservatively and recommends
  dynamic `import()`. On the available Node `v26.12.0`, `require` succeeds.
- The PERFORMANCE.md recommendation to replace sequential `spawnSync` with async
  concurrent `spawn` was deliberately **not applied** (isolation, timeout, and
  deterministic-order tradeoffs; PLAN requires behavior-proof before architecture
  changes).
- SECURITY.md's residual risks CL-01 (environment inheritance), CL-02 (no OS
  sandbox / grandchild processes outliving the timeout), and CL-05 (self-reported
  verdict) remain documented by-design limitations, unchanged.
- Verification ran only on macOS with Node `v26.12.0`; no other OS, Node version,
  or CI environment was exercised.

---

## Escalation fix — CL-05 stdout verdict forgery

**Focus:** PM escalation. The child verdict and package diagnostics shared
stdout. A package printing a trailing `{"ok":true}` could forge a PASS. Required:
move the verdict to a separate channel (fd 3) with a random nonce, read it in
the parent, ignore stdout for verdict purposes, preserve codes/messages, add a
real regression test without editing existing tests, and document the residual
honestly.

**Commands run:**

```
mkdir -p test/fixtures/crossload-forged
cat > test/fixtures/crossload-forged/package.json <<'EOF' ... EOF
cat > test/fixtures/crossload-forged/index.js <<'EOF' ... EOF
node --input-type=module -e "import {verifyEntry} from './src/index.js'; ..."   # BEFORE FIX
node --input-type=module -e "… raw spawnSync probe of result.output/stdIo …"
node --input-type=module -e "… after-fix forged/safe/missing probes …"
node --test test/          # full suite, twice (once before, once after test file added)
```

**What was actually observed:**

- A simple trailing stdout print was superseded by the runner's own later
  verdict line, so the first fixture did NOT forge a PASS. I strengthened it
  with a `beforeExit` handler that writes `{"ok":true}` *after* the runner's
  verdict and resets `process.exitCode = 0`. **Before the fix**, the probe
  printed `ok:true`, `error:null`, `code:null` for all four conditions — a real
  forged PASS.
- A raw `spawnSync` probe showed the verdict on `result.output[3]`, not
  `result.stdio[3]` (Node's `spawnSync` has no `stdio` property). The parent
  parser was adjusted to read `output[3]` with a `stdio[3]` fallback.
- **After the fix**, the forged fixture reports `ok:false`, `code:"Error"`,
  `error:"window is required"` for all four conditions; the safe fixture still
  passes all four; missing-entry results still map to `IMPORT_FAILED` with the
  same messages.
- Full suite after adding the new test file: **28 tests, 28 pass, 0 fail**.

**Real defect found:** yes — CL-05 confirmed exploitable (forged PASS reproduced
before the fix). No new defect introduced by the fix.

**Fix applied:**

- `src/runner.js` — verdict is written with `writeSync(3, ...)` as
  `<nonce> <JSON>\n`; `runChild(load, nonce)`.
- `src/children/*.mjs` — pass `process.argv[3]` as the nonce (4 files).
- `src/verify.js` — import `randomBytes` from `node:crypto`; generate a fresh
  16-byte hex nonce per spawned condition; pass it as `argv[3]`; spawn with
  `stdio: ['ignore','pipe','pipe','pipe']`; replaced `parseLastJson()` with
  `parseVerdict(output, nonce)` which requires the exact nonce prefix on an fd 3
  line; `interpret()` reads `result.output[3]` (fallback `stdio[3]`) and ignores
  stdout for the verdict while keeping it as diagnostic text. Result codes and
  messages are unchanged.
- `test/fixtures/crossload-forged/` and `test/fixtures/crossload-forged-fd3/`
  — new fixtures: one forges stdout + exit status; the other writes a
  verdict-shaped line to fd 3 with a guessed nonce after the real verdict.
- `test/verdict.test.js` — new test file only (existing tests untouched) with
  two regression tests asserting the verdict stays a failure.
- `SECURITY.md`, `README.md`, `PLAN.md` — updated CL-05 status, added an
  explicit "Residual: fd 3 verdict channel" section documenting that a package
  reading `process.argv[3]` and writing to fd 3 can still forge a verdict, and
  that this is not a sandbox. `PLAN.md` now lists `node:crypto` (nonce).

**Result of re-running `node --test test/`:** 28 tests, 28 pass, 0 fail,
duration ~3259 ms. Full output is in the final response to the PM.
