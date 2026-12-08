import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

const coreFiles = [
  'config.py',
  'db.py',
  'auth_service.py',
  'profile_service.py',
  'firebase_token.py',
  'otp_service.py',
  'karaoke_service.py',
  'main.py',
];
const packageDir = path.join(root, 'backend', 'nyrplay_bridge');
const digest = createHash('sha256');
for (const name of coreFiles) {
  const filePath = path.join(packageDir, name);
  digest.update(Buffer.from(name, 'utf8'));
  digest.update(Buffer.from([0]));
  if (existsSync(filePath)) {
    const normalized = readFileSync(filePath).toString('utf8').replace(/\r\n/g, '\n');
    digest.update(Buffer.from(normalized, 'utf8'));
  }
  digest.update(Buffer.from([0]));
}
const sourceHash = digest.digest('hex').slice(0, 16);

function readPublicEnvValue(keys) {
  for (const key of keys) {
    const val = (process.env[key] || '').trim();
    if (val) return val;
  }
  const envFiles = [path.join(root, '.env.local'), path.join(root, '.env')];
  for (const file of envFiles) {
    if (!existsSync(file)) continue;
    const found = {};
    const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('export ')) line = line.slice(7).trimStart();
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      if (!keys.includes(key)) continue;
      const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '').trim();
      if (val) found[key] = val;
    }
    for (const key of keys) {
      if (found[key]) return found[key];
    }
  }
  return '';
}

const OTP_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const PROJECT_ID_RE = /^[a-z0-9-]{4,64}$/;
const rawOtpUrl = readPublicEnvValue(['NYRPLAY_OTP_URL', 'VITE_NYRPLAY_OTP_URL']);
const rawProjectId = readPublicEnvValue(['FIREBASE_PROJECT_ID', 'VITE_FIREBASE_PROJECT_ID']);
const otpUrl = OTP_URL_RE.test(rawOtpUrl) ? rawOtpUrl : undefined;
const firebaseProjectId = PROJECT_ID_RE.test(rawProjectId) ? rawProjectId : undefined;

const buildMeta = {
  bridgeVersion: '2.0.0',
  buildId: `pkg-${sourceHash}`,
  runtimeMode: 'packaged',
  schemaVersion: 2,
  builtAt: new Date().toISOString(),
  ...(otpUrl ? { otpUrl } : {}),
  ...(firebaseProjectId ? { firebaseProjectId } : {}),
};
const stagedMetaPath = path.join(buildDir, 'bridge-build.json');
const outputMetaPath = path.join(outputDir, 'bridge-build.json');
writeFileSync(stagedMetaPath, `${JSON.stringify(buildMeta, null, 2)}\n`, 'utf8');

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
  '--collect-all',
  'jwt',
  '--collect-all',
  'cryptography',
  '--collect-all',
  'cffi',
  '--hidden-import',
  '_cffi_backend',
  '--add-data',
  `${manifest}${separator}updates`,
  '--add-data',
  `${stagedMetaPath}${separator}nyrplay_bridge`,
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

writeFileSync(outputMetaPath, `${JSON.stringify(buildMeta, null, 2)}\n`, 'utf8');
const binary = path.join(outputDir, isWindows ? 'nyrplay-bridge.exe' : 'nyrplay-bridge');
console.log(
  `Bundled backend: ${binary} (buildId=${buildMeta.buildId}, otpUrlConfigured=${Boolean(otpUrl)}, firebaseProjectConfigured=${Boolean(firebaseProjectId)})`,
);
console.log('Now run: npm run build:desktop');
