import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';

const root = process.cwd();
const isWindows = process.platform === 'win32';
const venvPython = path.join(root, '.venv', isWindows ? 'Scripts/python.exe' : 'bin/python');
const candidates = [
  process.env.NYRPLAY_PYTHON,
  existsSync(venvPython) ? venvPython : null,
  isWindows ? 'python' : 'python3',
].filter(Boolean);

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
  },
});

child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
