/** Where the connection log lives: IndexedDB, in this browser only. The oldest entries go once it is full. */
import type { LogSink } from "./traffic-log";

const DB = "pp-remote-log";
const STORE = "batches";
/** Around ten services' worth. */
const MAX_BYTES = 200 * 1024 * 1024;
const PRUNE_EVERY = 100;

interface Batch {
  bytes: number;
  text: string;
}

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });

export class LogStore implements LogSink {
  private db: Promise<IDBDatabase> | null = null;
  private writes = 0;

  constructor(private readonly maxBytes = MAX_BYTES) {}

  async write(lines: string[]): Promise<void> {
    const text = lines.join("\n") + "\n";
    const batch: Batch = { bytes: new Blob([text]).size, text };
    await result((await this.store("readwrite")).add(batch));
    if (this.writes++ % PRUNE_EVERY === 0) await this.prune();
  }

  async size(): Promise<number> {
    return (await this.sizes()).reduce((n, b) => n + b.bytes, 0);
  }

  /** The whole log, oldest first, as newline-separated JSON. */
  async export(): Promise<Blob> {
    const batches = (await result((await this.store("readonly")).getAll())) as Batch[];
    return new Blob(batches.map((b) => b.text), { type: "application/x-ndjson" });
  }

  async clear(): Promise<void> {
    await result((await this.store("readwrite")).clear());
  }

  private async prune(): Promise<void> {
    const batches = await this.sizes();
    let total = batches.reduce((n, b) => n + b.bytes, 0);
    let lastToGo: number | null = null;
    for (const b of batches) {
      if (total <= this.maxBytes) break;
      total -= b.bytes;
      lastToGo = b.key;
    }
    if (lastToGo !== null) await result((await this.store("readwrite")).delete(IDBKeyRange.upperBound(lastToGo)));
  }

  /** Size of each batch, oldest first, without reading the contents. */
  private async sizes(): Promise<{ key: number; bytes: number }[]> {
    const req = (await this.store("readonly")).index("bytes").openKeyCursor();
    return new Promise((resolve, reject) => {
      const out: { key: number; bytes: number }[] = [];
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(out.sort((a, b) => a.key - b.key));
        out.push({ key: cursor.primaryKey as number, bytes: cursor.key as number });
        cursor.continue();
      };
    });
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true }).createIndex("bytes", "bytes");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB is unavailable"));
    });
    return (await this.db).transaction(STORE, mode).objectStore(STORE);
  }
}
