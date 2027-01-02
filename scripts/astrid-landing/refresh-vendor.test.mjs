import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'refresh-vendor.mjs');
const catalog = (descriptors) => `export const X = Object.freeze(\n${JSON.stringify(descriptors, null, 2)}\n);\n`;

/** A one-commit Astrid stand-in with a required local pack and an optional UI pack that may be absent. */
function fixture({ withWorlds, editorCatalogNamesWorlds }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-vendor-test-'));
  const repo = path.join(root, 'astrid');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  fs.mkdirSync(repo);
  put('LICENSE', 'license\n');
  put('astrid/packs/local/shared/a.ts', 'export const a = 1;\n');
  put('astrid/packs/rendering/elements/catalog.ts', catalog([{ packId: 'rendering', kind: 'effect', id: 'x' }]));
  put('astrid/tools/catalog.json', JSON.stringify({ tools: [] }));
  put('astrid/packs/rendering/editor/catalog.ts', editorCatalogNamesWorlds
    ? "import ext from '@astrid/packs/threejs_worlds/ui/live/extension';\nexport default ext;\n"
    : 'export default null;\n');
  if (withWorlds) put('astrid/packs/threejs_worlds/ui/live/extension.tsx', 'export default {};\n');
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'astrid');
  const declared = {
    schema: 'astrid-vendor-files/v1',
    license: 'LICENSE',
    directories: [
      { path: 'astrid/packs/local/shared', extensions: ['.ts'] },
      { path: 'astrid/packs/rendering/editor', extensions: ['.ts'] },
      { path: 'astrid/packs/threejs_worlds/ui', optional: true, extensions: ['.ts', '.tsx'] },
    ],
    files: [],
    tool_catalog: 'astrid/tools/catalog.json',
    public_catalog: {
      output: 'astrid/packs/rendering/elements/public-catalog.ts',
      source: 'astrid/packs/rendering/elements/catalog.ts',
      selections: [{ packId: 'rendering', kind: 'effect', id: 'x' }],
    },
  };
  fs.writeFileSync(path.join(root, 'files.json'), JSON.stringify(declared));
  const run = () => execFileSync('node', [
    script, '--astrid-repo', repo, '--commit', 'HEAD', '--files', path.join(root, 'files.json'),
    '--destination', path.join(root, 'out'),
  ], { stdio: 'pipe' });
  return { root, run, out: path.join(root, 'out') };
}

test('an optional UI pack that is physically absent refreshes without handwritten edits', () => {
  const { root, run, out } = fixture({ withWorlds: false, editorCatalogNamesWorlds: false });
  try {
    run();
    assert.equal(fs.existsSync(path.join(out, 'astrid/packs/threejs_worlds')), false);
    assert.ok(fs.existsSync(path.join(out, 'astrid/packs/rendering/editor/catalog.ts')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an optional UI pack that is present is vendored with its catalog import', () => {
  const { root, run, out } = fixture({ withWorlds: true, editorCatalogNamesWorlds: true });
  try {
    run();
    assert.ok(fs.existsSync(path.join(out, 'astrid/packs/threejs_worlds/ui/live/extension.tsx')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a catalog that still imports an absent pack stops the refresh instead of the app build', () => {
  const { root, run } = fixture({ withWorlds: false, editorCatalogNamesWorlds: true });
  try {
    assert.throws(run, (error) => /@astrid\/packs\/threejs_worlds\/ui\/live\/extension/.test(String(error.stderr)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
