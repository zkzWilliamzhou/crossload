import { createRequire } from 'node:module';
import { runChild } from '../runner.js';

const require = createRequire(import.meta.url);

await runChild(() => require(process.argv[2]), process.argv[3]);
