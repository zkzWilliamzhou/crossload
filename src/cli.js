#!/usr/bin/env node
import { CONDITIONS, formatReport, toJSON, verifyEntry } from './index.js';

const USAGE = `Usage: crossload <dir> [entry] [--json] [--conditions esm,cjs] [--timeout ms]

Load an entry point under each runtime condition.

Options:
  --json                 Print deterministic JSON
  --conditions <list>    Comma-separated subset of: ${CONDITIONS.join(',')}
  --timeout <ms>         Per-condition timeout in ms (default 5000)
  -h, --help             Show this help
`;

function parseArgs(argv) {
  const options = { dir: null, entry: null, json: false, conditions: null, timeout: 5000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { help: true };
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--conditions' || arg.startsWith('--conditions=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      const conditions = String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      if (!conditions.length || conditions.some((item) => !CONDITIONS.includes(item))) {
        return { error: `Invalid --conditions value: ${value ?? ''}` };
      }
      options.conditions = conditions;
      continue;
    }
    if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      const ms = Number(value);
      if (!Number.isInteger(ms) || ms <= 0) return { error: '--timeout must be a positive integer' };
      options.timeout = ms;
      continue;
    }
    if (arg.startsWith('--')) return { error: `Unknown option: ${arg}` };
    if (options.dir === null) options.dir = arg;
    else if (options.entry === null) options.entry = arg;
    else return { error: `Unexpected argument: ${arg}` };
  }
  if (!options.dir) return { error: 'Missing <dir>' };
  return options;
}

const parsed = parseArgs(process.argv.slice(2));
if (parsed.help) {
  process.stdout.write(USAGE);
} else if (parsed.error) {
  process.stderr.write(`crossload: ${parsed.error}\n${USAGE}`);
  process.exitCode = 1;
} else {
  try {
    const results = await verifyEntry({
      dir: parsed.dir,
      entry: parsed.entry,
      conditions: parsed.conditions ?? CONDITIONS,
      timeout: parsed.timeout,
    });
    const output = parsed.json ? JSON.stringify(toJSON(results, parsed.dir), null, 2) : formatReport(results);
    process.stdout.write(`${output}\n`);
    if (!results.every((item) => item.ok)) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`crossload: ${error?.message ?? error}\n`);
    process.exitCode = 1;
  }
}
