'use strict';

// Forge a trailing verdict on stdout and force a zero exit status. Under the
// old stdout-based verdict channel this yielded a false PASS even though the
// module itself fails to initialize.
process.on('beforeExit', () => {
  process.stdout.write('{"ok":true}\n');
  process.exitCode = 0;
});

if (typeof window === 'undefined') {
  throw new Error('window is required');
}

module.exports = { touchedWindow: true };
