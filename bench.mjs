#!/usr/bin/env node
// Crossload hot-path benchmark. Run with: node bench.mjs
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { formatReport, toJSON, verifyEntry } from './src/index.js';

const ITERATIONS = 10_000;
const fixtureDir = fileURLToPath(new URL('./test/fixtures/crossload-safe/', import.meta.url));

let sink;

function measure(label, iterations, fn) {
  const warmup = Math.min(500, Math.max(1, Math.floor(iterations / 20)));
  for (let i = 0; i < warmup; i++) sink = fn(i);
  const start = performance.now();
  for (let i = 0; i < iterations; i++) sink = fn(i);
  const elapsed = performance.now() - start;
  const meanMs = elapsed / iterations;
  console.log(
    `${label.padEnd(22)} iterations=${String(iterations).padStart(6)} ` +
      `total=${elapsed.toFixed(2)}ms mean/ms=${meanMs.toFixed(6)} ops/sec=${(1000 / meanMs).toFixed(0)}`,
  );
  return { label, iterations, elapsed, meanMs };
}

const results = [
  { condition: 'esm', ok: true, error: null, code: null, durationMs: 112.4 },
  {
    condition: 'cjs',
    ok: false,
    error: '  Error [ERR_REQUIRE_ESM]:  require()  of  ES  module  is  unsupported\n  at load (/tmp/x.js:1:1)',
    code: 'IMPORT_FAILED',
    durationMs: 86.7,
  },
  { condition: 'worker', ok: true, error: null, code: null, durationMs: 104.1 },
  {
    condition: 'nodom',
    ok: false,
    error: 'ReferenceError: window is not defined\n    at Object.<anonymous> (/tmp/y.js:2:3)',
    code: 'ReferenceError',
    durationMs: 99.8,
  },
];

console.log(`crossload bench — node ${process.version} — ${ITERATIONS} operations per report path`);
measure('formatReport(4 rows)', ITERATIONS, () => formatReport(results));
measure('toJSON(4 rows)', ITERATIONS, () => toJSON(results, fixtureDir));

// One genuine child process, not a stub: this is the dominant real-world cost.
const spawnStart = performance.now();
const [spawnResult] = await verifyEntry({
  dir: fixtureDir,
  conditions: ['esm'],
  timeout: 5000,
});
const spawnElapsed = performance.now() - spawnStart;
console.log(
  `spawn(esm child)      iterations=${String(1).padStart(6)} ` +
    `total=${spawnElapsed.toFixed(2)}ms mean/ms=${spawnElapsed.toFixed(6)} ` +
    `ops/sec=${(1000 / spawnElapsed).toFixed(0)} ` +
    `(child=${spawnResult.durationMs}ms ok=${spawnResult.ok})`,
);

if (!sink || typeof sink !== 'object') throw new Error('unexpected benchmark sink');
