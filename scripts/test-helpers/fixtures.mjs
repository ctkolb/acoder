// The fixture folder helpers that the tests of scripts/ share with the launcher tests. Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// `/tmp` is a reserved container target (A2.4.5), so a mailbox cannot live there: use the temporary directory when it is
// elsewhere (macOS) and `/var/tmp` otherwise (Linux).
export function fixtureBase() {
  for (const candidate of [os.tmpdir(), '/var/tmp']) {
    try {
      const real = fs.realpathSync(candidate);
      if (real !== '/tmp' && !real.startsWith('/tmp/')) return real;
    } catch { /* try the next candidate */ }
  }
  throw new Error('no fixture base outside the reserved container targets');
}

export function forceRemove(dir) {
  const open = directory => {
    let st;
    try { st = fs.lstatSync(directory); } catch { return; }
    if (!st.isDirectory()) return;
    fs.chmodSync(directory, 0o700);
    for (const name of fs.readdirSync(directory)) open(path.join(directory, name));
  };
  open(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}
