import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RUNTIME_MEDIA_IMPORT_MAX_BYTES,
  type PreparedMediaImport,
} from '@/tools/video-editor/data/AssetResolver';
import { extractVideoMetadata } from '@/shared/lib/media/videoMetadata';
import {
  importFilesToGenerations,
  type FileImportProgress,
} from './importFilesToGenerations';

const { prepareMediaImport, providerProject } = vi.hoisted(() => ({
  prepareMediaImport: vi.fn(),
  providerProject: vi.fn(),
}));

vi.mock('@/shared/lib/media/videoMetadata', () => ({ extractVideoMetadata: vi.fn() }));

vi.mock('@/integrations/runtime/dataProvider', () => ({
  RuntimeDataProvider: class {
    constructor(options: { projectId: string }) {
      providerProject(options.projectId);
    }

    prepareMediaImport(...args: unknown[]) {
      return prepareMediaImport(...args);
    }
  },
}));

const PROJECT = 'canonical-runtime-project';

function receipt(file: File, project = PROJECT): PreparedMediaImport {
  return {
    provider: 'runtime',
    project,
    importOperationId: `operation-${file.name}`,
    generationId: `generation-${file.name}`,
    variantId: `variant-${file.name}`,
    assetId: `sha256:${file.name}`,
    entry: { file: `https://runtime.test/${file.name}`, type: file.type },
  };
}

function makeOptions(runtimeProjectId = PROJECT) {
  return {
    runtimeProjectId,
    queryClient: { invalidateQueries: vi.fn().mockResolvedValue(undefined) },
    onProgress: vi.fn<(progress: FileImportProgress) => void>(),
  };
}

