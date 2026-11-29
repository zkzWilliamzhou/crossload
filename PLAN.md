# Crossload — PLAN

## One-line description
A runtime compatibility matrix for npm packages: actually load an entry point under ESM, CJS, a Worker, and a no-DOM realm, and report where it breaks.

## Why
`publint` and `@arethetypeswrong/cli` validate package metadata statically. They cannot catch code that parses fine but throws at import time when `window` is absent or when loaded as CJS. Crossload executes the entry points in isolated child processes with timeouts.

## Goals / acceptance criteria
- `verifyEntry({ dir, entry, conditions, timeout })` → array of `{ condition, ok, error, code, durationMs }` for conditions `esm`, `cjs`, `worker`, `nodom`.
- Uses only `node:child_process`, `node:crypto` (verdict nonce), `node:path`, `node:url`, `node:fs`. `process.execPath` for the child. Default timeout 5000 ms; per-condition override. The verdict is delivered on a dedicated fd 3 pipe, authenticated by a per-child random nonce; stdout/stderr are diagnostic evidence only.
- The child runner receives code via a temporary file in the OS temp dir, never via shell interpolation. No `exec`, no `eval` of package text in the parent.
- `nodom` condition deletes `window`, `document`, `navigator` from `globalThis` before import; `worker` condition emulates a Web Worker global (no `window`/`document`, with `self` and `postMessage`).
- CLI `crossload <dir> [--json] [--conditions esm,cjs]`: human report or deterministic JSON; exit 1 if any condition fails.
- Tests use local fixture packages only (no network); `node --test test/` passes; zero runtime deps.

## Non-goals
- Not a bundler, not a linter, not a security scanner.
- Executing third-party code is inherently risky: the README must state that packages should be trusted and that timeouts are containment, not a sandbox.

## Workflow
research → development → testing → security → performance → 8 review rounds → architecture change only after behavior is proven unchanged.
