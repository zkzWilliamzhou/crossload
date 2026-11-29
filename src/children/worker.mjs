import { pathToFileURL } from 'node:url';
import { runChild } from '../runner.js';

globalThis.self = globalThis;
globalThis.postMessage = () => {};
Reflect.deleteProperty(globalThis, 'window');
Reflect.deleteProperty(globalThis, 'document');

await runChild(() => import(pathToFileURL(process.argv[2]).href), process.argv[3]);
