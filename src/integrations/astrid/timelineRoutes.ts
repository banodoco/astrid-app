/**
 * Timeline list route of the Astrid workspace (`GET /v1/projects/:p/timelines`).
 *
 * Placement reads and writes never ride a timeline route here: the document head (config and registry)
 * is read and published only through `RuntimeDataProvider` (`loadTimeline`, `loadAssetRegistry`,
 * `saveTimelineAtHead`). `GET /v1/projects/:p/timelines/:t` answers the public timeline resource without
 * either, so this module deliberately offers no load and no save.
 */

import type { AstridBridgeTransport } from './transport.ts';
import { bridgeTimelinesSchema, type BridgeTimelinesPayload } from '@/tools/video-editor/data/bridgeContract.ts';
import { astridTimelineCollectionPath } from './workspaceV1.ts';
import { withExpectedAuthority, type RuntimeAuthorityProvider } from './runtimeAuthority.ts';

export type TimelineRoutesOptions = {
  /** The project slug every timeline route is scoped under. */
  projectSlug: string;
  /** The verified Runtime authority a timeline enumeration is bound to; the Runtime refuses the list without it. */
  authority: RuntimeAuthorityProvider;
};

export class AstridLocalTimelineRoutes {
  private readonly transport: AstridBridgeTransport;
  private readonly projectSlug: string;
  private readonly authority: RuntimeAuthorityProvider;

  constructor(transport: AstridBridgeTransport, options: TimelineRoutesOptions) {
    this.transport = transport;
    this.projectSlug = options.projectSlug;
    this.authority = options.authority;
  }

  /** All timelines of the project (identity, slugs, default flag); every cursor page is read under one verified authority. */
  async list(): Promise<BridgeTimelinesPayload> {
    const authority = await this.authority();
    const timelines: NonNullable<BridgeTimelinesPayload['timelines']> = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    let first: BridgeTimelinesPayload | undefined;
    do {
      const query = new URLSearchParams({ limit: '200' });
      if (cursor !== undefined) query.set('cursor', cursor);
      const payload = await this.transport.requestJson(
        `${astridTimelineCollectionPath(this.projectSlug)}?${withExpectedAuthority(query, authority)}`,
        {},
        bridgeTimelinesSchema,
        'timeline list',
      );
      const wire = payload as BridgeTimelinesPayload & { items?: BridgeTimelinesPayload['timelines']; next_cursor?: string | null };
      first ??= wire;
      timelines.push(...(wire.items ?? []));
      cursor = typeof wire.next_cursor === 'string' ? wire.next_cursor : undefined;
      if (cursor !== undefined) {
        if (seenCursors.has(cursor)) throw new Error(`Astrid timeline pagination repeated cursor ${cursor}`);
        seenCursors.add(cursor);
      }
    } while (cursor !== undefined);
    return { ...first, timelines };
  }
}
