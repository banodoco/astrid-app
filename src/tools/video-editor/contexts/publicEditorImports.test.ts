// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { clipCopyPreviewStatus } from '../runtime/clipCopyPreviewStatus';
import { EditorRuntimeRoot } from './EditorRuntimeRoot';
import { PropertiesPanelBody } from '../components/PropertiesPanel/PropertiesPanelBody';
import { RenderedClipSequence } from '../compositions/VisualClip';

// Public entry points must initialize on their own. Installed services can
// still be loaded later by an installed provider or an explicit export.
vi.mock('@/integrations/runtime/client', () => { throw new Error('Preview loaded the Runtime client'); });
vi.mock('../runtime/families/familyAdapterRegistry', () => { throw new Error('Preview registered installed adapters'); });
vi.mock('./installedEditorServices', () => { throw new Error('Preview loaded installed authoring services'); });
vi.mock('../runtime/processes/ProcessManager', () => { throw new Error('Preview loaded process management'); });
vi.mock('../runtime/liveDataRegistry', () => { throw new Error('Preview loaded live data services'); });
vi.mock('../runtime/agentToolRegistry', () => { throw new Error('Preview loaded agent tools'); });
vi.mock('../hooks/useAssetOperations', () => { throw new Error('Preview loaded asset upload and registration'); });
vi.mock('../hooks/useClipEditing', () => { throw new Error('Preview loaded clip editing'); });
vi.mock('../hooks/useClipResize', () => { throw new Error('Preview loaded clip resizing'); });
vi.mock('../hooks/useExternalDrop', () => { throw new Error('Preview loaded media drops'); });
vi.mock('../hooks/useTimelineTrackManagement', () => { throw new Error('Preview loaded track management'); });
vi.mock('../hooks/useTimelineSave', () => { throw new Error('Preview loaded the save session'); });
vi.mock('../hooks/useTimelinePersistence', () => { throw new Error('Preview loaded the write queue'); });
vi.mock('../hooks/useRenderState', () => { throw new Error('Preview loaded the export queue'); });
vi.mock('../hooks/useProjectTranscriptHost', () => { throw new Error('Preview loaded transcript authoring'); });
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
