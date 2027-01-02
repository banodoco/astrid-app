import { describe, expect, it } from 'vitest';
import { parseJsonKeepingIntegers } from './strict-json-kinds.ts';

describe('parseJsonKeepingIntegers', () => {
  it('tells integer spellings from float spellings, as Python json does', () => {
    expect(parseJsonKeepingIntegers('[1, -0, 10, 1.0, 1e0, 1E2, -2.5e-1, 12345678901234567890]')).toEqual(
      [1n, 0n, 10n, 1, 1, 100, -0.25, 12345678901234567890n]);
  });

  it('parses structures, escapes and duplicate keys like JSON.parse (last key wins)', () => {
    const text = '{"a":[true,false,null,"x\\n\\u00e9\\ud83d\\ude00"],"b":{"c":1},"a":"last","__proto__":2}';
    const parsed = parseJsonKeepingIntegers(text) as Record<string, unknown>;
    expect(parsed.a).toBe('last');
    expect(parsed.b).toEqual({ c: 1n });
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toContain('__proto__');
  });

  it.each(['NaN', 'Infinity', '-Infinity', '01', '1.', '.5', '+1', '[1,]', '{"a":1,}', '{"a" 1}', '"\u0001"', '"\\x"', '[1] x', '', '\ufeff{}', "{'a':1}"])(
    'refuses %j', (text) => {
      expect(() => parseJsonKeepingIntegers(text)).toThrow(SyntaxError);
    });

  it('refuses nesting deeper than it will recurse', () => {
    expect(() => parseJsonKeepingIntegers('['.repeat(600) + ']'.repeat(600))).toThrow('nested too deeply');
  });
});
