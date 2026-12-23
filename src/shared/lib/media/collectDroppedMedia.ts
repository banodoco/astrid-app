/**
 * Folder drops: read a drop's `DataTransferItem` entries into a flat list of
 * media files.
 *
 * A browser only exposes `DataTransferItem.webkitGetAsEntry()` while the drop
 * event is being handled, and Chrome hands `readEntries` at most ~100 children
 * at a time — so every item is asked for its entry up front and directories are
 * read until `readEntries` returns nothing. Files that are hidden or that are
 * neither images nor videos are skipped and counted, before any import.
 */

/** A dropped media file carrying the path it had inside the dropped folder. */
export type DroppedMediaFile = File & { relativePath: string };

export interface DroppedMediaResult {
  /** Image and video files, in the order the entries were walked. */
  files: DroppedMediaFile[];
  /** How many entries were skipped: hidden, or not an image or a video. */
  skipped: number;
}

const IMAGE_EXTENSIONS = ['.avif', '.bmp', '.gif', '.heic', '.heif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp'];
const VIDEO_EXTENSIONS = ['.avi', '.m4v', '.mov', '.mp4', '.webm'];

function isMediaFile(file: File): boolean {
  const type = file.type.toLowerCase();
  if (type.startsWith('image/') || type.startsWith('video/')) return true;
  const dot = file.name.lastIndexOf('.');
  const extension = dot === -1 ? '' : file.name.slice(dot).toLowerCase();
  return IMAGE_EXTENSIONS.includes(extension) || VIDEO_EXTENSIONS.includes(extension);
}

function isDirectoryEntry(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory;
}

function isFileEntry(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile;
}

async function readDirectoryEntries(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const entries: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) {
      return entries;
    }
    entries.push(...batch);
  }
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

/**
 * Walk a drop's entries and return its media files (each with its relative
 * path) and the number of skipped entries.
 *
 * The synchronous prefix captures every item's entry before the first `await`;
 * call this inside the drop handler and `await` the result there.
 */
export async function collectDroppedMedia(dataTransfer: DataTransfer): Promise<DroppedMediaResult> {
  const entries: FileSystemEntry[] = [];
  const items = dataTransfer.items;
  if (items) {
    for (let index = 0; index < items.length; index += 1) {
      const entry = items[index]?.webkitGetAsEntry?.();
      if (entry) entries.push(entry);
    }
  }

  const files: DroppedMediaFile[] = [];
  let skipped = 0;
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.name.startsWith('.')) {
      skipped += 1;
      return;
    }
    if (isDirectoryEntry(entry)) {
      for (const child of await readDirectoryEntries(entry)) {
        await visit(child);
      }
      return;
    }
    if (!isFileEntry(entry)) {
      skipped += 1;
      return;
    }
    const file = await readFileEntry(entry);
    if (isMediaFile(file)) {
      files.push(Object.assign(file, { relativePath: entry.fullPath.replace(/^\//, '') || entry.name }));
    } else {
      skipped += 1;
    }
  };

  for (const entry of entries) {
    await visit(entry);
  }
  return { files, skipped };
}
