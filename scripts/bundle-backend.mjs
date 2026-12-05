import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const isWindows = process.platform === 'win32';
const venvPython = path.join(root, '.venv', isWindows ? 'Scripts/python.exe' : 'bin/python');
const python = process.env.NYRPLAY_PYTHON || (existsSync(venvPython) ? venvPython : isWindows ? 'python' : 'python3');

const outputDir = path.join(root, 'src-tauri', 'resources', 'backend');
const buildDir = path.join(root, 'build', 'pyinstaller');
mkdirSync(outputDir, { recursive: true });
mkdirSync(buildDir, { recursive: true });

const manifest = path.join(root, 'backend', 'updates', 'manifest.json');
const separator = isWindows ? ';' : ':';
const args = [
  '-m',
  'PyInstaller',
  '--noconfirm',
  '--clean',
  '--onefile',
  '--name',
  'nyrplay-bridge',
  '--distpath',
  outputDir,
  '--workpath',
  buildDir,
  '--specpath',
  buildDir,
  '--paths',
  path.join(root, 'backend'),
  '--collect-all',
  'ytmusicapi',
  '--collect-all',
  'yt_dlp',
  '--add-data',
  `${manifest}${separator}updates`,
  path.join(root, 'backend', 'nyrplay_bridge_launcher.py'),
];

console.log(`Bundling NyrPlay bridge with ${python}`);
const result = spawnSync(python, args, { cwd: root, stdio: 'inherit' });

if (result.error) {
  console.error(`Could not start PyInstaller: ${result.error.message}`);
  console.error('Install it with: .venv/Scripts/python -m pip install pyinstaller');
  process.exit(1);
}
if (result.status !== 0) {
  console.error('PyInstaller failed. The backend binary was not bundled.');
  process.exit(result.status ?? 1);
}

const binary = path.join(outputDir, isWindows ? 'nyrplay-bridge.exe' : 'nyrplay-bridge');
console.log(`Bundled backend: ${binary}`);
console.log('Now run: npm run build:desktop');
