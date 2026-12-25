import { describe, expect, it } from 'vitest';
import {
  buildAstridAgentContextSnapshot,
  serializeAstridAgentContext,
} from './astridAgentContext.ts';
import { buildAstridAgentElementContext } from './element-contract.ts';

describe('Astrid App editor context for Astrid', () => {
  it('keeps the project and timeline explicit without dumping the asset registry', () => {
    const snapshot = buildAstridAgentContextSnapshot({
      tool: 'video-editor',
      projectId: 'project-1',
      projectSlug: 'astrid-intro',
      timelineId: 'timeline-1',
      timelineName: 'Main',
      timelineSummary: {
        configVersion: 8,
        trackCount: 3,
        clipCount: 12,
        assetCount: 9,
        duration: 24.5,
      },
      deepLink: 'http://127.0.0.1:2222/tools/video-editor?project=astrid-intro&timeline=timeline-1',
    }, [{
      clipId: 'clip-1',
      url: 'http://127.0.0.1:2222/private-media.mp4',
      mediaType: 'video',
      generationId: 'generation-1',
      trackId: 'track-1',
      at: 4,
      duration: 2,
    }]);

    expect(snapshot).toMatchObject({
      schema: 'astrid.editor-context/v1',
      project: { id: 'project-1', slug: 'astrid-intro' },
      timeline: {
        id: 'timeline-1',
        name: 'Main',
        summary: {
          config_version: 8,
          track_count: 3,
          clip_count: 12,
          asset_count: 9,
          duration: 24.5,
        },
      },
      editor: { tool: 'video-editor' },
      selection: {
        clip_ids: ['clip-1'],
        assets: [{ clip_id: 'clip-1', generation_id: 'generation-1', track_id: 'track-1' }],
      },
      tool_access: {
        authority: 'astrid-runtime',
        families: ['projects', 'timelines', 'media', 'tasks', 'runs', 'elements'],
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('private-media.mp4');
  });

  it('carries project-only scope on each turn and refreshes after a project switch', () => {
    const context = { tool: 'video-editor' as const, projectId: 'project-1', projectSlug: 'first', timelineId: null, timelineName: null };
    const first = buildAstridAgentContextSnapshot(context);
    const followup = buildAstridAgentContextSnapshot(context);
    const switched = buildAstridAgentContextSnapshot({ ...context, projectId: 'project-2', projectSlug: 'second' });
    expect(first.project).toEqual({ id: 'project-1', slug: 'first' });
    expect(followup.project).toEqual(first.project);
    expect(first.timeline.id).toBeNull();
    expect(first.request_id).not.toBe(followup.request_id);
    expect(switched.project).toEqual({ id: 'project-2', slug: 'second' });
    expect(switched.context_revision).not.toBe(first.context_revision);
    expect(serializeAstridAgentContext(switched)).not.toContain('project-1');
  });

  it('includes compact element catalog, selected cuts, and typed operations', () => {
    const snapshot = buildAstridAgentContextSnapshot({
      tool: 'video-editor',
      projectId: 'project-1',
      projectSlug: 'astrid-intro',
      timelineId: 'timeline-1',
      timelineName: 'Main',
      timelineSummary: {
        configVersion: 8,
        trackCount: 3,
        clipCount: 12,
        assetCount: 9,
        duration: 24.5,
      },
      elementContext: buildAstridAgentElementContext({
        effects: [{ id: 'glow', name: 'Glow', code: 'function Glow() { return null; }' }],
        clips: [
          { id: 'clip-1', trackId: 'picture', at: 0, duration: 2 },
          { id: 'clip-2', trackId: 'picture', at: 2, duration: 2 },
        ],
      }),
    });

    expect(snapshot.elements?.catalog[0]).toMatchObject({ id: 'glow', kind: 'effect' });
    expect(snapshot.elements?.transitionCandidates[0]).toMatchObject({
      fromClipId: 'clip-1',
      toClipId: 'clip-2',
      adjacent: true,
    });
    expect(snapshot.elements?.operations.map((operation) => operation.name)).not.toContain('elements.create_draft');
    expect(snapshot.tool_access.instructions.join('\n')).toContain('timeline.set_clip_fade');
  });

  it('carries the focused panel, its live playhead and the output fps for the turn', () => {
    let playhead = 7.5;
    const editorContext = {
      tool: 'video-editor' as const,
      projectId: 'project-1',
      projectSlug: 'astrid-intro',
      timelineId: 'timeline-1',
      timelineName: 'Main',
      deepLink: 'https://app.test/editor?timeline=timeline-1',
      focusedPanelId: 'preview:side',
      focusedTimeReader: () => playhead,
      fpsReader: () => 30,
    };

    expect(buildAstridAgentContextSnapshot(editorContext).editor).toEqual({
      tool: 'video-editor',
      deep_link: 'https://app.test/editor?timeline=timeline-1',
      focused_panel_id: 'preview:side',
      focused_current_time: 7.5,
      fps: 30,
    });

    // Plan 24 `R1.12` — the readers are read per turn, not cached when the
    // editor registered: the next utterance must resolve the frame the focused
    // player is actually showing.
    playhead = 12.25;
    const next = buildAstridAgentContextSnapshot(editorContext);
    expect(next.editor.focused_current_time).toBe(12.25);
    expect(serializeAstridAgentContext(next)).toContain('"focused_current_time": 12.25');
  });

  it('reports no focused frame rather than a stale one, and keeps focus out of the revision', () => {
    let playhead: number | null = null;
    const base = {
      tool: 'video-editor' as const,
      projectId: 'project-1',
      projectSlug: 'astrid-intro',
      timelineId: 'timeline-1',
      timelineName: 'Main',
      focusedTimeReader: () => playhead,
    };

    const unfocused = buildAstridAgentContextSnapshot({ ...base, focusedPanelId: null, fpsReader: () => null });
    expect(unfocused.editor).toMatchObject({ focused_panel_id: null, focused_current_time: null, fps: null });
    // An editor context captured before these readers existed still serializes.
    expect(buildAstridAgentContextSnapshot({
      tool: 'video-editor', projectId: 'project-1', projectSlug: 'astrid-intro', timelineId: null, timelineName: null,
    }).editor).toMatchObject({ focused_panel_id: null, focused_current_time: null, fps: null });

    // Focus and the playhead move per turn; the revision identifies the
    // timeline document, so a moved playhead must not look like a document edit.
    playhead = 3;
    const moved = buildAstridAgentContextSnapshot({ ...base, focusedPanelId: 'preview:main', fpsReader: () => 30 });
    expect(moved.context_revision).toBe(unfocused.context_revision);
  });

  it('serializes a clearly delimited machine-readable block', () => {
    const serialized = serializeAstridAgentContext(buildAstridAgentContextSnapshot({
      tool: 'video-editor',
      projectId: null,
      projectSlug: 'demo',
      timelineId: 'timeline-1',
      timelineName: null,
    }));

    expect(serialized).toMatch(/^<astrid_editor_context>\n/);
    expect(serialized).toContain('"schema": "astrid.editor-context/v1"');
    expect(serialized).toMatch(/<\/astrid_editor_context>$/);
  });
});
