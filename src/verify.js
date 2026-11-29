import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONDITIONS = ['esm', 'cjs', 'worker', 'nodom'];

// Hard ceilings for the library API. A caller-controlled timeout with no upper
// bound can block the parent indefinitely; stdout/stderr are capped so a noisy
// package cannot exhaust memory. The CLI validates values as well.
const MAX_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

// The verdict travels on fd 3 (spawn.stdio index 3), not on stdout. Each child
// gets a fresh random nonce it must echo on that pipe; stdout/stderr remain
// diagnostic evidence only. Without the matching nonce there is no verdict, so
// package code cannot forge a PASS by printing JSON on stdout.
const VERDICT_FD = 3;
const NONCE_BYTES = 16;

const CHILDREN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'children');
// Crossload always runs under Node. Prefer Node-specific conditions over the
// generic `default`/browser fallbacks so `exports` maps such as
// `{ node: "./node.js", default: "./browser.js" }` resolve to the Node entry.
const CONDITION_KEYS = ['node', 'import', 'require', 'module', 'default', 'browser'];
const RESOLUTION_CODES = new Set([
  'ERR_MODULE_NOT_FOUND',
  'MODULE_NOT_FOUND',
  'ERR_UNSUPPORTED_DIR_IMPORT',
  'ERR_PACKAGE_PATH_NOT_EXPORTED',
]);

function pickTarget(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pickTarget(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const key of CONDITION_KEYS) {
      if (Object.hasOwn(value, key)) {
        const found = pickTarget(value[key]);
        if (found) return found;
      }
    }
    for (const key of Object.keys(value)) {
      if (key === 'types') continue;
      const found = pickTarget(value[key]);
      if (found) return found;
    }
  }
  return null;
}

export function resolveEntry(dir, field = 'exports') {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(resolve(dir), 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return null;
  let value = pkg[field];
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, '.')) {
    value = value['.'];
  }
  return pickTarget(value) || pickTarget(pkg.module) || pickTarget(pkg.main) || 'index.js';
}

function parseVerdict(verdictOutput, nonce) {
  const prefix = `${nonce} `;
  const lines = verdictOutput.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(line.slice(prefix.length));
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'ok')) return value;
    } catch {
      continue;
    }
  }
  return null;
}

function interpret(spawn, nonce) {
  const stdout = spawn.stdout == null ? '' : String(spawn.stdout);
  const stderr = spawn.stderr == null ? '' : String(spawn.stderr).trim();
  // spawnSync exposes extra pipes as result.output[n]; accept stdio[n] too.
  const rawVerdict = spawn.output?.[VERDICT_FD] ?? spawn.stdio?.[VERDICT_FD];
  const verdictOutput = rawVerdict == null ? '' : String(rawVerdict);
  const error = spawn.error;
  const message = error?.message || stderr || 'Child process failed';

  if (error?.code === 'ETIMEDOUT' || /ETIMEDOUT/.test(String(error?.message ?? ''))) {
    return { ok: false, error: message, code: 'TIMEOUT' };
  }
  if (error) {
    return { ok: false, error: message, code: 'SPAWN_ERROR' };
  }

  const payload = parseVerdict(verdictOutput, nonce);
  if (payload) {
    if (spawn.status === 0 && payload.ok === true) {
      return { ok: true, error: null, code: null };
    }
    const name = typeof payload.name === 'string' && payload.name ? payload.name : '';
    const nodeCode = typeof payload.code === 'string' && payload.code ? payload.code : '';
    const code = name && name !== 'Error' ? name : RESOLUTION_CODES.has(nodeCode) ? 'IMPORT_FAILED' : name || 'IMPORT_FAILED';
    const detail = typeof payload.message === 'string' ? payload.message : stderr;
    const suffix = RESOLUTION_CODES.has(nodeCode) && nodeCode ? ` (${nodeCode})` : '';
    return {
      ok: false,
      error: `${detail || 'Import failed'}${suffix}`,
      code,
    };
  }
  return { ok: false, error: stderr || stdout.trim() || 'Import failed', code: 'IMPORT_FAILED' };
}

export async function verifyEntry({ dir, entry, conditions = CONDITIONS, timeout = 5000, env } = {}) {
  const root = resolve(String(dir ?? '.'));
  const requested = entry || resolveEntry(root) || 'index.js';
  const limit = Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, MAX_TIMEOUT_MS) : 5000;

  let resolved = null;
  try {
    resolved = resolve(root, requested);
  } catch {
    resolved = null;
  }
  const rel = resolved ? relative(root, resolved) : '..';
  let escapes = rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

  // Canonicalize `dir` once. A missing or non-directory `dir` would otherwise
  // fail at spawn time with an opaque "spawnSync <node> ENOENT/ENOTDIR" error.
  let realRoot = null;
  try {
    realRoot = realpathSync(root);
  } catch {
    // Missing dir: reported as BAD_DIR below.
  }
  let rootOk = false;
  if (realRoot) {
    try {
      rootOk = statSync(realRoot).isDirectory();
    } catch {
      rootOk = false;
    }
  }

  // Lexical containment is not enough: a symlink inside `dir` can point at
  // code outside it. Compare canonical paths only when BOTH sides resolve;
  // mixing a canonical root with a lexical target would produce false escapes
  // on platforms where the temp root is itself a symlink (e.g. /var on macOS).
  if (resolved && !escapes && realRoot) {
    let realTarget = null;
    try {
      realTarget = realpathSync(resolved);
    } catch {
      // Missing entry: the lexical result is sufficient; the child reports it.
    }
    if (realTarget) {
      const realRel = relative(realRoot, realTarget);
      if (realRel === '..' || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) escapes = true;
    }
  }

  const results = [];
  for (const condition of conditions) {
    const started = process.hrtime.bigint();
    let outcome;
    if (escapes) {
      outcome = { ok: false, error: `Entry escapes directory: ${requested}`, code: 'BAD_PATH' };
    } else if (!rootOk) {
      outcome = { ok: false, error: `Directory is missing or not a directory: ${String(dir ?? '.')}`, code: 'BAD_DIR' };
    } else if (!CONDITIONS.includes(condition)) {
      outcome = { ok: false, error: `Unknown condition: ${condition}`, code: 'BAD_CONDITION' };
    } else {
      const nonce = randomBytes(NONCE_BYTES).toString('hex');
      outcome = interpret(spawnSync(process.execPath, [join(CHILDREN_DIR, `${condition}.mjs`), resolved, nonce], {
        cwd: root,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
        timeout: limit,
        maxBuffer: MAX_OUTPUT_BYTES,
      }), nonce);
    }
    results.push({
      condition,
      ok: outcome.ok,
      error: outcome.error,
      code: outcome.code,
      durationMs: Math.round(Number((process.hrtime.bigint() - started) / 1000000n)),
    });
  }
  return results;
}
