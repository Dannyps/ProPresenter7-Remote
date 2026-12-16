/**
 * Run the mock ProPresenter as a standalone server:
 *   npm run mock -- [--port 50001] [--host 0.0.0.0] [--autoplay 8] [--no-cors] [--api 22.1|7.9]
 */
import { startMockServer } from "./node";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const server = await startMockServer({
  port: Number(value("port", "50001")),
  host: value("host", "127.0.0.1"),
  cors: !flag("no-cors"),
  engine: { autoplayMs: Number(value("autoplay", "8")) * 1000, api: value("api", "22.1") === "7.9" ? "7.9" : "22.1" },
});

console.log(`Mock ProPresenter listening on ${server.url}`);
console.log(`Autoplay: ${value("autoplay", "8")} s per slide (0 = off). CORS: ${flag("no-cors") ? "off" : "on"}.`);

const shutdown = () => void server.close().then(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
