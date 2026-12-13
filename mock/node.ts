/** Serve the mock over real HTTP from Node, for the dev server and integration tests. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { MockEngine, type EngineOptions } from "./engine";
import { createHandler, type Handler, type HandlerOptions } from "./handler";

/** Adapt a Fetch-style handler to Node's (req, res) listener / Connect middleware. */
export function toNodeListener(handler: Handler) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const host = req.headers.host ?? "localhost";
    const request = new Request(new URL(req.url ?? "/", `http://${host}`), {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: chunks.length && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : undefined,
    });
    const response = await handler(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) {
      res.end();
      return;
    }
    const reader = response.body.getReader();
    res.on("close", () => void reader.cancel().catch(() => {}));
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    } catch {
      /* client went away */
    }
    res.end();
  };
}

export interface MockServer {
  url: string;
  port: number;
  engine: MockEngine;
  close(): Promise<void>;
}

export async function startMockServer(
  opts: { port?: number; host?: string; engine?: EngineOptions } & HandlerOptions = {},
): Promise<MockServer> {
  const engine = new MockEngine(opts.engine);
  const server = createServer(toNodeListener(createHandler(engine, opts)));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", () => resolve());
  });
  engine.start();
  const { port } = server.address() as AddressInfo;
  const host = opts.host && opts.host !== "0.0.0.0" ? opts.host : "127.0.0.1";
  return {
    url: `http://${host}:${port}`,
    port,
    engine,
    close: () =>
      new Promise<void>((resolve) => {
        engine.stop();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
