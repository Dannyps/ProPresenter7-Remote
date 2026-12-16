/**
 * HTTP front for MockEngine, written against the Fetch API's Request and
 * Response so the same code serves Node (mock/node.ts) and runs in the browser
 * as the app's built-in demo.
 */
import { EngineError, type MockEngine } from "./engine";

export type Handler = (req: Request) => Promise<Response>;

export interface HandlerOptions {
  /** Send permissive CORS headers (default true). Turn off to rehearse a CORS-blocked setup. */
  cors?: boolean;
}

const enc = new TextEncoder();

export function createHandler(engine: MockEngine, opts: HandlerOptions = {}): Handler {
  const cors = opts.cors ?? true;
  const corsHeaders: Record<string, string> = cors
    ? {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      }
    : {};

  // ProPresenter ends every JSON body with a blank line, not only streamed ones.
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data) + "\r\n\r\n", { status, headers: { "Content-Type": "application/json", ...corsHeaders } });
  const empty = (status = 204) => new Response(null, { status, headers: corsHeaders });
  // A real 404 has an empty body.
  const error = (status: number, message: string) =>
    new Response(status === 404 ? null : message, { status, headers: { "Content-Type": "text/plain", ...corsHeaders } });

  /** A never-ending chunked JSON response, one document per CRLF CRLF. */
  const stream = (requested: string[], wrap: boolean) => {
    // status/updates always carries the clock, asked for or not, and it comes first.
    const topics = wrap ? ["timer/system_time", ...requested] : requested;
    let unsubscribe: (() => void) | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        unsubscribe = engine.subscribe(topics, (topic, data) => {
          try {
            controller.enqueue(enc.encode(JSON.stringify(wrap ? { url: topic, data } : data) + "\r\n\r\n"));
          } catch {
            unsubscribe?.();
          }
        });
      },
      cancel() {
        unsubscribe?.();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": wrap ? "application/octet-stream" : "application/json", ...corsHeaders },
    });
  };

  const readJson = async (req: Request): Promise<unknown> => {
    const text = await req.text();
    if (!text) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      throw new EngineError(400, "Body is not JSON");
    }
  };

  type Route = [method: string, pattern: RegExp, run: (m: string[], req: Request, url: URL) => Promise<Response> | Response];

  const routes: Route[] = [
    ["GET", /^\/version$/, () => json(engine.version())],
    [
      "POST",
      /^\/v1\/status\/updates$/,
      async (_m, req) => {
        const topics = await readJson(req);
        if (!Array.isArray(topics) || !topics.every((t) => typeof t === "string")) {
          throw new EngineError(400, "Expected a JSON array of endpoint paths");
        }
        const paths = topics.map((t: string) => t.replace(/^\/?(v1\/)?/, ""));
        // Like ProPresenter, refuse the whole stream if any topic is unknown.
        const unknown = paths.filter((t) => !engine.isTopic(t));
        if (unknown.length) return json(unknown.map((t) => `URL: ${t}. Error: 404 Not Found`), 400);
        return stream(paths, true);
      },
    ],
    ["GET", /^\/v1\/macros$/, () => json(engine.macroList())],
    ["GET", /^\/v1\/looks$/, () => json(engine.lookList())],
    ["GET", /^\/v1\/stage\/layouts$/, () => json(engine.stageLayoutList())],
    ["GET", /^\/v1\/stage\/screens$/, () => json(engine.stageScreens)],
    ["GET", /^\/v1\/stage\/screen\/([^/]+)\/layout$/, ([, screen]) => json(engine.stageScreenLayout(screen!))],
    [
      "GET",
      /^\/v1\/stage\/screen\/([^/]+)\/layout\/([^/]+)$/,
      ([, screen, layout]) => (engine.setStageLayout(screen!, layout!), empty()),
    ],
    ["GET", /^\/v1\/libraries$/, () => json(engine.libraries())],
    ["GET", /^\/v1\/library\/([^/]+)$/, ([, id]) => json(engine.library(id!))],
    // Nothing configured, as these are empty lists on a real machine too.
    ["GET", /^\/v1\/(video_inputs|masks|themes)$/, () => json([])],
    ["GET", /^\/v1\/playlist\/focused$/, () => json(engine.activePlaylistItem())],
    // Gone in 22.1 (use playlist/active).
    ["GET", /^\/v1\/playlist\/current$/, () => error(404, "")],
    ["GET", /^\/v1\/presentation\/active$/, () => json(engine.topic("presentation/current"))],
    ["GET", /^\/v1\/presentation\/focused$/, () => json(engine.focusedPresentation())],
    ["GET", /^\/v1\/presentation\/(active|focused)\/timeline$/, () => json({ is_running: false, current_time: 0 })],
    ["GET", /^\/v1\/presentation\/chord_chart$/, () => empty()],
    ["GET", /^\/v1\/announcement\/active$/, () => json({ announcement: null })],
    ["GET", /^\/v1\/transport\/(presentation|announcement|audio)\/auto_advance$/, () => json(false)],
    ["GET", /^\/v1\/prop\/([^/]+)\/(trigger|clear)$/, ([, id, op]) => (engine.setProp(id!, op === "trigger"), empty())],
    ["GET", /^\/v1\/playlists$/, () => json(engine.playlists())],
    ["GET", /^\/v1\/playlist\/([^/]+)$/, ([, id]) => json(engine.playlistById(id!))],
    [
      "GET",
      /^\/v1\/presentation\/([^/]+)\/thumbnail\/(\d+)$/,
      ([, uuid, index], _req, url) =>
        new Response(engine.thumbnailSvg(uuid!, Number(index), Number(url.searchParams.get("quality") ?? 640)), {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "max-age=3600", ...corsHeaders },
        }),
    ],
    [
      "GET",
      /^\/v1\/presentation\/([^/]+)\/trigger\/(\d+)$/,
      ([, uuid, index]) => (engine.trigger(uuid!, Number(index)), empty()),
    ],
    ["GET", /^\/v1\/trigger\/next$/, () => (engine.next(), empty())],
    ["GET", /^\/v1\/trigger\/previous$/, () => (engine.previous(), empty())],
    [
      "GET",
      /^\/v1\/trigger\/playlist\/([^/]+)\/([^/]+)\/(\d+)$/,
      ([, pl, item, cue]) => (engine.triggerPlaylistItem(pl!, item!, Number(cue)), empty()),
    ],
    ["GET", /^\/v1\/clear\/layer\/([^/]+)$/, ([, layer]) => (engine.clearLayer(layer!), empty())],
    ["GET", /^\/v1\/timer\/([^/]+)\/(start|stop|reset)$/, ([, id, op]) => (engine.timerOp(id!, op!), empty())],
    ["GET", /^\/v1\/timers\/(start|stop|reset)$/, ([, op]) => (engine.allTimersOp(op!), empty())],
    ["PUT", /^\/v1\/timer\/([^/]+)$/, async ([, id], req) => (engine.updateTimer(id!, await readJson(req)), empty())],
    [
      "PUT",
      /^\/v1\/stage\/message$/,
      async (_m, req) => {
        const body = await readJson(req);
        if (typeof body !== "string") throw new EngineError(400, "Expected a JSON string");
        engine.setStageMessage(body);
        return empty();
      },
    ],
    ["DELETE", /^\/v1\/stage\/message$/, () => (engine.setStageMessage(""), empty())],
    [
      "POST",
      /^\/v1\/message\/([^/]+)\/trigger$/,
      async ([, id], req) => {
        const body = (await readJson(req)) ?? [];
        if (!Array.isArray(body)) throw new EngineError(400, "Expected an array of tokens");
        engine.triggerMessage(id!, body);
        return empty();
      },
    ],
    ["GET", /^\/v1\/message\/([^/]+)\/clear$/, ([, id]) => (engine.clearMessage(id!), empty())],
    ["GET", /^\/v1\/macro\/([^/]+)\/trigger$/, ([, id]) => (engine.triggerMacro(id!), empty())],
    ["GET", /^\/v1\/look\/([^/]+)\/trigger$/, ([, id]) => (engine.triggerLook(id!), empty())],
    ["GET", /^\/v1\/presentation\/([^/]+)$/, ([, uuid]) => json(engine.presentationById(uuid!))],
  ];

  return async (req) => {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return empty(cors ? 204 : 405);
    const path = decodeURIComponent(url.pathname);
    try {
      // Streamable "topic" GETs, with or without ?chunked=true.
      const topic = path.replace(/^\/v1\//, "");
      if (req.method === "GET" && path.startsWith("/v1/") && engine.isTopic(topic)) {
        return url.searchParams.get("chunked") === "true" ? stream([topic], false) : json(engine.topic(topic));
      }
      for (const [method, pattern, run] of routes) {
        const m = pattern.exec(path);
        if (m && method === req.method) return await run([...m], req, url);
      }
      return error(404, `No route for ${req.method} ${path}`);
    } catch (err) {
      if (err instanceof EngineError) return error(err.status, err.message);
      console.error(err);
      return error(500, String(err));
    }
  };
}

/** A fetch() look-alike that answers from the handler; used by the in-browser demo. */
export function handlerFetch(handler: Handler, origin = "http://demo.invalid") {
  return async (input: string, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    signal?.throwIfAborted();
    const res = await handler(new Request(new URL(input, origin), init));
    if (!res.body || !signal) return res;
    // Make aborting the request end the body, as a real fetch would.
    const reader = res.body.getReader();
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const onAbort = () => {
      void reader.cancel().catch(() => {});
      try {
        ctrl?.error(new DOMException("The operation was aborted.", "AbortError"));
      } catch {
        /* already closed */
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
      async pull(c) {
        const { done, value } = await reader.read();
        if (done) {
          signal.removeEventListener("abort", onAbort);
          c.close();
        } else c.enqueue(value);
      },
      cancel(reason) {
        signal.removeEventListener("abort", onAbort);
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}
