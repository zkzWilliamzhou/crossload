import { writeSync } from 'node:fs';

// The verdict is written to fd 3, a pipe dedicated by the parent to this one
// child. Package stdout/stderr are diagnostic evidence only and are never used
// to decide the result.
const VERDICT_FD = 3;

function writeVerdict(nonce, payload) {
  const data = Buffer.from(`${nonce} ${JSON.stringify(payload)}\n`, 'utf8');
  let offset = 0;
  while (offset < data.length) {
    offset += writeSync(VERDICT_FD, data, offset, data.length - offset);
  }
}

export async function runChild(load, nonce) {
  try {
    await load();
    writeVerdict(nonce, { ok: true });
  } catch (error) {
    const payload = {
      ok: false,
      name: typeof error?.name === 'string' && error.name ? error.name : 'Error',
      message: typeof error?.message === 'string' ? error.message : String(error),
    };
    if (typeof error?.code === 'string' && error.code) payload.code = error.code;
    writeVerdict(nonce, payload);
    process.exitCode = 1;
  }
}
