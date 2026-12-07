import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { GenerationRow } from '@/domains/generation/types';
import type { BrushStroke } from '../inpainting/types';

const mockUseStrokePersistence = vi.fn();
const mockUseTaskGeneration = vi.fn();
const mockWorkflow = vi.fn();
const mockRun = vi.fn();

vi.mock('../inpainting/useStrokePersistence', () => ({
  useStrokePersistence: (...args: unknown[]) => mockUseStrokePersistence(...args),
}));

vi.mock('../inpainting/useTaskGeneration', () => ({
  useTaskGeneration: (...args: unknown[]) => mockUseTaskGeneration(...args),
}));

vi.mock('../inpainting/createInpaintingTaskWorkflow', () => ({
  createInpaintingTaskWorkflow: (...args: unknown[]) => mockWorkflow(...args),
}));
vi.mock('@/shared/hooks/tasks/useTaskPlaceholder', () => ({
  useTaskPlaceholder: () => mockRun,
}));

import { useInpainting } from '../useInpainting';

const inpaintStrokes: BrushStroke[] = [
  { id: 'inpaint-1', points: [{ x: 1, y: 2 }], isErasing: false, brushSize: 20 },
];

const annotationStrokes: BrushStroke[] = [
  {
    id: 'annotation-1',
    points: [{ x: 10, y: 20 }, { x: 30, y: 40 }],
    isErasing: false,
    brushSize: 12,
    shapeType: 'rectangle',
  },
];

const baseMedia = {
  id: 'gen-1',
  project_id: 'proj-1',
  user_id: 'user-1',
  prompt: 'test prompt',
  image_url: 'https://example.com/image.png',
  created_at: '2026-03-30T00:00:00.000Z',
  updated_at: '2026-03-30T00:00:00.000Z',
} as GenerationRow;

function createProps(overrides: Record<string, unknown> = {}) {
  return {
    media: baseMedia,
    selectedProjectId: 'proj-1',
    isVideo: false,
    imageDimensions: null,
    imageContainerRef: { current: null },
    handleExitInpaintMode: vi.fn(),
    editMode: 'text',
    annotationMode: null,
    inpaintPrompt: '',
    inpaintNumGenerations: 1,
    setEditMode: vi.fn(),
    setAnnotationMode: vi.fn(),
    setInpaintPrompt: vi.fn(),
    setInpaintNumGenerations: vi.fn(),
    ...overrides,
  };
}