function deferredImport() {
  let resolve!: (value: PreparedMediaImport) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<PreparedMediaImport>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function file(name: string, type = 'image/png') {
  return new File(['bytes'], name, { type });
}

describe('importFilesToGenerations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prepareMediaImport.mockImplementation(async (input: File) => receipt(input));
    vi.mocked(extractVideoMetadata).mockResolvedValue({
      duration_seconds: 45.375, frame_rate: 24, total_frames: 1089, width: 768, height: 432, file_size: 2111051,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns three catalog results and refreshes the canonical gallery without reading the Files', async () => {
    const files = [file('one.png'), file('two.mp4', 'video/mp4'), file('three.png')];
    // Exercise the accepted boundary without allocating 5 GiB in the test.
    Object.defineProperty(files[1], 'size', { value: RUNTIME_MEDIA_IMPORT_MAX_BYTES });
    const arrayBuffer = vi.fn(() => { throw new Error('must not buffer a File'); });
    for (const input of files) {
      Object.defineProperty(input, 'arrayBuffer', { value: arrayBuffer });
    }
    const fileReader = vi.fn(function () { throw new Error('must not use FileReader'); });
    vi.stubGlobal('FileReader', fileReader);
    const options = makeOptions();

    const results = await importFilesToGenerations(files, options);

    expect(providerProject).toHaveBeenCalledExactlyOnceWith(PROJECT);
    expect(results).toEqual(files.map((input, index) => ({
      file: input,
      index,
      status: 'done',
      generationId: `generation-${input.name}`,
      variantId: `variant-${input.name}`,
      url: `https://runtime.test/${input.name}`,
      mediaType: input.type,
    })));
    expect(prepareMediaImport).toHaveBeenCalledTimes(3);
    expect(extractVideoMetadata).toHaveBeenCalledExactlyOnceWith(files[1]);
    files.forEach((input, index) => {
      expect(prepareMediaImport).toHaveBeenNthCalledWith(index + 1, input, {
        filename: input.name,
        mediaType: input.type,
        ...(index === 1 ? { durationSeconds: 45.375 } : {}),
      });
      expect(prepareMediaImport.mock.calls[index][0]).toBe(input);
      expect(options.onProgress.mock.calls
        .map(([progress]) => progress)
        .filter((progress) => progress.index === index))
        .toEqual([{ file: input, index, status: 'pending' }, results[index]]);
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fileReader).not.toHaveBeenCalled();
    expect(options.queryClient.invalidateQueries).toHaveBeenCalledExactlyOnceWith({
      queryKey: ['runtime', 'unified-generations', 'project', PROJECT],
    });
  });

  it('fails unreadable videos before Runtime creates a catalog entry', async () => {
    const video = file('unreadable.mp4', 'video/mp4');
    const error = new Error('Failed to load video metadata');
    vi.mocked(extractVideoMetadata).mockRejectedValueOnce(error);

    expect(await importFilesToGenerations([video], makeOptions())).toEqual([
      { file: video, index: 0, status: 'failed', reason: 'import-failed', error },
    ]);
    expect(prepareMediaImport).not.toHaveBeenCalled();
  });

  it('rejects unsupported and oversized inputs individually and keeps eligible successes', async () => {
    const image = file('image.png');
    const unsupported = file('notes.txt', 'text/plain');
    const oversized = file('large.mp4', 'video/mp4');
    Object.defineProperty(oversized, 'size', { value: RUNTIME_MEDIA_IMPORT_MAX_BYTES + 1 });
    const video = file('video.mp4', 'video/mp4');
    const options = makeOptions();

    const results = await importFilesToGenerations([image, unsupported, oversized, video], options);

    expect(results).toEqual([
      expect.objectContaining({ file: image, index: 0, status: 'done', generationId: 'generation-image.png' }),
      { file: unsupported, index: 1, status: 'failed', reason: 'unsupported-type', error: new Error('Unsupported file type: notes.txt') },
      { file: oversized, index: 2, status: 'failed', reason: 'import-failed', error: new Error('large.mp4 exceeds the Workspace Runtime media limit of 5 GiB') },
      expect.objectContaining({ file: video, index: 3, status: 'done', generationId: 'generation-video.mp4' }),
    ]);
    expect(prepareMediaImport.mock.calls.map(([input]) => input)).toEqual([image, video]);
    expect(options.queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    for (const result of results) {
      expect(options.onProgress.mock.calls
        .map(([progress]) => progress)
        .filter((progress) => progress.index === result.index))
        .toEqual([{ file: result.file, index: result.index, status: 'pending' }, result]);
    }
  });

  it('refuses mismatched Runtime receipts and does not refresh a wholly failed batch', async () => {
    const first = file('other-project.png');
    const second = file('other-provider.png');
    prepareMediaImport
      .mockResolvedValueOnce(receipt(first, 'wrong-project'))
      .mockResolvedValueOnce({ ...receipt(second), provider: 'other' });
    const options = makeOptions();

    const results = await importFilesToGenerations([first, second], options);

    expect(results).toEqual([first, second].map((input, index) => ({
      file: input,
      index,
      status: 'failed',
      reason: 'import-failed',
      error: new Error('Runtime media import identity does not match the selected project'),
    })));
    expect(options.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(options.onProgress.mock.calls.map(([progress]) => progress).filter((progress) => progress.status === 'done')).toEqual([]);
  });

  it('does not open an import without a canonical project', async () => {
    const input = file('image.png');
    const options = makeOptions('');

    expect(await importFilesToGenerations([input], options)).toEqual([{
      file: input,
      index: 0,
      status: 'failed',
      reason: 'import-failed',
      error: new Error('Astrid Runtime project is not ready for media import.'),
    }]);
    expect(providerProject).not.toHaveBeenCalled();
    expect(prepareMediaImport).not.toHaveBeenCalled();
    expect(options.queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it('shares two active slots across overlapping batches and reports actual settlement in progress', async () => {
    const files = [file('a.png'), file('b.png'), file('c.png'), file('d.png')];
    const gates = files.map(() => deferredImport());
    let active = 0;
    let peakActive = 0;
    const otherProject = 'another-canonical-project';
    prepareMediaImport.mockImplementation(async (input: File) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      try {
        return await gates[files.indexOf(input)].promise;
      } finally {
        active -= 1;
      }
    });
    const firstOptions = makeOptions();
    const secondOptions = makeOptions(otherProject);
    const firstBatch = importFilesToGenerations(files.slice(0, 2), firstOptions);
    const secondBatch = importFilesToGenerations(files.slice(2), secondOptions);
    const failure = new Error('Runtime import failed');

    try {
      expect(prepareMediaImport.mock.calls.map(([input]) => input)).toEqual(files.slice(0, 2));
      expect(active).toBe(2);
      expect(firstOptions.onProgress.mock.calls.map(([progress]) => progress)).toEqual(
        files.slice(0, 2).map((input, index) => ({ file: input, index, status: 'pending' })),
      );
      expect(secondOptions.onProgress.mock.calls.map(([progress]) => progress)).toEqual(
        files.slice(2).map((input, index) => ({ file: input, index, status: 'pending' })),
      );

      gates[1].resolve(receipt(files[1]));
      await vi.waitFor(() => {
        expect(prepareMediaImport.mock.calls.map(([input]) => input)).toEqual(files.slice(0, 3));
        expect(firstOptions.onProgress).toHaveBeenLastCalledWith(expect.objectContaining({
          file: files[1], index: 1, status: 'done', generationId: 'generation-b.png',
        }));
      });
      expect(active).toBe(2);
      expect(firstOptions.queryClient.invalidateQueries).not.toHaveBeenCalled();

      gates[0].reject(failure);
      await vi.waitFor(() => {
        expect(prepareMediaImport.mock.calls.map(([input]) => input)).toEqual(files);
        expect(firstOptions.onProgress).toHaveBeenLastCalledWith({
          file: files[0], index: 0, status: 'failed', reason: 'import-failed', error: failure,
        });
      });
      expect(active).toBe(2);
      expect(secondOptions.queryClient.invalidateQueries).not.toHaveBeenCalled();
      const firstResults = await firstBatch;
      expect(firstResults).toEqual([
        { file: files[0], index: 0, status: 'failed', reason: 'import-failed', error: failure },
        expect.objectContaining({ file: files[1], index: 1, status: 'done', generationId: 'generation-b.png' }),
      ]);
      expect(firstOptions.queryClient.invalidateQueries).toHaveBeenCalledTimes(1);

      gates[3].resolve(receipt(files[3], otherProject));
      await vi.waitFor(() => {
        expect(secondOptions.onProgress).toHaveBeenLastCalledWith(expect.objectContaining({
          file: files[3], index: 1, status: 'done', generationId: 'generation-d.png',
        }));
      });
      expect(secondOptions.queryClient.invalidateQueries).not.toHaveBeenCalled();
      gates[2].resolve(receipt(files[2], otherProject));
      const secondResults = await secondBatch;
      expect(secondResults).toEqual([
        expect.objectContaining({ file: files[2], index: 0, status: 'done', generationId: 'generation-c.png' }),
        expect.objectContaining({ file: files[3], index: 1, status: 'done', generationId: 'generation-d.png' }),
      ]);
      expect(secondOptions.onProgress.mock.calls.map(([progress]) => progress)).toEqual([
        { file: files[2], index: 0, status: 'pending' },
        { file: files[3], index: 1, status: 'pending' },
        secondResults[1],
        secondResults[0],
      ]);
      expect(secondOptions.queryClient.invalidateQueries).toHaveBeenCalledExactlyOnceWith({
        queryKey: ['runtime', 'unified-generations', 'project', otherProject],
      });
      expect(providerProject.mock.calls).toEqual([[PROJECT], [otherProject]]);
      expect(peakActive).toBe(2);
      expect(active).toBe(0);
    } finally {
      // Release any remaining deferred imports even if an assertion fails.
      gates.forEach((gate, index) => gate.resolve(receipt(files[index], index < 2 ? PROJECT : otherProject)));
      await Promise.allSettled([firstBatch, secondBatch]);
    }
  });
});
