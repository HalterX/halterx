// The runs going on this machine (spec 4.5): one small JSON file per run in <state>/runs/, written by the runner process
// that holds the agent's session and removed when the session closes. The runner reads them before it starts a run
// (parallel rule, session.mjs). A run whose process is gone (closed tab, crash) is dropped when read.
// <state> is ~/.halterx (the folder of ~/.halterx/home), or HALTERX_STATE_DIR. Nothing here is committed. Also here: the
// Claude profile file of each project folder (profileFile).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const stateDir = (env = process.env) => env.HALTERX_STATE_DIR || join(homedir(), '.halterx');

/**
 * One string per folder, whatever path reaches it: the real path when the folder exists (links resolved: on macOS the
 * temporary folders under /var are a link to /private/var, and process.cwd() gives the real path), without a final slash.
 * A folder that does not exist stays as given, made absolute.
 */
export function canonicalFolder(path) {
  const abs = resolve(path);
  let real = abs;
  try {
    real = realpathSync.native(abs);
  } catch {
    /* not there: as given */
  }
  return real.replace(/[\\/]+$/, '');
}

/**
 * The file holding the Claude profile of the person's last session in a project folder: <state>/profiles/<hash>.json.
 * Halter's SessionStart hook writes it and the runner reads it, both through HARNESS_TEP_HO_SO; without that variable the
 * core would use one file inside the HalterX clone (vendor/halter/.harness/), shared by every project on the machine.
 */
export function profileFile(state, root, { win = process.platform === 'win32' } = {}) {
  const folder = canonicalFolder(root);
  const hash = createHash('sha256').update(win ? folder.toLowerCase() : folder).digest('hex').slice(0, 16);
  return join(state, 'profiles', `${hash}.json`);
}

/** env with HARNESS_TEP_HO_SO pointing to the folder's profile file; a value set already (tests) is kept. */
export const withProfileFile = (env, root, state = stateDir(env)) => (env.HARNESS_TEP_HO_SO ? env : { ...env, HARNESS_TEP_HO_SO: profileFile(state, root) });
const runsDir = (state) => join(state, 'runs');
const safe = (session) => String(session).replace(/[^\w-]/g, '_');

/** The marker the Stop hook writes when the agent finishes a turn (core/hooks/turn-done.mjs). */
export const turnDoneFile = (state, session) => join(state, 'turn-done', safe(session));

/** Whether a process still runs (EPERM: it runs under another user). */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** The runs on this machine: [{ session, pid, root, role, item, started }]. Runs whose process is gone are removed. */
export function listRuns(state, { alive = pidAlive } = {}) {
  const dir = runsDir(state);
  if (!existsSync(dir)) return [];
  const runs = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const file = join(dir, name);
    let run = null;
    try {
      run = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      run = null;
    }
    // A file being written right now is young: keep it even if it does not parse yet
    if (!run) {
      if (Date.now() - statSync(file).mtimeMs > 60_000) rmSync(file, { force: true });
      continue;
    }
    if (!alive(run.pid)) {
      rmSync(file, { force: true });
      continue;
    }
    runs.push(run);
  }
  return runs;
}

export function registerRun(state, run) {
  mkdirSync(runsDir(state), { recursive: true });
  writeFileSync(join(runsDir(state), `${safe(run.session)}.json`), `${JSON.stringify(run)}\n`);
}

export function unregisterRun(state, session) {
  rmSync(join(runsDir(state), `${safe(session)}.json`), { force: true });
  rmSync(turnDoneFile(state, session), { force: true });
}
