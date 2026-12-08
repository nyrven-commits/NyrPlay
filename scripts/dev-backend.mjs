import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';

const APP_IDENTIFIER = 'com.nyrven.nyrplay';
const root = process.cwd();
const isWindows = process.platform === 'win32';
const venvPython = path.join(root, '.venv', isWindows ? 'Scripts/python.exe' : 'bin/python');
const candidates = [
  process.env.NYRPLAY_PYTHON,
  existsSync(venvPython) ? venvPython : null,
  isWindows ? 'python' : 'python3',
].filter(Boolean);

function defaultBaseRoot() {
  if (isWindows) {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
}

const resolvedDataDir = (process.env.NYRPLAY_DATA_DIR || '').trim()
  ? path.resolve(process.env.NYRPLAY_DATA_DIR.trim())
  : path.join(defaultBaseRoot(), APP_IDENTIFIER);

const legacyDb = path.join(defaultBaseRoot(), 'NyrPlay', 'nyrplay.db');
if (path.resolve(resolvedDataDir) !== path.resolve(path.dirname(legacyDb)) && existsSync(legacyDb)) {
  console.warn(
    `[nyrplay] Notice: separate legacy DB exists at ${legacyDb}; using canonical dir ${resolvedDataDir} without modifying legacy DB.`,
  );
} else {
  console.log(`[nyrplay] Backend data directory: ${resolvedDataDir}`);
}

const python = candidates[0];
if (!python) {
  console.error('No Python interpreter found. Create .venv or set NYRPLAY_PYTHON.');
  process.exit(1);
}

const child = spawn(python, ['-m', 'nyrplay_bridge.main'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PYTHONPATH: path.join(root, 'backend'),
    NYRPLAY_DATA_DIR: resolvedDataDir,
  },
});

child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
