import { pathToFileURL } from 'node:url';
import { runChild } from '../runner.js';

for (const key of ['window', 'document', 'navigator', 'self']) {
  Reflect.deleteProperty(globalThis, key);
}

await runChild(() => import(pathToFileURL(process.argv[2]).href), process.argv[3]);
