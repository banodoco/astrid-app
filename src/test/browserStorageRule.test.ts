import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { browserStorageMessage } from '../../eslint-rules/browserStorageRule.js';

const repoRoot = process.cwd();
const fixturesDir = path.join(repoRoot, 'eslint-rules', '__fixtures__');
const invalidFixture = path.join(fixturesDir, 'browser-storage.invalid.ts');
const validFixture = path.join(fixturesDir, 'browser-storage.valid.ts');

function lintFixture(file: string) {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: path.join(repoRoot, 'eslint.config.js'),
    ignore: false,
  });
  return eslint.lintFiles([file]).then(([result]) => result);
}

describe('browser-storage lint rule (S35-2dL)', () => {
  it('flags each direct browser-storage access in the invalid fixture', async () => {
    const result = await lintFixture(invalidFixture);
    const matches = result.messages.filter((message) => message.message === browserStorageMessage);
    expect(matches).toHaveLength(2);
  });

  it('accepts the valid fixture that uses the sanctioned wrapper', async () => {
    const result = await lintFixture(validFixture);
    const matches = result.messages.filter((message) => message.message === browserStorageMessage);
    expect(matches).toEqual([]);
  });
});
