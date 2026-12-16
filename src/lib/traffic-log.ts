/**
 * Keeps a log of everything exchanged with ProPresenter, exactly as sent and
 * received, so its behaviour can be studied (and the mock improved) offline.
 * Wraps fetch, so it needs no knowledge of the API. One JSON object per line.
 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Fields every entry has: `at` is the time in ms, `session` one page load. */
export type TrafficEntry = { at: number; session: string } & (
  | { kind: "session"; app: string; userAgent: string }
  | { kind: "request"; id: number; method: string; url: string; body?: string }
  | { kind: "response"; id: number; status: number; ms: number; headers: Record<string, string> }
  /** A complete body. Binary ones are logged by size only. */
  | { kind: "body"; id: number; text?: string; bytes?: number }
  /** A piece of a live stream, cut where the network cut it. */
  | { kind: "chunk"; id: number; text: string }
  /** `error` is set when the stream broke instead of ending. */
  | { kind: "end"; id: number; error?: string }
  /** The request got no answer at all. */
  | { kind: "failed"; id: number; ms: number; error: string }
  /** Something the app noticed, such as a connection state change. */
  | { kind: "note"; what: string; data: unknown }
);
type Payload<T> = T extends unknown ? Omit<T, "at" | "session"> : never;

export interface LogSink {
  write(lines: string[]): Promise<void>;
}

export interface TrafficLogOptions {
  now?: () => number;
  session?: string;
  /** Lines are written in batches this often; 0 writes at once. */
  flushMs?: number;
}

const describe = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));

export class TrafficLog {
  private readonly now: () => number;
  private readonly session: string;
  private readonly flushMs: number;
  private pending: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private started = false;
  private broken = false;
  private nextId = 1;

  constructor(
    private readonly sink: LogSink,
    opts: TrafficLogOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.flushMs = opts.flushMs ?? 1000;
    // Not crypto.randomUUID(): it's missing on plain http:// pages.
    this.session = opts.session ?? `${new Date(this.now()).toISOString()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  note(what: string, data: unknown): void {
    this.add({ kind: "note", what, data });
  }

  /** Write what's pending. Logging must never get in the app's way, so failures only warn. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const lines = this.pending;
    this.pending = [];
    if (lines.length && !this.broken) {
      this.writing = this.writing
        .then(() => (this.broken ? undefined : this.sink.write(lines)))
        .catch((err) => {
          this.broken = true;
          console.warn("Connection log stopped:", err);
        });
    }
    return this.writing;
  }

  /** A fetch that logs everything passing through it. */
  wrap(fetch: FetchLike): FetchLike {
    return async (input, init) => {
      const id = this.nextId++;
      const start = this.now();
      this.add({ kind: "request", id, method: init?.method ?? "GET", url: input, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
      let res: Response;
      try {
        res = await fetch(input, init);
      } catch (err) {
        this.add({ kind: "failed", id, ms: this.now() - start, error: describe(err) });
        throw err;
      }
      const headers = Object.fromEntries(res.headers);
      this.add({ kind: "response", id, status: res.status, ms: this.now() - start, headers });
      if (!res.body) return res;
      if (res.ok && /\/status\/updates$/.test(input)) return this.tapStream(id, res, res.body);

      const copy = res.clone();
      const done = /json|text|octet-stream/.test(headers["content-type"] ?? "text")
        ? copy.text().then((text) => this.add({ kind: "body", id, text }))
        : copy.arrayBuffer().then((b) => this.add({ kind: "body", id, bytes: b.byteLength }));
      done.catch((err) => this.add({ kind: "end", id, error: describe(err) }));
      return res;
    };
  }

  private tapStream(id: number, res: Response, source: ReadableStream<Uint8Array>): Response {
    const reader = source.getReader();
    const decoder = new TextDecoder();
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read();
          if (done) {
            this.add({ kind: "end", id });
            controller.close();
            return;
          }
          this.add({ kind: "chunk", id, text: decoder.decode(value, { stream: true }) });
          controller.enqueue(value);
        } catch (err) {
          this.add({ kind: "end", id, error: describe(err) });
          controller.error(err);
        }
      },
      cancel: (reason) => {
        this.add({ kind: "end", id, error: "closed by the app" });
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  }

  private add(payload: Payload<TrafficEntry>): void {
    if (this.broken) return;
    if (!this.started) {
      this.started = true;
      this.add({ kind: "session", app: typeof location === "undefined" ? "" : location.href, userAgent: globalThis.navigator?.userAgent ?? "" });
    }
    this.pending.push(JSON.stringify({ at: this.now(), session: this.session, ...payload }));
    if (this.flushMs === 0) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.flushMs);
  }
}
