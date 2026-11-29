import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatReport, toJSON } from '../src/index.js';

test('formatReport emits exact stable lines for passes', () => {
  const results = [
    { condition: 'esm', ok: true, durationMs: 12 },
    { condition: 'cjs', ok: true, durationMs: 7 },
  ];
  assert.equal(formatReport(results), 'esm  PASS  12ms\ncjs  PASS  7ms');
});

test('formatReport pads conditions and normalizes failure messages', () => {
  const results = [
    { condition: 'esm', ok: true, durationMs: 12 },
    {
      condition: 'worker',
      ok: false,
      code: 'ReferenceError',
      error: 'window  is\nnot defined',
      durationMs: 105.6,
    },
  ];
  assert.equal(
    formatReport(results),
    'esm     PASS  12ms\nworker  FAIL  106ms  ReferenceError: window is not defined',
  );
});

test('formatReport uses IMPORT_FAILED when a failure has no message or code', () => {
  assert.equal(formatReport([{ condition: 'cjs', ok: false, durationMs: 8 }]), 'cjs  FAIL  8ms  IMPORT_FAILED');
  assert.equal(formatReport([{ condition: 'worker', ok: false, durationMs: 3.4 }]), 'worker  FAIL  3ms  IMPORT_FAILED');
});

test('formatReport returns an empty string for empty or non-array input', () => {
  assert.equal(formatReport([]), '');
  assert.equal(formatReport(null), '');
  assert.equal(formatReport({}), '');
});

test('toJSON has the documented shape and ok flag', () => {
  const output = toJSON(
    [
      { condition: 'esm', ok: true, durationMs: 10.2 },
      { condition: 'worker', ok: false, error: 'window is required', code: 'Error', durationMs: 20.5 },
    ],
    '/tmp/pkg',
  );

  assert.deepEqual(Object.keys(output), ['dir', 'ok', 'results']);
  assert.equal(output.dir, '/tmp/pkg');
  assert.equal(output.ok, false);
  assert.deepEqual(output.results, [
    { condition: 'esm', ok: true, error: null, code: null, durationMs: 10 },
    { condition: 'worker', ok: false, error: 'window is required', code: 'Error', durationMs: 21 },
  ]);
});

test('toJSON rounds durations and handles empty results', () => {
  const output = toJSON([{ condition: 'cjs', ok: true, durationMs: 4.6 }], '.');
  assert.equal(output.ok, true);
  assert.equal(output.results[0].durationMs, 5);

  assert.deepEqual(toJSON([], '/empty'), { dir: '/empty', ok: true, results: [] });
  assert.deepEqual(toJSON(undefined, '/empty'), { dir: '/empty', ok: true, results: [] });
});
