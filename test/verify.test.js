import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONDITIONS, resolveEntry, verifyEntry } from '../src/index.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

const SAFE = fixture('crossload-safe-cjs');
const WINDOW = fixture('crossload-window');
const BUSY = fixture('crossload-busy');

test('safe fixture passes all four conditions', async () => {
  const results = await verifyEntry({ dir: SAFE, timeout: 1000 });

  assert.deepEqual(
    results.map((result) => result.condition),
    CONDITIONS,
  );
  for (const result of results) {
    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(result.code, null);
    assert.equal(typeof result.durationMs, 'number');
    assert.ok(result.durationMs >= 0 && result.durationMs <= 1000);
  }
});

test('window fixture fails under worker and nodom but passes under esm and cjs', async () => {
  // Node has no native `window`; the preload defines it for every child so that
  // worker/nodom's explicit deletion is observable.
  const env = { NODE_OPTIONS: `--require=${join(WINDOW, 'preload.cjs')}` };

  const normal = await verifyEntry({ dir: WINDOW, conditions: ['esm', 'cjs'], env, timeout: 1000 });
  assert.deepEqual(
    normal.map((result) => result.condition),
    ['esm', 'cjs'],
  );
  assert.ok(normal.every((result) => result.ok === true), JSON.stringify(normal));

  const isolated = await verifyEntry({ dir: WINDOW, conditions: ['worker', 'nodom'], env, timeout: 1000 });
  assert.deepEqual(
    isolated.map((result) => result.condition),
    ['worker', 'nodom'],
  );
  for (const result of isolated) {
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.match(result.error, /window is required/);
  }
});

test('entry that escapes the directory returns BAD_PATH', async () => {
  const results = await verifyEntry({ dir: SAFE, entry: '../outside.js', timeout: 1000 });

  assert.equal(results.length, 4);
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'BAD_PATH');
    assert.match(result.error, /escapes directory/);
  }
});

test('symlink inside dir pointing outside is BAD_PATH', async () => {
  const base = mkdtempSync(join(tmpdir(), 'crossload-symlink-'));
  try {
    const outside = join(base, 'outside.js');
    writeFileSync(outside, "module.exports = { outside: true };\n");
    const pkgDir = join(base, 'pkg');
    mkdirSync(pkgDir);
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'p', type: 'commonjs', main: './index.js' }));
    writeFileSync(join(pkgDir, 'index.js'), "module.exports = {};\n");
    symlinkSync(outside, join(pkgDir, 'escape.js'));

    const results = await verifyEntry({ dir: pkgDir, entry: './escape.js', timeout: 1000 });
    for (const result of results) {
      assert.equal(result.ok, false);
      assert.equal(result.code, 'BAD_PATH');
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a symlinked package directory itself still works', async () => {
  const base = mkdtempSync(join(tmpdir(), 'crossload-symlink-dir-'));
  try {
    const real = join(base, 'real');
    mkdirSync(real);
    writeFileSync(join(real, 'package.json'), JSON.stringify({ name: 'p', type: 'commonjs', main: './index.js' }));
    writeFileSync(join(real, 'index.js'), "module.exports = { ok: true };\n");
    const linked = join(base, 'linked');
    symlinkSync(real, linked);

    const results = await verifyEntry({ dir: linked, conditions: ['cjs'], timeout: 1000 });
    assert.equal(results[0].ok, true, JSON.stringify(results[0]));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('missing or non-directory dir returns BAD_DIR with a clear message', async () => {
  const base = mkdtempSync(join(tmpdir(), 'crossload-baddir-'));
  try {
    const missing = await verifyEntry({ dir: join(base, 'missing'), conditions: ['esm', 'cjs'], timeout: 1000 });
    for (const result of missing) {
      assert.equal(result.ok, false);
      assert.equal(result.code, 'BAD_DIR');
      assert.match(result.error, /Directory is missing or not a directory/);
    }

    const file = join(base, 'afile');
    writeFileSync(file, 'not a directory');
    const asDir = await verifyEntry({ dir: file, conditions: ['cjs'], timeout: 1000 });
    assert.equal(asDir[0].code, 'BAD_DIR');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('missing entry path maps to IMPORT_FAILED', async () => {
  const results = await verifyEntry({
    dir: SAFE,
    entry: './definitely-missing.js',
    conditions: ['esm', 'cjs'],
    timeout: 1000,
  });

  for (const result of results) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'IMPORT_FAILED');
  }
});

test('timeout condition returns TIMEOUT', async () => {
  const results = await verifyEntry({ dir: BUSY, conditions: ['esm', 'cjs', 'worker', 'nodom'], timeout: 200 });

  assert.equal(results.length, 4);
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'TIMEOUT');
    assert.match(result.error, /ETIMEDOUT/);
    assert.ok(result.durationMs >= 0 && result.durationMs <= 1000);
  }
});

test('extreme timeout values are clamped without failing a safe package', async () => {
  const results = await verifyEntry({ dir: SAFE, conditions: ['cjs'], timeout: 1e12 });
  assert.equal(results[0].ok, true, JSON.stringify(results[0]));
});

test('oversized child output is bounded and reported as SPAWN_ERROR', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crossload-loud-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'loud', type: 'commonjs', main: './index.js' }));
    writeFileSync(join(dir, 'index.js'), 'process.stdout.write("x".repeat(2 * 1024 * 1024)); module.exports = {};\n');
    const results = await verifyEntry({ dir, conditions: ['cjs'], timeout: 2000 });
    assert.equal(results[0].ok, false, JSON.stringify(results[0]));
    assert.equal(results[0].code, 'SPAWN_ERROR');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('conditions argument order is preserved', async () => {
  const requested = ['nodom', 'esm', 'cjs', 'worker'];
  const results = await verifyEntry({ dir: SAFE, conditions: requested, timeout: 1000 });
  assert.deepEqual(
    results.map((result) => result.condition),
    requested,
  );

  const repeated = ['cjs', 'esm', 'cjs'];
  const repeatedResults = await verifyEntry({ dir: SAFE, conditions: repeated, timeout: 1000 });
  assert.deepEqual(
    repeatedResults.map((result) => result.condition),
    repeated,
  );
});

test('resolveEntry honors exports, module and main', () => {
  assert.equal(resolveEntry(fixture('crossload-exports')), './import.js');
  assert.equal(resolveEntry(fixture('crossload-main')), './module.js');
  assert.equal(resolveEntry(fixture('crossload-exports-string')), './entry.js');
  assert.equal(resolveEntry(fixture('crossload-exports'), 'main'), './main.js');
});

test('resolveEntry returns null for malformed or missing package.json', () => {
  assert.equal(resolveEntry(fixture('crossload-malformed')), null);
  assert.equal(resolveEntry(fixture('crossload-safe')), null);
  assert.equal(resolveEntry(fixture('crossload-main'), 'exports'), './module.js');
});

test('resolveEntry prefers Node conditions over the default/browser fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crossload-conditions-'));
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'crossload-conditions',
        exports: { '.': { node: './node.js', default: './browser.js' } },
        main: './main.js',
      }),
    );
    assert.equal(resolveEntry(dir), './node.js');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
