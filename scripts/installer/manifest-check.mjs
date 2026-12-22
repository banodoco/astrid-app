import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseInstallManifest } from './manifest-schema.mjs';
import { checkManifest } from './pin.mjs';

// The bootstraps fetch uv and Python at fixed versions; the manifest must name the same ones, or a
// fresh install downloads a tool the manifest never vouched for. Same rule `manifest.test.mjs` checks.
const defaultBootstrapDir = fileURLToPath(new URL('./bootstrap/', import.meta.url));

export function bootstrapPinMismatches(manifest, posix, powershell) {
  const uv = manifest?.tools?.uv?.version;
  const python = manifest?.tools?.python?.version;
  const pins = [
    ['install', 'uv', posix.match(/^UV_VERSION=(\S+)$/m)?.[1], uv],
    ['install', 'Python', posix.match(/^PYTHON_VERSION=(\S+)$/m)?.[1], python],
    ['install.ps1', 'uv', powershell.match(/\$UvVersion = '([^']+)'/)?.[1], uv],
    ['install.ps1', 'Python', powershell.match(/\$PythonVersion = '([^']+)'/)?.[1], python],
  ];
  return pins
    .filter(([, , found, named]) => found !== named)
    .map(([file, tool, found, named]) => `${file} pins ${tool} ${found ?? '(missing)'} but the manifest names ${named ?? '(missing)'}`);
}

export async function checkBootstrapPins(manifest, dir = defaultBootstrapDir) {
  const [posix, powershell] = await Promise.all([
    readFile(path.join(dir, 'install'), 'utf8'),
    readFile(path.join(dir, 'install.ps1'), 'utf8'),
  ]);
  const mismatches = bootstrapPinMismatches(manifest, posix, powershell);
  if (mismatches.length) throw new Error(`install-manifest.json tools disagree with the bootstraps in ${dir}: ${mismatches.join('; ')}`);
  return `Manifest tools match the bootstraps in ${dir}.`;
}

/** The one manifest check: the schema, then the Agent/Runtime pins, then the bootstrap tool pins. */
export async function checkManifestFile(file, { bootstrapDir = defaultBootstrapDir } = {}) {
  const manifest = parseInstallManifest(JSON.parse(await readFile(file, 'utf8')));
  const pinMessage = await checkManifest(manifest);
  const bootstrapMessage = await checkBootstrapPins(manifest, bootstrapDir);
  return `${pinMessage}\n${bootstrapMessage}`;
}

async function main() {
  const args = process.argv.slice(2);
  let bootstrapDir = defaultBootstrapDir;
  const at = args.indexOf('--bootstrap-dir');
  if (at !== -1) {
    if (!args[at + 1]) throw new Error('--bootstrap-dir needs a directory');
    bootstrapDir = path.resolve(args[at + 1]);
    args.splice(at, 2);
  }
  if (args.length !== 1) throw new Error('Usage: node scripts/installer/manifest-check.mjs <manifest.json> [--bootstrap-dir <dir>]');
  process.stdout.write(`${await checkManifestFile(path.resolve(args[0]), { bootstrapDir })}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
