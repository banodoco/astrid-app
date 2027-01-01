// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { clipCopyPreviewStatus } from '../runtime/clipCopyPreviewStatus';
import { EditorRuntimeRoot } from './EditorRuntimeRoot';
import { PropertiesPanelBody } from '../components/PropertiesPanel/PropertiesPanelBody';
import { RenderedClipSequence } from '../compositions/VisualClip';

// Public entry points must initialize on their own. Installed services can
// still be loaded later by an installed provider or an explicit export.
vi.mock('../runtime/renderPlanner', () => { throw new Error('Preview loaded the export planner'); });
vi.mock('../runtime/extensionContextFactory', () => { throw new Error('Preview loaded extension activation'); });
vi.mock('../components/PropertiesPanel/PropertiesPanel', () => { throw new Error('Preview loaded the installed inspector'); });

it('loads the shared editor, inspector and clip preview without installed services', () => {
  expect(EditorRuntimeRoot).toBeTypeOf('function');
  expect(PropertiesPanelBody).toBeDefined();
  expect(RenderedClipSequence).toBeDefined();
  expect(clipCopyPreviewStatus('clip-a', 'current')).toBeNull();
  expect(clipCopyPreviewStatus('clip-a', 'preview-fallback')).toEqual({
    materialRefId: 'clip-a', state: 'stale', detail: { quality: 'route-incompatible' },
  });
});
