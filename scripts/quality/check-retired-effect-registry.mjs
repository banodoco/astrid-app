#!/usr/bin/env node

/**
 * Retired effect-registry tombstone gate (docs/governance/contracts/compatibility-shims.md).
 *
 * Move B replaced the module-singleton effect registry with provider-scoped `EffectRegistry` instances and deleted the
 * `getEffectRegistry`/`replaceEffectRegistry` accessors, their `DynamicEffectRegistry`/`DynamicSequenceRegistry`
 * subclasses, and the `runtime-components/DynamicComponentRegistry.ts` base. This gate fails if any of those symbols or
 * modules is exported again under `src/tools/video-editor/`, so re-adding one cannot silently pass `npm run test:arch`.
 */
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const scopedDir = path.join(rootDir, 'src/tools/video-editor');

const RETIRED_EXPORTS = [
  'getEffectRegistry',
  'replaceEffectRegistry',
  'DynamicEffectRegistry',
  'DynamicSequenceRegistry',
  'DynamicComponentRegistry',
];

/** The retired module itself, if it is ever restored. */
const RETIRED_MODULES = [
  'src/tools/video-editor/runtime-components/DynamicComponentRegistry.ts',
  'src/tools/video-editor/runtime-components/DynamicComponentRegistry.tsx',
];

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) {
    return files;
  }

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, files);
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    if (!fullPath.endsWith('.ts') && !fullPath.endsWith('.tsx')) {
      continue;
    }

    if (fullPath.endsWith('.test.ts') || fullPath.endsWith('.test.tsx')) {
      continue;
    }

    files.push(fullPath);
  }

  return files;
}

const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The retired names this file exports, whether by declaration, redeclaration, or named export (with or without alias). */
function retiredExportsIn(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const found = new Set();

  for (const name of RETIRED_EXPORTS) {
    const token = escape(name);
    const declares = new RegExp(
      `export\\s+(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(?:const|let|var|function|class|interface|type|enum)\\s+${token}\\b`,
    );
    const defaultDeclares = new RegExp(`export\\s+default\\s+(?:abstract\\s+)?(?:class|function)\\s+${token}\\b`);
    if (declares.test(content) || defaultDeclares.test(content)) {
      found.add(name);
    }

    for (const match of content.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
      for (const specifier of match[1].split(',')) {
        const parts = specifier.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
        const local = parts[0]?.trim();
        const exported = (parts[1] ?? parts[0])?.trim();
        if (local === name || exported === name) {
          found.add(name);
        }
      }
    }
  }

  return [...found].sort();
}

const failures = [];

for (const retiredModule of RETIRED_MODULES) {
  if (fs.existsSync(path.join(rootDir, retiredModule))) {
    failures.push({ file: retiredModule, names: ['<retired module restored>'] });
  }
}

for (const filePath of walk(scopedDir)) {
  const names = retiredExportsIn(filePath);
  if (names.length > 0) {
    failures.push({ file: path.relative(rootDir, filePath), names });
  }
}

if (failures.length > 0) {
  console.error('[retired-effect-registry] FAILED: a retired effect-registry symbol or module is exported again.');
  for (const failure of failures) {
    console.error(`  - ${failure.file}: ${failure.names.join(', ')}`);
  }
  console.error('  Canonical replacement: provider-scoped EffectRegistry instances (see docs/governance/contracts/compatibility-shims.md).');
  process.exit(1);
}

console.log('[retired-effect-registry] OK: Move B retired effect-registry symbols and modules are absent.');
