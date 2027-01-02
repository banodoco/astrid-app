/**
 * A strict JSON reader that keeps what `JSON.parse` loses: whether a number was written as an integer.
 *
 * Runtime reads a live scene's package JSON with Python's `json` module and then requires real integer types
 * (`type(x) is int`), so `1.0` and `1e0` are not the integer 1 there. `JSON.parse` returns the same number for all of
 * them, so integer-spelled tokens come back here as `bigint` and every other number as a `number`; strings, booleans,
 * `null`, arrays and objects are returned as usual. Like Python's reader, a later duplicate key wins; unlike it,
 * `NaN`/`Infinity`/`-Infinity` are errors (Runtime refuses them through `parse_constant`).
 */
export type KindedJson = null | boolean | string | number | bigint | KindedJson[] | { [key: string]: KindedJson };

const MAX_DEPTH = 500;
const INTEGER = /^-?(?:0|[1-9]\d*)$/;
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export function parseJsonKeepingIntegers(text: string): KindedJson {
  let index = 0;
  const fail = (message: string): never => { throw new SyntaxError(`${message} at position ${index}`); };
  const skip = () => { while (index < text.length && ' \t\n\r'.includes(text[index]!)) index += 1; };

  const string = (): string => {
    index += 1;
    let out = '';
    for (;;) {
      if (index >= text.length) fail('Unterminated string');
      const char = text[index]!;
      if (char === '"') { index += 1; return out; }
      if (char < ' ') fail('Invalid control character in string');
      if (char !== '\\') { out += char; index += 1; continue; }
      const escape = text[index + 1];
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (escape !== undefined && escape in simple) { out += simple[escape]; index += 2; continue; }
      if (escape === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(index + 2, index + 6))) {
        out += String.fromCharCode(parseInt(text.slice(index + 2, index + 6), 16));
        index += 6;
        continue;
      }
      fail('Invalid escape');
    }
  };

  const value = (depth: number): KindedJson => {
    if (depth > MAX_DEPTH) fail('JSON is nested too deeply');
    skip();
    const char = text[index];
    if (char === '{') {
      index += 1;
      const object: { [key: string]: KindedJson } = {};
      skip();
      if (text[index] === '}') { index += 1; return object; }
      for (;;) {
        skip();
        if (text[index] !== '"') fail('Expected a string key');
        const key = string();
        skip();
        if (text[index] !== ':') fail('Expected ":"');
        index += 1;
        Object.defineProperty(object, key, { value: value(depth + 1), enumerable: true, writable: true, configurable: true });
        skip();
        if (text[index] === ',') { index += 1; continue; }
        if (text[index] === '}') { index += 1; return object; }
        fail('Expected "," or "}"');
      }
    }
    if (char === '[') {
      index += 1;
      const array: KindedJson[] = [];
      skip();
      if (text[index] === ']') { index += 1; return array; }
      for (;;) {
        array.push(value(depth + 1));
        skip();
        if (text[index] === ',') { index += 1; continue; }
        if (text[index] === ']') { index += 1; return array; }
        fail('Expected "," or "]"');
      }
    }
    if (char === '"') return string();
    for (const [word, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, index)) { index += word.length; return result; }
    }
    const token = /^[-+0-9.eE]+/.exec(text.slice(index, index + 4096))?.[0] ?? '';
    if (!NUMBER.test(token)) return fail('Unexpected token');
    index += token.length;
    return INTEGER.test(token) ? BigInt(token) : Number(token);
  };

  if (text.charCodeAt(0) === 0xfeff) fail('Unexpected BOM');
  const result = value(0);
  skip();
  if (index !== text.length) fail('Unexpected trailing characters');
  return result;
}
