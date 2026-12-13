import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Dev server modes:
 *   npm run dev:mock            mock ProPresenter served at /v1 by the dev server itself
 *   PP_TARGET=http://host:port npm run dev
 *                               proxy /v1 and /version to a real ProPresenter
 *   npm run dev                 no backend; configure a host in Settings or use ?demo
 * In the first two the app defaults to same-origin requests, so CORS never matters.
 */
const mock = process.env.MOCK === "1";
const target = process.env.PP_TARGET;

function mockProPresenter(): Plugin {
  return {
    name: "mock-propresenter",
    async configureServer(server) {
      // Loaded through Vite so the TypeScript sources need no build step.
      const { MockEngine } = (await server.ssrLoadModule("/mock/engine.ts")) as typeof import("./mock/engine");
      const { createHandler } = (await server.ssrLoadModule("/mock/handler.ts")) as typeof import("./mock/handler");
      const { toNodeListener } = (await server.ssrLoadModule("/mock/node.ts")) as typeof import("./mock/node");
      const engine = new MockEngine({ autoplayMs: Number(process.env.MOCK_AUTOPLAY ?? 8) * 1000 });
      engine.start();
      const listener = toNodeListener(createHandler(engine));
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith("/v1/") || req.url === "/version") void listener(req, res);
        else next();
      });
      server.httpServer?.once("close", () => engine.stop());
      server.config.logger.info("  ➜  Mock ProPresenter: /v1 and /version are served by the dev server");
    },
  };
}

export default defineConfig({
  plugins: mock ? [mockProPresenter()] : [],
  define: {
    "import.meta.env.VITE_SAME_ORIGIN": JSON.stringify(mock || target ? "1" : "0"),
  },
  server: {
    host: true,
    proxy: target && !mock ? { "/v1": { target, changeOrigin: true }, "/version": { target, changeOrigin: true } } : undefined,
  },
  build: { target: "es2022", sourcemap: true },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 15000,
  },
});
