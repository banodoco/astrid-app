import { expect, it } from 'vitest';
import InstalledEditorReporter, { title } from '../../../config/testing/installed-editor-reporter.mjs';

function report(change: { result?: string; count?: number; outcome?: string; retry?: number; run?: string; expected?: string } = {}) {
  const guard = new InstalledEditorReporter();
  const result = { status: change.result ?? 'passed', retry: change.retry ?? 0, errors: [] };
  const test = {
    title, annotations: [], retries: 0, expectedStatus: change.expected ?? 'passed',
    results: [result], outcome: () => change.outcome ?? 'expected',
  };
  const cases = Array.from({ length: change.count ?? 1 }, () => test);
  guard.onBegin({ workers: 1 }, { allTests: () => cases });
  for (const found of cases) guard.onTestEnd(found, result);
  return guard.onEnd({ status: change.run ?? 'passed' }).status;
}

it('reporter pass', () => expect(report()).toBe('passed'));
it('reporter failure', () => expect(report({ result: 'failed' })).toBe('failed'));
it('reporter skip', () => expect(report({ result: 'skipped' })).toBe('failed'));
it('reporter flaky', () => expect(report({ outcome: 'flaky' })).toBe('failed'));
it('reporter retry', () => expect(report({ retry: 1 })).toBe('failed'));
it('reporter zero-result', () => expect(report({ count: 0 })).toBe('failed'));
it('reporter unexpected', () => {
  expect(report({ count: 2 })).toBe('failed');
  expect(report({ expected: 'failed' })).toBe('failed');
});
it('reporter interrupted', () => expect(report({ run: 'interrupted' })).toBe('failed'));
