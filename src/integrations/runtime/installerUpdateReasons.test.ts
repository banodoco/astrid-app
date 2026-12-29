import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGENT_REASON_CODES_SHOWN_ELSEWHERE,
  INSTALLER_REASON_WIRE_CODES,
  INSTALLER_UPDATE_REASON_MESSAGES,
} from './installerUpdateReasons.ts';

// The Agent owns the installer reason enum (astrid/installer/outcome.py -> REASONS) and exports its JSON Schema
// next to it. This page's table stays a stated subset of that schema: every page reason maps to an Agent wire code
// or is declared the page's own, and every Agent code is classified here. A reason added on either side alone
// therefore fails these tests, so the App never grows a second, unchecked source of truth for the reasons.

const ROOT = path.resolve(__dirname, '../../..');
const SCHEMA = path.join(
  process.env.ASTRID_AGENT_CHECKOUT ?? path.resolve(ROOT, '..', 'astrid-agent'),
  'astrid/installer/reasons.schema.json',
);

/** The wire codes the Agent's exported schema declares. */
function agentReasonCodes(): string[] {
  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8')) as {
    properties: { reasons: { propertyNames: { enum: string[] } } };
  };
  return schema.properties.reasons.propertyNames.enum;
}

describe('the installer reason table matches the Agent export', () => {
  it('the Agent checkout is present, so the reason codes can be read (a missing checkout fails)', () => {
    expect(existsSync(SCHEMA), SCHEMA).toBe(true);
  });

  it('classifies exactly the Agent wire codes: as a page reason, or as one stated from stronger evidence', () => {
    const mapped = Object.values(INSTALLER_REASON_WIRE_CODES).filter((code): code is string => code !== null);
    const classified = [...mapped, ...AGENT_REASON_CODES_SHOWN_ELSEWHERE].sort();
    expect(classified).toEqual([...agentReasonCodes()].sort());
    // The two lists are disjoint: a code is presented as a page reason or stated elsewhere, never both.
    expect(new Set(classified).size).toBe(classified.length);
  });

  it("maps every page reason to an Agent wire code, or declares it the page's own", () => {
    const agent = new Set(agentReasonCodes());
    for (const [reason, wire] of Object.entries(INSTALLER_REASON_WIRE_CODES)) {
      if (wire !== null) expect(agent.has(wire), `${reason} -> ${wire}`).toBe(true);
    }
  });

  it('keeps the mapping in step with the page table it describes', () => {
    expect(Object.keys(INSTALLER_REASON_WIRE_CODES).sort()).toEqual(Object.keys(INSTALLER_UPDATE_REASON_MESSAGES).sort());
  });
});
