/** Thin fetch wrapper for the ProPresenter HTTP API. */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly path: string,
    /** The response body of an HTTP error, which ProPresenter uses for details. */
    readonly body?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** e.g. "http://192.168.1.20:50001", or "" for same-origin (reverse proxy). */
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export class ApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    // Bind so browsers don't throw "Illegal invocation" on a detached fetch.
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  url(path: string): string {
    return `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  }

  /** Send a request; resolves with the response for any 2xx, throws ApiError otherwise. */
  async request(path: string, init: RequestInit & { timeoutMs?: number | null } = {}): Promise<Response> {
    const { timeoutMs = this.timeoutMs, signal, ...rest } = init;
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    // A streaming request (no timeout) must stay abortable while its body is
    // read, so it keeps the listener; everything else drops it once answered.
    const streaming = timeoutMs === null;
    const timer = timeoutMs ? setTimeout(() => controller.abort(new Error("timeout")), timeoutMs) : null;
    let res: Response;
    try {
      res = await this.fetchImpl(this.url(path), { ...rest, signal: controller.signal });
    } catch (err) {
      const reason = controller.signal.aborted && !signal?.aborted ? `timed out after ${timeoutMs} ms` : describe(err);
      throw new ApiError(`${path}: ${reason}`, null, path);
    } finally {
      if (timer) clearTimeout(timer);
      if (!streaming) signal?.removeEventListener("abort", onAbort);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(`${path}: HTTP ${res.status}`, res.status, path, body);
    }
    return res;
  }

  async getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const res = await this.request(path, { signal });
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Fire a command. Commands answer with an empty 2xx body. */
  async send(path: string, method: "GET" | "PUT" | "POST" | "DELETE" = "GET", body?: unknown): Promise<void> {
    await this.request(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    // Browsers report CORS refusals and unreachable hosts identically.
    if (err.name === "TypeError") return "network error (host unreachable, or the browser blocked the request)";
    return err.message;
  }
  return String(err);
}

/** Encode an ID path segment (names can contain spaces, slashes and non-ASCII). */
export const seg = (v: string | number) => encodeURIComponent(String(v));
