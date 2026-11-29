# Crossload — Security Review

## Scope

Reviewed for version 0.1.0 (`package.json`): `src/index.js`, `src/verify.js`, `src/runner.js`, `src/children/esm.mjs`, `src/children/cjs.mjs`, `src/children/worker.mjs`, `src/children/nodom.mjs`, `src/report.js`, `src/cli.js`, and `PLAN.md`. ESM only, Node >= 20, zero runtime dependencies. Not reviewed: tests, README.

The library resolves an npm package entry point and actually imports/requires it in separate Node child processes under four conditions (`esm`, `cjs`, `worker`, `nodom`), reporting pass/fail with duration. The CLI is `crossload <dir> [entry] [--json] [--conditions ...] [--timeout ms]`.

## Threat model

**Trusted:** the caller choosing `dir`/`entry` and the code of the package being tested.

**Untrusted:** the package under test (it is arbitrary third-party code that will be imported), its `package.json` (`exports`, `module`, `main`), and its runtime output. The parent process environment and filesystem are the assets at risk.

**Attacker goals considered:** read parent secrets from the child environment; escape the target directory via entry resolution or symlinks; fake a PASS verdict; exhaust memory/CPU with many spawns or unbounded metadata; inject misleading/control-character text into reports.

**What this library does NOT protect against:**

- `PLAN.md:19` states it directly: executing third-party code is inherently risky and **timeouts are containment, not a sandbox**. Treat every tested package as trusted code.
- The child is a normal Node process. It retains `process`, `require`/`createRequire`, filesystem, network, and subprocess access; it can spawn grandchildren that outlive the parent's timeout. No OS sandbox, seccomp, user/namespace isolation, or network denial is used.
- `nodom` and `worker` only delete a handful of globals (`nodom.mjs:4-6`, `worker.mjs:4-7`) and install a no-op `postMessage`; they are compatibility simulations, **not** isolation.
- The PASS/FAIL verdict is delivered on a dedicated fd 3 pipe, authenticated by a per-child random nonce; it is not an integrity or trust signal. A package that deliberately reads the nonce from `process.argv[3]` and writes a matching line to fd 3 can still forge a verdict — see "Residual: fd 3 verdict channel" below. This is **not** a sandbox.
- `spawnSync` uses an explicit 1 MiB `maxBuffer` (`verify.js`), inherited by all pipes including fd 3.

## Findings

| ID | Severity | Location | Risk | Mitigation status |
|---|---|---|---|---|
| CL-01 | High | `src/verify.js:117-122` (env at 119) | The child receives `env: { ...process.env, ...env }` — every parent environment variable (API tokens, credentials, CI secrets) is visible to third-party package code. A caller may override individual keys through `env`, but there is no allowlist or clean-environment option. | **Unmitigated** |
| CL-02 | High | `src/verify.js:117`; `src/children/*.mjs` | Arbitrary package code is imported/required by design. There is no sandbox: the child can read/write files, open sockets, spawn processes, and persist beyond the timeout. The `worker`/`nodom` globals deletions do not restrict Node capabilities. | **Partial** — separate process plus `timeout` (`verify.js:121`); not isolation. |
| CL-03 | Medium | `src/verify.js:36-49,11-34` | `resolveEntry()` wraps only `readFileSync`/`JSON.parse` in `try/catch` (38-42); `pickTarget()` recurses without a depth cap and walks every object key (11-34). A deeply nested or very broad `exports` map causes stack overflow or CPU exhaustion. | **Unmitigated** |
| CL-04 | Medium | `src/verify.js:99-106,112-113` | The containment check is lexical only: `resolve()`/`relative()` do not resolve symlinks. A symlink inside `dir` pointing outside passes `rel.startsWith('..')` and loads code from outside the directory. | **Partial** — `..` and absolute escapes are rejected as `BAD_PATH` (106,112-113); symlink escape is not addressed. |
| CL-05 | Medium | `src/verify.js` `parseVerdict()`/`interpret()`; `src/runner.js` | The verdict used to trust the last stdout line containing an `ok` property. Package code could print `{"ok":true}` (e.g. from a `beforeExit` handler) and reset the exit status, yielding a forged PASS. | **Mitigated** — the verdict now travels on fd 3 with a per-child random nonce; stdout/stderr are diagnostic evidence only. **Residual:** a package that deliberately reads `process.argv[3]` and writes a nonce-matched line to fd 3 can still forge a verdict. Not a sandbox. |
| CL-06 | Medium | `src/verify.js` | `conditions` is an unbounded array and duplicates cause repeated spawns; grandchildren spawned by the target may survive the parent's timeout. | **Partial** — CLI restricts conditions to the four known values and requires a positive integer timeout; the library clamps timeout to 60000 ms and sets `maxBuffer` explicitly to 1 MiB. |
| CL-07 | Medium | `src/verify.js:66-91`; `src/runner.js:5-12`; `src/report.js:11-13`; `src/cli.js:63-68` | Raw child stdout/stderr and `error.message` (which may contain paths or env-derived values) are placed in results and printed. Attacker-controlled text can reach a terminal; `formatReport` only collapses whitespace. | **Partial** — `report.js:12` normalizes whitespace and JSON output escapes strings; no redaction or length cap beyond Node's `maxBuffer`. |
| CL-08 | Informational | `PLAN.md:19` | The plan explicitly acknowledges that timeouts are containment, not a sandbox. No claim of sandboxing is made in code. | **N/A** — documented limitation. |

