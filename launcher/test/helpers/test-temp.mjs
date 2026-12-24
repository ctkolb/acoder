// The temporary folders of the tests (issue #79, D-96). A folder is removed by the code that made it, by the path mkdtemp returned:
// nothing here finds a folder by its name or prefix, and fs.rmSync removes a link, never what it points to.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const removeTree = dir => fs.rmSync(dir, { recursive: true, force: true });

const report = errors => {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `${errors.length} cleanup steps failed: ${errors.map(error => error?.message ?? error).join('; ')}`);
};
// The first error stays the one that is thrown; what the cleanup after it met goes with it, where the test reporter prints it.
const along = (error, errors) => {
  if (errors.length > 0 && error instanceof Object) error.cleanupErrors = errors;
  return error;
};

// A new folder under `base`, handed to `setup`; the result of `setup` is returned (by default the real path of the folder). When
// `setup` throws, the folder is removed again: nobody else knows its path yet.
export function makeTemp(prefix, { base = os.tmpdir(), setup = fs.realpathSync, remove = removeTree } = {}) {
  const made = fs.mkdtempSync(path.join(base, prefix));
  try { return setup(made); } catch (error) {
    const errors = [];
    try { remove(made); } catch (failed) { errors.push(failed); }
    throw along(error, errors);
  }
}

// The folders a test file or a test still has to remove.
export function tempList(remove = removeTree) {
  const owned = new Set();
  return {
    add(dir) { owned.add(dir); return dir; },
    // Removes a listed folder now and takes it off the list, so that no path is removed twice. A removal that throws keeps it listed.
    release(dir) {
      if (!owned.has(dir)) return;
      remove(dir);
      owned.delete(dir);
    },
    // Tries every listed folder, also after one failed, and then reports the failures.
    removeAll() {
      const errors = [];
      for (const dir of owned) {
        try { remove(dir); owned.delete(dir); } catch (error) { errors.push(error); }
      }
      report(errors);
    },
  };
}

// Runs `body`, then every step in order, also after a failure of the body or of an earlier step. The body's own error is the one
// thrown; without one, the failures of the steps are.
export async function withCleanup(body, steps) {
  let result;
  let failure = null;
  try { result = await body(); } catch (error) { failure = { error }; }
  const errors = [];
  for (const step of steps) {
    try { await step(); } catch (error) { errors.push(error); }
  }
  if (failure !== null) throw along(failure.error, errors);
  report(errors);
  return result;
}
