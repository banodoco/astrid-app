/**
 * Reads actor-private stroke drafts from Runtime. Edits are transient until
 * S35-2c-B supplies receiving-identity binding for private document writes.
 */
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { GenerationRow } from '@/domains/generation/types';
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError } from '@/integrations/runtime/generated';
import { useRuntimeConnectionSafe } from '@/integrations/runtime/RuntimeConnectionProvider';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import type { BrushStroke, StrokeCache } from './types';

const KIND = 'media.stroke-draft';
const EMPTY: StrokeCache = { inpaintStrokes: [], annotationStrokes: [], brushSize: 20 };

interface UseStrokePersistenceProps {
  media: GenerationRow;
  selectedProjectId: string | null;
  activeVariantId?: string | null;
  isInpaintMode: boolean;
}

interface UseStrokePersistenceReturn {
  inpaintStrokes: BrushStroke[];
  annotationStrokes: BrushStroke[];
  brushSize: number;
  setInpaintStrokes: React.Dispatch<React.SetStateAction<BrushStroke[]>>;
  setAnnotationStrokes: React.Dispatch<React.SetStateAction<BrushStroke[]>>;
  setBrushSize: (size: number) => void;
}

function isStroke(value: unknown): value is BrushStroke {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<BrushStroke>;
  return typeof s.id === 'string' && typeof s.isErasing === 'boolean'
    && typeof s.brushSize === 'number' && Number.isFinite(s.brushSize)
    && Array.isArray(s.points) && s.points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    && (s.shapeType === undefined || s.shapeType === 'line' || s.shapeType === 'rectangle')
    && (s.isFreeForm === undefined || typeof s.isFreeForm === 'boolean');
}

function parseStrokeDraft(content: unknown): StrokeCache {
  if (!content || typeof content !== 'object') return EMPTY;
  const value = content as Partial<StrokeCache>;
  if (!Array.isArray(value.inpaintStrokes) || !value.inpaintStrokes.every(isStroke)
    || !Array.isArray(value.annotationStrokes) || !value.annotationStrokes.every(isStroke)
    || typeof value.brushSize !== 'number' || !Number.isFinite(value.brushSize) || value.brushSize <= 0) return EMPTY;
  return { inpaintStrokes: value.inpaintStrokes, annotationStrokes: value.annotationStrokes, brushSize: value.brushSize };
}

async function readStrokeDraft(client: AstridRuntimeClient, projectId: string, mediaId: string, variantId: string | null) {
  const identity = await client.getRecoverableIdentity();
  const id = KIND + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, projectId, mediaId, variantId]));
  let data = EMPTY;
  try {
    const doc = await client.getDocument(projectId, id);
    if (doc.document_id !== id || doc.project_id !== projectId || doc.kind !== KIND
      || !Number.isSafeInteger(doc.version) || doc.version < 1) throw new Error('Stroke draft document scope changed');
    data = parseStrokeDraft(doc.content);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  const current = await client.getRecoverableIdentity();
  if (current.actorId !== identity.actorId || current.realmId !== identity.realmId) {
    throw new Error('Stroke draft actor changed');
  }
  return { id, data };
}

interface StrokeView {
  key: string;
  identityKey: string | null;
  data: StrokeCache;
  edited: boolean;
}

export function useStrokePersistence({
  media, selectedProjectId, activeVariantId, isInpaintMode,
}: UseStrokePersistenceProps): UseStrokePersistenceReturn {
  const connection = useRuntimeConnectionSafe();
  const connected = !connection?.gated || connection.isConnected;
  const realm = connection?.state.status === 'connected' ? connection.state.realm.realm_id : null;
  const key = JSON.stringify([selectedProjectId, media.id, activeVariantId ?? null, connected, realm]);
  const scopeRef = useRef({ key, version: 0 });
  if (scopeRef.current.key !== key) scopeRef.current = { key, version: scopeRef.current.version + 1 };
  const scopeVersion = scopeRef.current.version;
  const client = useMemo(() => new AstridRuntimeClient(), []);
  const [view, setView] = useState<StrokeView>(() => ({ key, identityKey: null, data: EMPTY, edited: false }));
  const data = view.key === key ? view.data : EMPTY;
  // Only transient edits, keyed to a successfully verified actor/project/media/variant.
  const edits = useRef(new Map<string, StrokeCache>());
  useEffect(() => {
    if (!connected) edits.current.clear();
  }, [connected]);
  useEffect(() => {
    if (view.edited && view.identityKey) edits.current.set(view.identityKey, view.data);
  }, [view]);

  useEffect(() => {
    let cancelled = false;
    setView(current => current.key === key ? current : { key, identityKey: null, data: EMPTY, edited: false });
    if (selectedProjectId && connected && isInpaintMode) {
      void readStrokeDraft(client, selectedProjectId, media.id, activeVariantId ?? null).then(result => {
        if (cancelled) return;
        const cached = edits.current.get(result.id);
        setView(current => {
          if (current.key !== key) return current;
          const sameIdentity = !current.identityKey || current.identityKey === result.id;
          const retainEdit = current.edited && sameIdentity;
          return { key, identityKey: result.id, data: retainEdit ? current.data : cached ?? result.data,
            edited: retainEdit || cached !== undefined };
        });
      }).catch(() => {
        // Refused authority must not leave the previous actor's hydrated draft visible.
        if (!cancelled) setView(current => current.key === key && current.identityKey
          ? { key, identityKey: null, data: EMPTY, edited: false } : current);
      });
    }
    return () => { cancelled = true; };
  }, [client, key, selectedProjectId, media.id, activeVariantId, connected, isInpaintMode]);

  const change = useCallback((update: (previous: StrokeCache) => StrokeCache) => {
    if (scopeRef.current.version !== scopeVersion) return;
    setView(current => ({
      key,
      identityKey: current.key === key ? current.identityKey : null,
      data: update(current.key === key ? current.data : EMPTY),
      edited: true,
    }));
  }, [key, scopeVersion]);
  const setInpaintStrokes = useCallback<React.Dispatch<React.SetStateAction<BrushStroke[]>>>(
    next => change(previous => ({ ...previous, inpaintStrokes: typeof next === 'function' ? next(previous.inpaintStrokes) : next })),
    [change],
  );
  const setAnnotationStrokes = useCallback<React.Dispatch<React.SetStateAction<BrushStroke[]>>>(
    next => change(previous => ({ ...previous, annotationStrokes: typeof next === 'function' ? next(previous.annotationStrokes) : next })),
    [change],
  );
  const setBrushSize = useCallback((brushSize: number) => change(previous => ({ ...previous, brushSize })), [change]);
  return { ...data, setInpaintStrokes, setAnnotationStrokes, setBrushSize };
}