## Mitigations actually present in the code

- **No shell interpolation:** `spawnSync(process.execPath, [runnerPath, resolved], ...)` uses `process.execPath` and an argument array, with `shell` left at its default `false` (`verify.js:117`); no `exec`/`eval` of package text in the parent (`PLAN.md:12`).
- **Fixed runner code:** child scripts are fixed files under `src/children/` (`verify.js:8,117`), never derived from package content.
- **Default timeout:** 5000 ms, with per-call override validated as finite and > 0 (`verify.js:94,97`).
- **Lexical path containment:** `resolve(root, requested)` is compared to `root` via `relative()`; `..` prefixes and absolute paths are rejected with `BAD_PATH` (`verify.js:100-106,112-113`).
- **Condition allowlist:** only the four declared conditions spawn a child; others yield `BAD_CONDITION` before any spawn (`verify.js:6,114-116`). This also prevents runner-path traversal via the condition string.
- **Authenticated verdict channel:** the parent generates a fresh 16-byte nonce per child and passes it as `argv[3]`; the child writes `<nonce> <verdict>` to fd 3 (`spawnSync` `stdio: ['ignore','pipe','pipe','pipe']`, read from `result.output[3]`). `parseVerdict()` ignores stdout entirely and only accepts an fd 3 line with the exact nonce prefix and an `ok` property. No matching line means failure, so forged stdout or a missing/closing fd 3 cannot produce PASS. Timeout is classified as `TIMEOUT` via `ETIMEDOUT`.
- **Report hygiene:** `formatReport()` collapses whitespace in error strings (`report.js:12`) and uses `JSON.stringify` for structured output (`cli.js:63`).
- **CLI validation:** `--conditions` and `--timeout` are validated before use (`cli.js:24-38`); invalid CLI paths/args fail with exit code 1 (`cli.js:52-55,66-69`).

## Residual risks

CL-01 and CL-02 are the primary residual risks: tested packages execute with the user's privileges and inherit the full parent environment, and the process/timeout model provides no isolation — only a deadline. CL-04's lexical escape is covered by canonical containment, but a symlink swapped after the check is not. CL-07 covers diagnostic text reaching a terminal; CL-03 covers unbounded `package.json` recursion; CL-06 covers caller-controlled spawn counts. Only run packages you trust, in an environment scrubbed of secrets, preferably inside an outer sandbox supplied by the caller.

### Residual: fd 3 verdict channel (CL-05)

The fd 3 + nonce design stops accidental or naive stdout forgery, including a package that prints `{"ok":true}` from a `beforeExit` handler and resets its exit status. It is **not a security boundary**. The nonce is passed to the child in `process.argv[3]`, and package code runs in that same child with full access to `process.argv`, `process.on('beforeExit', …)`, and `require('node:fs').writeSync(3, …)`. A package written to deliberately read the nonce and emit a nonce-matched `{"ok":true}` line on fd 3 after the runner's verdict can still forge a PASS. Likewise, a package can write arbitrary misleading text to stdout/stderr, which is retained only as diagnostic evidence. There is no OS sandbox, no authenticated kernel channel, and no integrity guarantee: **treat every verdict as informational, and only test packages you trust.**

## Reporting

Please report suspected vulnerabilities privately through this repository's private security-advisory / vulnerability-reporting facility, or via the maintainer contact published with the repository. Do not open a public issue for an exploitable bug. Include the affected version, a minimal reproduction (fixture package and command), Node version, and the impact you observed.
