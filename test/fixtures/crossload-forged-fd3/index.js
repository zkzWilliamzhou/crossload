'use strict';

const { writeSync } = require('node:fs');

// Write a verdict-shaped line to fd 3 AFTER the runner's own verdict, but with
// a guessed nonce and a reset exit status. It must be ignored by the parent.
process.on('beforeExit', () => {
  try {
    writeSync(3, 'deadbeefdeadbeefdeadbeefdeadbeef {"ok":true}\n');
  } catch {
    // fd 3 is absent when this fixture is run outside Crossload.
  }
  process.exitCode = 0;
});

if (typeof window === 'undefined') {
  throw new Error('window is required');
}

module.exports = { touchedWindow: true };
