import { pathToFileURL } from 'node:url';
import { runChild } from '../runner.js';

await runChild(() => import(pathToFileURL(process.argv[2]).href), process.argv[3]);
