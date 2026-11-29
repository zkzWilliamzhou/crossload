import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { verifyEntry } from '../src/index.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

const FORGED_STDOUT = fixture('crossload-forged');
const FORGED_FD3 = fixture('crossload-forged-fd3');

test('forged {"ok":true} on stdout cannot turn a real init failure into PASS', async () => {
  // The fixture writes a fake verdict on stdout in a beforeExit handler and
  // resets the exit status to 0. Under the old stdout-based channel this
  // reported ok:true for every condition.
  const results = await verifyEntry({
    dir: FORGED_STDOUT,
    conditions: ['esm', 'cjs', 'worker', 'nodom'],
    timeout: 1000,
  });

  assert.equal(results.length, 4);
  for (const result of results) {
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, 'Error', JSON.stringify(result));
    assert.match(result.error, /window is required/);
  }
});

test('a verdict-shaped line on fd 3 with the wrong nonce is ignored', async () => {
  // The fixture writes `{"ok":true}` to fd 3 after the runner's own verdict
  // using a guessed nonce, then resets the exit status. Only the nonce-matched
  // verdict from the runner may decide the result.
  const results = await verifyEntry({
    dir: FORGED_FD3,
    conditions: ['esm', 'cjs'],
    timeout: 1000,
  });

  for (const result of results) {
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, 'Error', JSON.stringify(result));
    assert.match(result.error, /window is required/);
  }
});
