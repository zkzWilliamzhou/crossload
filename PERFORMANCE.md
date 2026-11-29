# Crossload — Performance

## Command run

```
cd projects/crossload && node bench.mjs
```

Node `v26.12.0`, ESM, zero runtime dependencies. The benchmark runs 10,000 report-formatting iterations on a four-row result set (two passing, two failing with multi-line errors), then performs one genuine child-process spawn through `verifyEntry()` against the local `test/fixtures/crossload-safe` package. No source files were modified for this task.

## Measured output (observed)

```
crossload bench — node v26.12.0 — 10000 operations per report path
formatReport(4 rows)   iterations= 10000 total=12.14ms mean/ms=0.001214 ops/sec=823658
toJSON(4 rows)         iterations= 10000 total=1.61ms mean/ms=0.000161 ops/sec=6206681
spawn(esm child)      iterations=     1 total=119.39ms mean/ms=119.390667 ops/sec=8 (child=119ms ok=true)
```

Total wall time for the benchmark was about 0.13 s, of which the single child spawn was 119.39 ms. An earlier run measured 110.22 ms for the spawn and 12.55 ms for 10,000 `formatReport()` calls.

## Hot path

The child spawn is the hotspot by a wide margin: 119.39 ms for one `esm` check versus 1.214 µs for a full four-row `formatReport()` call — about 98,000× more expensive. The cost sits in `verifyEntry()` at `src/verify.js:94-133`, specifically `spawnSync()` at line 117 with `env: { ...process.env, ...env }` at line 119. The child must boot Node, load `src/children/esm.mjs` and `src/runner.js`, then import the target entry (`src/children/esm.mjs:1-4`). With the default four conditions (`src/verify.js:6`) that cost is paid four times sequentially because the loop at line 109 awaits nothing between synchronous spawns.

`formatReport()` (`src/report.js:1-16`) is fast; its only non-trivial work is the whitespace-collapsing regex at line 12 on failure messages. `toJSON()` (`src/report.js:18-31`) is essentially a fixed-shape map and is the cheapest path measured.

## Optimization (recommended, not applied)

- Run the conditions concurrently with async `spawn()` instead of four sequential `spawnSync()` calls (`src/verify.js:109-131`). The exported function is already `async`, so callers see no API change; wall time becomes roughly the slowest condition rather than their sum. Care is needed to capture stdout/stderr, apply per-condition timeouts and kill children deterministically.
- For bulk matrix runs, reuse a warm child or a small worker pool that imports multiple entry paths over IPC, instead of paying Node startup per condition (`src/verify.js:117`, `src/children/*.mjs`).
- Micro-level: hoist the `{ ...process.env, ...env }` merge out of the per-condition loop when `env` is unchanged (`src/verify.js:119`).

## Tradeoff

Crossload's value proposition is isolation: `PLAN.md:20` explicitly says "timeouts are containment, not a sandbox", and each condition is meant to be an independent execution that can be discarded on timeout or crash. A persistent child or worker pool breaks that isolation — a crashed child takes down subsequent checks, module caches leak state between packages, and a hostile `process.exit()` can no longer be handled by simply interpreting one child's output. Concurrent spawning preserves isolation but increases peak memory and CPU, and changes stderr interleaving; deterministic JSON output (`src/cli.js:63`) must still be assembled in condition order. Async `spawn` also complicates timeout enforcement compared with `spawnSync`'s built-in `timeout` option. No source changes were made.
