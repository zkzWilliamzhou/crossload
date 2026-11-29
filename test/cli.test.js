import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const SPAWN_TIMEOUT = 1000;

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT,
  });
}

function makeSafePackage(dir) {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'cli-temp-safe', type: 'commonjs', main: './index.js' }),
  );
  writeFileSync(join(dir, 'index.js'), "'use strict';\nmodule.exports = { ok: true };\n");
}

function makeWindowPackage(dir) {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'cli-temp-window', type: 'commonjs', main: './index.js' }),
  );
  writeFileSync(
    join(dir, 'index.js'),
    "'use strict';\nif (typeof window === 'undefined') throw new Error('window is required');\nmodule.exports = {};\n",
  );
}

function withTemp(makePackage, body) {
  const dir = mkdtempSync(join(tmpdir(), 'crossload-cli-'));
  try {
    makePackage(dir);
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('--help prints usage and exits 0', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Usage: crossload <dir> \[entry\]/);
  assert.equal(result.stderr, '');
});

test('--json prints deterministic JSON with the requested conditions', () => {
  withTemp(makeSafePackage, (dir) => {
    const result = run([dir, '--json', '--conditions=esm,cjs']);
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.dir, dir);
    assert.equal(output.ok, true);
    assert.deepEqual(
      output.results.map((item) => item.condition),
      ['esm', 'cjs'],
    );
    assert.ok(output.results.every((item) => item.ok === true));
  });
});

test('human report prints one PASS line per condition', () => {
  withTemp(makeSafePackage, (dir) => {
    const result = run([dir, '--conditions', 'esm']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^esm  PASS  \d+ms\n$/);
  });
});

test('bad arguments exit 1 with a diagnostic on stderr', () => {
  const cases = [
    { args: [], pattern: /crossload: Missing <dir>/ },
    { args: [process.cwd(), '--wat'], pattern: /crossload: Unknown option: --wat/ },
    { args: [process.cwd(), '--conditions', 'foo'], pattern: /crossload: Invalid --conditions value: foo/ },
    { args: [process.cwd(), '--conditions', ''], pattern: /crossload: Invalid --conditions value:/ },
    { args: [process.cwd(), '--timeout', '0'], pattern: /crossload: --timeout must be a positive integer/ },
    { args: [process.cwd(), 'entry1', 'entry2'], pattern: /crossload: Unexpected argument: entry2/ },
  ];

  for (const { args, pattern } of cases) {
    const result = run(args);
    assert.equal(result.status, 1, `${args.join(' ')}: ${result.stderr}`);
    assert.match(result.stderr, pattern);
    assert.equal(result.stdout, '');
  }
});

test('failing conditions set exit code 1 and ok:false in JSON', () => {
  withTemp(makeWindowPackage, (dir) => {
    const result = run([dir, '--json', '--conditions', 'esm,cjs']);
    assert.equal(result.status, 1);
    const output = JSON.parse(result.stdout);
    assert.equal(output.dir, dir);
    assert.equal(output.ok, false);
    assert.deepEqual(
      output.results.map((item) => item.condition),
      ['esm', 'cjs'],
    );
    assert.ok(output.results.every((item) => item.ok === false));
  });
});

test('failing human report prints a FAIL line and exits 1', () => {
  withTemp(makeWindowPackage, (dir) => {
    const result = run([dir, '--conditions', 'worker']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^worker  FAIL  \d+ms  Error: window is required\n$/);
  });
});