describe('useInpainting', () => {
  beforeEach(() => {
    mockUseStrokePersistence.mockReset();
    mockUseTaskGeneration.mockReset();

    mockUseStrokePersistence.mockReturnValue({
      inpaintStrokes,
      annotationStrokes,
      brushSize: 24,
      setInpaintStrokes: vi.fn(),
      setAnnotationStrokes: vi.fn(),
      setBrushSize: vi.fn(),
    });

    mockUseTaskGeneration.mockReturnValue({
      handleGenerateInpaint: vi.fn(),
      handleGenerateAnnotatedEdit: vi.fn(),
    });
  });

  it('uses incoming edit settings props and forwards them to task generation', () => {
    const setEditMode = vi.fn();
    const setAnnotationMode = vi.fn();
    const setInpaintPrompt = vi.fn();
    const setInpaintNumGenerations = vi.fn();

    const { result } = renderHook(() =>
      useInpainting(createProps({
        shotId: 'shot-1',
        editMode: 'annotate',
        annotationMode: 'rectangle',
        inpaintPrompt: 'keep the skyline',
        inpaintNumGenerations: 3,
        setEditMode,
        setAnnotationMode,
        setInpaintPrompt,
        setInpaintNumGenerations,
      })),
    );

    expect(result.current.editMode).toBe('annotate');
    expect(result.current.annotationMode).toBe('rectangle');
    expect(result.current.inpaintPrompt).toBe('keep the skyline');
    expect(result.current.inpaintNumGenerations).toBe(3);
    expect(result.current.brushStrokes).toEqual(annotationStrokes);

    expect(mockUseTaskGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        inpaintStrokes,
        annotationStrokes,
        inpaintPrompt: 'keep the skyline',
        inpaintNumGenerations: 3,
      }),
    );
  });

  it('delegates edit-setting setters to incoming prop callbacks', () => {
    const setEditMode = vi.fn();
    const setAnnotationMode = vi.fn();
    const setInpaintPrompt = vi.fn();
    const setInpaintNumGenerations = vi.fn();

    const { result } = renderHook(() =>
      useInpainting(createProps({
        editMode: 'text',
        annotationMode: null,
        inpaintPrompt: '',
        inpaintNumGenerations: 1,
        setEditMode,
        setAnnotationMode,
        setInpaintPrompt,
        setInpaintNumGenerations,
      })),
    );

    act(() => {
      result.current.setEditMode('inpaint');
      result.current.setAnnotationMode('rectangle');
      result.current.setInpaintPrompt('new prompt');
      result.current.setInpaintNumGenerations(5);
    });

    expect(setEditMode).toHaveBeenCalledWith('inpaint');
    expect(setAnnotationMode).toHaveBeenCalledWith('rectangle');
    expect(setInpaintPrompt).toHaveBeenCalledWith('new prompt');
    expect(setInpaintNumGenerations).toHaveBeenCalledWith(5);
  });

  it('reflects caller-owned inpaint state across rerenders instead of keeping fallback copies', () => {
    const setAnnotationMode = vi.fn();
    const setInpaintPrompt = vi.fn();
    const setInpaintNumGenerations = vi.fn();

    const { result, rerender } = renderHook(
      (props: ReturnType<typeof createProps>) => useInpainting(props),
      {
        initialProps: createProps({
          media: { ...baseMedia, id: 'gen-1' },
          editMode: 'annotate',
          annotationMode: 'rectangle',
          inpaintPrompt: 'first prompt',
          inpaintNumGenerations: 2,
          setAnnotationMode,
          setInpaintPrompt,
          setInpaintNumGenerations,
        }),
      },
    );

    expect(result.current.annotationMode).toBe('rectangle');
    expect(result.current.inpaintPrompt).toBe('first prompt');
    expect(result.current.inpaintNumGenerations).toBe(2);

    rerender(createProps({
      media: { ...baseMedia, id: 'gen-2' },
      editMode: 'annotate',
      annotationMode: null,
      inpaintPrompt: 'second prompt',
      inpaintNumGenerations: 6,
      setAnnotationMode,
      setInpaintPrompt,
      setInpaintNumGenerations,
    }));

    expect(result.current.annotationMode).toBeNull();
    expect(result.current.inpaintPrompt).toBe('second prompt');
    expect(result.current.inpaintNumGenerations).toBe(6);
  });

  it.each(['reposition', 'img2img', 'upscale'] as const)(
    'passes through %s mode without exposing brush strokes',
    (editMode) => {
      const { result } = renderHook(() =>
        useInpainting(createProps({ editMode })),
      );

      expect(result.current.editMode).toBe(editMode);
      expect(result.current.brushStrokes).toEqual([]);
      expect(result.current.isAnnotateMode).toBe(false);
    },
  );

  it('project documents: forwards the explicit selected project to stroke persistence and clears it on rerender', () => {
    const activeVariantId = 'variant-1';
    const { rerender } = renderHook(
      ({ selectedProjectId }: { selectedProjectId: string | null }) =>
        useInpainting(createProps({ selectedProjectId, activeVariantId, initialActive: true })),
      { initialProps: { selectedProjectId: 'proj-1' as string | null } },
    );

    expect(mockUseStrokePersistence).toHaveBeenLastCalledWith({
      media: baseMedia,
      selectedProjectId: 'proj-1',
      activeVariantId,
      isInpaintMode: true,
    });

    rerender({ selectedProjectId: 'proj-2' });
    expect(mockUseStrokePersistence).toHaveBeenLastCalledWith({
      media: baseMedia,
      selectedProjectId: 'proj-2',
      activeVariantId,
      isInpaintMode: true,
    });

    rerender({ selectedProjectId: null });
    expect(mockUseStrokePersistence).toHaveBeenLastCalledWith({
      media: baseMedia,
      selectedProjectId: null,
      activeVariantId,
      isInpaintMode: true,
    });
  });

  it('forwards only explicitly supplied origin to task generation and clears it on rerender', () => {
    const { rerender } = renderHook(({ producerOrigin }: { producerOrigin?: 'astrid-app.edit-images.v1' }) =>
      useInpainting(createProps({ toolTypeOverride: 'edit-images', producerOrigin })),
    { initialProps: { producerOrigin: 'astrid-app.edit-images.v1' as 'astrid-app.edit-images.v1' | undefined } });
    expect(mockUseTaskGeneration).toHaveBeenLastCalledWith(expect.objectContaining({ producerOrigin: 'astrid-app.edit-images.v1' }));
    rerender({ producerOrigin: undefined });
    expect(mockUseTaskGeneration.mock.calls.at(-1)?.[0]).not.toHaveProperty('producerOrigin');
  });

  it('carries explicit origin through actual mask and annotation task generation callbacks', async () => {
    const { useTaskGeneration } = await vi.importActual<typeof import('../inpainting/useTaskGeneration')>('../inpainting/useTaskGeneration');
    mockWorkflow.mockReset().mockResolvedValue('task-1');
    mockRun.mockReset().mockImplementation(async ({ create }: { create: () => Promise<unknown> }) => create());
    const { result, rerender } = renderHook(({ producerOrigin }: { producerOrigin?: 'astrid-app.edit-images.v1' }) =>
      useTaskGeneration({
        media: baseMedia, selectedProjectId: 'proj-1', isVideo: false, toolTypeOverride: 'edit-images',
        producerOrigin, inpaintStrokes, annotationStrokes, inpaintPrompt: 'edit region', inpaintNumGenerations: 1,
        strokeOverlayRef: { current: {} as never }, handleExitInpaintMode: vi.fn(),
        setIsGeneratingInpaint: vi.fn(), setInpaintGenerateSuccess: vi.fn(),
      }),
    { initialProps: { producerOrigin: 'astrid-app.edit-images.v1' as 'astrid-app.edit-images.v1' | undefined } });

    await act(async () => { await result.current.handleGenerateInpaint(); });
    await act(async () => { await result.current.handleGenerateAnnotatedEdit(); });
    expect(mockWorkflow).toHaveBeenNthCalledWith(1, expect.objectContaining({ taskType: 'inpaint', producerOrigin: 'astrid-app.edit-images.v1' }));
    expect(mockWorkflow).toHaveBeenNthCalledWith(2, expect.objectContaining({ taskType: 'annotate', producerOrigin: 'astrid-app.edit-images.v1' }));

    rerender({ producerOrigin: undefined });
    await act(async () => { await result.current.handleGenerateInpaint(); });
    expect(mockWorkflow.mock.calls[2][0]).not.toHaveProperty('producerOrigin');
  });
});
