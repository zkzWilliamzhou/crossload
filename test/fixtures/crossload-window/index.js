'use strict';

// A module that genuinely reads the browser global during evaluation.
// The preload fixture defines `window`; worker/nodom children delete it before import.
if (typeof window === 'undefined') {
  throw new Error('window is required');
}

module.exports = { touchedWindow: true };
