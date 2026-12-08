/** Runtime-backed extension metadata; only bundle bytes remain in IndexedDB. */
import {
  ProviderBackedExtensionStateRepository,
  RuntimeProviderStore,
} from './extensionStateRepositoryProvider';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DB_NAME = 'astrid.extension-state';
const DB_VERSION = 1;
const STORE_BUNDLES = 'bundle-content';

// ---------------------------------------------------------------------------
// IndexedDB helpers (matches syncLedgerIndexedDb pattern exactly)
// ---------------------------------------------------------------------------

function getIndexedDb(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in this environment');
  }
  return indexedDB;
}

function shouldRecover(error: unknown): boolean {
  if (error instanceof DOMException) {
    return ['AbortError', 'InvalidStateError', 'NotFoundError', 'UnknownError', 'VersionError'].includes(error.name);
  }
  return false;
}

function openDatabase(): Promise<IDBDatabase> {
  const indexedDb = getIndexedDb();
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDb.open(DB_NAME, DB_VERSION);

    request.addEventListener('upgradeneeded', () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'id' });
      }
    });

    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error ?? new Error('Failed to open IndexedDB')));
    request.addEventListener('blocked', () => reject(new Error('IndexedDB open blocked')));
  });
}

async function deleteDatabase(): Promise<void> {
  const indexedDb = getIndexedDb();
  return new Promise<void>((resolve, reject) => {
    const req = indexedDb.deleteDatabase(DB_NAME);
    req.addEventListener('success', () => resolve());
    req.addEventListener('error', () => reject(req.error ?? new Error('Failed to delete IndexedDB')));
    req.addEventListener('blocked', () => reject(new Error('IndexedDB delete blocked')));
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  execute: (store: IDBObjectStore) => IDBRequest<T>,
  { allowRecovery = true }: { allowRecovery?: boolean } = {},
): Promise<T> {
  let database: IDBDatabase | null = null;
  try {
    database = await openDatabase();
    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const transaction = database!.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const request = execute(store);

      const fail = (error: unknown) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      request.addEventListener('success', () => {
        if (!settled) {
          settled = true;
          resolve(request.result);
        }
      });
      request.addEventListener('error', () => fail(request.error ?? new Error('IndexedDB request failed')));
      transaction.addEventListener('abort', () => fail(transaction.error ?? new Error('IndexedDB transaction aborted')));
      transaction.addEventListener('error', () => fail(transaction.error ?? new Error('IndexedDB transaction failed')));
      transaction.addEventListener('complete', () => {
        database?.close();
        database = null;
      });
    });
  } catch (error) {
    if (database) {
      database.close();
    }
    if (!allowRecovery || !shouldRecover(error)) {
      throw error;
    }
    await deleteDatabase();
    return withStore(storeName, mode, execute, { allowRecovery: false });
  }
}

// ---------------------------------------------------------------------------
// Repository Implementation
// ---------------------------------------------------------------------------

export class IndexedDBExtensionStateRepository extends ProviderBackedExtensionStateRepository {
  private _initialized = false;

  constructor(store: RuntimeProviderStore = new RuntimeProviderStore()) {
    super(store);
  }

  async initialize(): Promise<void> {
    if (this.isDisposed) throw new Error('Repository is disposed');
    if (this._initialized) return;
    try {
      const db = await openDatabase();
      db.close();
      this._initialized = true;
    } catch (error) {
      if (shouldRecover(error)) {
        await deleteDatabase();
        const db = await openDatabase();
        db.close();
        this._initialized = true;
      } else {
        throw error;
      }
    }
  }

  async dispose(): Promise<void> {
    await super.dispose();
    this._initialized = false;
  }

  protected override requireStore() {
    this.check();
    return super.requireStore();
  }

  private check(): void {
    if (this.isDisposed) throw new Error('Repository is disposed');
    if (!this._initialized) throw new Error('Repository not initialized');
  }

  // ---- bundle content -----------------------------------------------------

  async putBundleContent(ref: string, content: string): Promise<void> {
    this.check();
    await withStore(STORE_BUNDLES, 'readwrite', (s) => s.put({ id: ref, content }));
  }

  async getBundleContent(ref: string): Promise<string | null> {
    this.check();
    const record = await withStore<{ id: string; content: string } | undefined>(
      STORE_BUNDLES, 'readonly', (s) => s.get(ref),
    );
    return record?.content ?? null;
  }

  async deleteBundleContent(ref: string): Promise<void> {
    this.check();
    await withStore(STORE_BUNDLES, 'readwrite', (s) => s.delete(ref));
  }
}

export function createIndexedDBExtensionStateRepository(store?: RuntimeProviderStore): IndexedDBExtensionStateRepository {
  return new IndexedDBExtensionStateRepository(store);
}
