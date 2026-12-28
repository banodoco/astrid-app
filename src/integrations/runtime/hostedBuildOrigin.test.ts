import { describe, expect, it } from 'vitest';
import {
  DIRECT_DOOR_PORT_MAX,
  DIRECT_DOOR_PORT_MIN,
  isAllowedDirectDoorPort,
  parseDirectDoorQueryPort,
  resolveHostedDirectDoorQueryEnabled,
  resolveHostedRuntimeOrigin,
} from '../../../scripts/hosted-build-origin.mjs';

describe('hosted build Runtime origin', () => {
  it('keeps production builds on the default door port', () => {
    expect(resolveHostedRuntimeOrigin({})).toBe('http://127.0.0.1:17340');
  });

  it('uses the direct journey door port override', () => {
    expect(resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).toBe('http://127.0.0.1:17341');
  });

  it('rejects invalid door port overrides', () => {
    expect(() => resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: '0' })).toThrow(/valid TCP port/);
  });
});

describe('direct door query gate', () => {
  it('pins the loopback door port whitelist to 17340..17349', () => {
    expect([DIRECT_DOOR_PORT_MIN, DIRECT_DOOR_PORT_MAX]).toEqual([17340, 17349]);
    for (const port of [17339, 17340, 17345, 17349, 17350, 8080, 0, -1, 17340.5]) {
      expect(isAllowedDirectDoorPort(port), String(port)).toBe(port >= 17340 && port <= 17349 && Number.isInteger(port));
    }
  });

  it('enables ?door= only when ASTRID_APP_DIRECT_DOOR_PORT is explicitly set', () => {
    expect(resolveHostedDirectDoorQueryEnabled({})).toBe('');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: '' })).toBe('');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: '   ' })).toBe('');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).toBe('true');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: 17341 })).toBe('true');
  });

  it('reads a single whitelisted base-10 ?door= port, and nothing else', () => {
    expect(parseDirectDoorQueryPort('')).toEqual({ present: false, port: null });
    expect(parseDirectDoorQueryPort('?x=1')).toEqual({ present: false, port: null });
    expect(parseDirectDoorQueryPort('?door=17340')).toEqual({ present: true, port: 17340 });
    expect(parseDirectDoorQueryPort('?door=17349')).toEqual({ present: true, port: 17349 });
  });

  it('refuses a disallowed, malformed or repeated ?door= port', () => {
    for (const search of ['?door=17339', '?door=17350', '?door=8080', '?door=abc', '?door=',
      '?door=17340.0', '?door=+17340', '?door=17341&door=17342']) {
      expect(() => parseDirectDoorQueryPort(search), search).toThrow(/\?door=/);
    }
  });
});
