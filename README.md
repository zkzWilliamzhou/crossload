# Crossload

A runtime compatibility matrix for npm packages. Crossload **actually loads** a
package entry point under four conditions — `esm`, `cjs`, `worker`, and `nodom` —
in separate child processes and reports where it breaks. Static tools such as
`publint` cannot catch code that parses but throws at import time when `window`
is absent or when loaded as CJS; Crossload executes the entry instead.

Zero runtime dependencies. Requires Node.js 20 or newer. ESM only.

## Security — read this first

> **Crossload executes package code with the full privileges of the user running
> it.** There is no sandbox: the child process can read and write files, use the
> network, read the inherited environment, and spawn grandchildren that outlive
> the timeout. The `timeout` is **containment, not a sandbox** — it is a deadline
> on how long the parent waits, not an isolation boundary.
>
> Only test packages you trust. Run untrusted packages inside an outer sandbox
> (container, VM, restricted user) with secrets scrubbed from the environment.
> The PASS/FAIL verdict is informational, not an integrity or trust signal.

The verdict is delivered on a dedicated fd 3 pipe with a fresh random nonce per
child; package stdout/stderr are kept only as diagnostic evidence, so printing
`{"ok":true}` on stdout cannot fake a PASS. This is **not** a security boundary:
the nonce is passed to the child in `process.argv[3]`, and a malicious package
that deliberately reads it and writes a matching line to fd 3 can still forge a
verdict. Treat every result as informational.

See [SECURITY.md](SECURITY.md) for the full threat model and residual risks.

## Install

```sh
npm install --save-dev crossload
```

## CLI

```sh
crossload <dir> [entry] [--json] [--conditions esm,cjs] [--timeout ms]
```

- `<dir>` — package directory to test (its `package.json` is used to resolve
  the default entry).
- `[entry]` — optional entry path relative to `<dir>`; overrides `exports`/
  `module`/`main` resolution.
- `--json` — emit deterministic JSON instead of a human report.
- `--conditions <list>` — comma-separated subset of `esm,cjs,worker,nodom`.
- `--timeout <ms>` — per-condition timeout in milliseconds (default `5000`).

Examples:

```sh
crossload ./node_modules/some-package
crossload ./node_modules/some-package --conditions esm,cjs --json
crossload ./node_modules/some-package ./dist/custom.js --timeout 2000
```

The human report aligns condition names and prints one line per condition:

```text
esm     PASS  12ms
worker  FAIL  106ms  ReferenceError: window is required
```

The CLI exits with status 1 if any condition fails, or 0 if all pass.

## JavaScript API

The examples below assume they are run from this repository's root (they use
the bundled test fixtures and import the package by its own name).

Verify a package and print a human report:

```js
import { verifyEntry, formatReport } from 'crossload';

const results = await verifyEntry({ dir: './test/fixtures/crossload-safe-cjs' });
console.log(formatReport(results));
```

Run a subset of conditions with a custom timeout:

```js
import { verifyEntry } from 'crossload';

const results = await verifyEntry({
  dir: './test/fixtures/crossload-safe-cjs',
  conditions: ['esm', 'cjs'],
  timeout: 2000,
});
console.log(results.map((r) => `${r.condition}: ${r.ok ? 'PASS' : r.code}`).join('\n'));
```

Inspect resolved metadata and produce the JSON shape used by `--json`:

```js
import { resolveEntry, verifyEntry, toJSON } from 'crossload';

console.log(resolveEntry('./test/fixtures/crossload-exports'));
const results = await verifyEntry({
  dir: './test/fixtures/crossload-safe-cjs',
  conditions: ['esm'],
});
console.log(JSON.stringify(toJSON(results, '.')));
```

### `verifyEntry(options)`

`verifyEntry({ dir, entry, conditions, timeout, env })` returns an array of
results, one per requested condition (in request order), each shaped as:

| Field        | Meaning |
| ------------ | ------- |
| `condition`  | One of `esm`, `cjs`, `worker`, `nodom`. |
| `ok`         | `true` only when the entry loaded successfully. |
| `error`      | Diagnostic message, or `null` on success. |
| `code`       | Machine-readable code (see below), or `null` on success. |
| `durationMs` | Rounded wall-clock milliseconds for that condition. |

- `dir` (required) — package directory. It must exist and be a directory;
  otherwise each result has `code: "BAD_DIR"`.
- `entry` — entry path relative to `dir`. Paths escaping `dir` (including via
  symlink) yield `code: "BAD_PATH"` and are never loaded.
- `conditions` — defaults to all four conditions. Unknown values yield
  `BAD_CONDITION`.
- `timeout` — per-condition deadline in ms (default `5000`); invalid values
  fall back to the default and values above `60000` are clamped to `60000`.
  Child stdout/stderr are capped at 1 MiB.
- `env` — extra environment variables merged over `process.env` for the child.

Result codes: `IMPORT_FAILED` (missing entry or module-resolution error),
`TIMEOUT`, `SPAWN_ERROR`, `BAD_PATH`, `BAD_DIR`, `BAD_CONDITION`, or the thrown
error's own name (for example `TypeError` or `ReferenceError`).

### Conditions

- `esm` — native dynamic `import()`.
- `cjs` — `createRequire()`-based `require()`.
- `worker` — ESM import with a Web-Worker-like global: `self` and a no-op
  `postMessage` are installed, and `window`/`document` are removed.
- `nodom` — ESM import with `window`, `document`, `navigator`, and `self`
  removed from `globalThis`.

`esm` and `cjs` are load-mechanism checks; `worker` and `nodom` additionally
probe which browser globals the entry needs at evaluation time.

### Other exports

- `CONDITIONS` — the four supported condition names.
- `resolveEntry(dir, field = 'exports')` — best-effort entry string from a
  package's `exports` / `module` / `main` (returns `null` if unreadable).
- `formatReport(results)` — aligned human-readable lines.
- `toJSON(results, dir)` — `{ dir, ok, results }` object with rounded durations.

## CommonJS consumers

This package is ESM-only (`"type": "module"`, with no `require` export
condition). From CommonJS, load it with dynamic `import()`, which works on
every supported Node version:

```js
// In a .cjs file, use dynamic import() rather than require('crossload').
(async () => {
  const { verifyEntry } = await import('crossload');
  const results = await verifyEntry({
    dir: './test/fixtures/crossload-safe-cjs',
    conditions: ['esm'],
  });
  console.log(results[0].ok); // true
})();
```

`require('crossload')` throws `ERR_REQUIRE_ESM` on Node releases that do not
support `require(esm)`; on releases that do support it, `require` happens to
work but returns the module namespace and is not a supported contract. Prefer
`await import('crossload')`.

## Development

```sh
npm test          # node --test test/
node bench.mjs    # optional micro-benchmark
npm pack --dry-run
```

See [PLAN.md](PLAN.md), [PERFORMANCE.md](PERFORMANCE.md),
[GLOSSARY.md](GLOSSARY.md), and [REVIEWS.md](REVIEWS.md) for design, measured
performance, terminology, and the review history.

## License

MIT
