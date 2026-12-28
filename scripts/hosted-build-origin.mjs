/** The loopback door ports the App accepts from a `?door=` query (Plan PC-2). */
export const DIRECT_DOOR_PORT_MIN = 17340;
export const DIRECT_DOOR_PORT_MAX = 17349;

/** True for a loopback door port the App accepts from `?door=`. */
export function isAllowedDirectDoorPort(port) {
  return Number.isInteger(port) && port >= DIRECT_DOOR_PORT_MIN && port <= DIRECT_DOOR_PORT_MAX;
}

/**
 * The compiled switch for `?door=` selection: `'true'` only when the build was explicitly told a
 * door port (`ASTRID_APP_DIRECT_DOOR_PORT`), so an unflagged build keeps the query closed.
 */
export function resolveHostedDirectDoorQueryEnabled(env = process.env) {
  const raw = env.ASTRID_APP_DIRECT_DOOR_PORT;
  return raw !== undefined && raw !== null && String(raw).trim() !== '' ? 'true' : '';
}

/**
 * Reads the `?door=<port>` Runtime selection out of a location search string. A repeated or
 * non-whitelisted value throws, so a mistyped door never silently reaches a port.
 */
export function parseDirectDoorQueryPort(search) {
  const params = new URLSearchParams(typeof search === 'string' ? search.replace(/^\?/, '') : '');
  const values = params.getAll('door');
  if (values.length === 0) return { present: false, port: null };
  if (values.length > 1) {
    throw new Error(`?door= must appear at most once, got ${values.length} values`);
  }
  const raw = values[0];
  if (!/^\d+$/.test(raw)) {
    throw new Error(`?door= must be a base-10 port in ${DIRECT_DOOR_PORT_MIN}..${DIRECT_DOOR_PORT_MAX}, got "${raw}"`);
  }
  const port = Number(raw);
  if (!isAllowedDirectDoorPort(port)) {
    throw new Error(`?door= port must be in ${DIRECT_DOOR_PORT_MIN}..${DIRECT_DOOR_PORT_MAX}, got "${raw}"`);
  }
  return { present: true, port };
}

export function resolveHostedRuntimeOrigin(env = process.env) {
  const rawPort = env.ASTRID_APP_DIRECT_DOOR_PORT?.trim();
  const port = rawPort ? Number(rawPort) : 17340;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`ASTRID_APP_DIRECT_DOOR_PORT must be a valid TCP port, got "${rawPort}"`);
  }
  return `http://127.0.0.1:${port}`;
}
