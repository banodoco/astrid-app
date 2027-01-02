import { describe, expect, it, vi } from 'vitest';
import { collectDroppedMedia } from './collectDroppedMedia.ts';

function fileEntry(fullPath: string, file: File): FileSystemEntry {
  const name = fullPath.slice(fullPath.lastIndexOf('/') + 1);
  return {
    name,
    fullPath,
    isFile: true,
    isDirectory: false,
    file: (onSuccess: (file: File) => void) => onSuccess(file),
  } as unknown as FileSystemEntry;
}

/** A directory that hands back one batch of children per `readEntries` call. */
function directoryEntry(fullPath: string, batches: FileSystemEntry[][], onRead?: () => void): FileSystemDirectoryEntry {
  const name = fullPath.slice(fullPath.lastIndexOf('/') + 1);
  return {
    name,
    fullPath,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let batch = 0;
      return {
        readEntries: (onSuccess: (entries: FileSystemEntry[]) => void) => {
          onRead?.();
          onSuccess(batches[batch] ?? []);
          batch += 1;
        },
      };
    },
  } as unknown as FileSystemDirectoryEntry;
}

function dataTransferOf(entries: FileSystemEntry[]): DataTransfer {
  return {
    items: entries.map((entry) => ({ webkitGetAsEntry: () => entry })),
  } as unknown as DataTransfer;
}

describe('collectDroppedMedia', () => {
  it('walks nested folders and returns only media files, with their paths and the skipped count', async () => {
    const image = new File(['a'], 'a.png', { type: 'image/png' });
    const photo = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    const clip = new File(['c'], 'c.mp4', { type: 'video/mp4' });
    const hidden = new File(['h'], '.secret.png', { type: 'image/png' });
    const notes = new File(['t'], 'notes.txt', { type: 'text/plain' });

    const photos = directoryEntry('/drops/photos', [[
      fileEntry('/drops/photos/a.png', image),
      fileEntry('/drops/photos/b.jpg', photo),
    ]]);
    const videos = directoryEntry('/drops/videos', [[
      fileEntry('/drops/videos/c.mp4', clip),
    ]]);
    const root = directoryEntry('/drops', [[
      fileEntry('/drops/.secret.png', hidden),
      fileEntry('/drops/notes.txt', notes),
      photos,
      videos,
    ]]);

    const result = await collectDroppedMedia(dataTransferOf([root]));

    expect(result.files.map((file) => file.relativePath)).toEqual([
      'drops/photos/a.png',
      'drops/photos/b.jpg',
      'drops/videos/c.mp4',
    ]);
    expect(result.files.map((file) => file.name)).toEqual(['a.png', 'b.jpg', 'c.mp4']);
    expect(result.skipped).toBe(2);
  });

  it('reads every entry of a folder larger than one readEntries batch', async () => {
    const entries = Array.from({ length: 150 }, (_, index) => {
      const name = `clip-${String(index).padStart(3, '0')}.mp4`;
      return fileEntry(`/big/${name}`, new File([name], name, { type: 'video/mp4' }));
    });
    const readEntries = vi.fn();
    const directory = directoryEntry('/big', [entries.slice(0, 100), entries.slice(100), []], readEntries);

    const result = await collectDroppedMedia(dataTransferOf([directory]));

    expect(result.files).toHaveLength(150);
    expect(result.skipped).toBe(0);
    // 100, then 50, then an empty batch: the loop runs until readEntries returns nothing.
    expect(readEntries).toHaveBeenCalledTimes(3);
  });

  it('skips non-media entries and a hidden folder, counting each once', async () => {
    const hiddenDir = directoryEntry('/drops/.cache', [[
      fileEntry('/drops/.cache/thumb.png', new File(['x'], 'thumb.png', { type: 'image/png' })),
    ]]);

    const result = await collectDroppedMedia(dataTransferOf([
      fileEntry('/drops/readme.md', new File(['m'], 'readme.md', { type: 'text/markdown' })),
      hiddenDir,
    ]));

    expect(result.files).toEqual([]);
    expect(result.skipped).toBe(2);
  });

  it('keeps the audio files of a Chromium-shaped file list instead of emptying a plain audio drop', async () => {
    // Chromium populates `items` for a plain file drop too; audio is media the
    // timeline places on an audio track, so it must survive the walk.
    const song = new File(['s'], 'song.wav', { type: 'audio/wav' });
    const track = new File(['t'], 'track.mp3', { type: 'audio/mpeg' });
    const shot = new File(['p'], 'shot.png', { type: 'image/png' });

    const result = await collectDroppedMedia(dataTransferOf([
      fileEntry('/song.wav', song),
      fileEntry('/track.mp3', track),
      fileEntry('/shot.png', shot),
    ]));

    expect(result.files.map((file) => file.name)).toEqual(['song.wav', 'track.mp3', 'shot.png']);
    expect(result.skipped).toBe(0);
  });

  it('collects a single audio file so a plain mp3/wav drop never yields an empty list', async () => {
    const result = await collectDroppedMedia(dataTransferOf([
      fileEntry('/clip.mp3', new File(['t'], 'clip.mp3', { type: 'audio/mpeg' })),
    ]));

    expect(result.files.map((file) => file.name)).toEqual(['clip.mp3']);
    expect(result.skipped).toBe(0);
  });
});
