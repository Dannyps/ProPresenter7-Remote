/**
 * Turn recordings of a real ProPresenter (kept out of git: they hold real names
 * and lyrics) into the content-free tests/fixtures/pp22.1-shapes.json:
 *   npx tsx mock/extract-shapes.ts docs/api-capture/pp22.1 tests/fixtures/pp22.1-shapes.json
 * Give several recordings to combine them. Each is a capture folder or a log
 * downloaded from the app (Settings > Connection log).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TrafficEntry } from "../src/lib/traffic-log";
import { shapeOf } from "./shapes";

const sources = process.argv.slice(2);
const out = sources.pop();
if (!out || !sources.length) throw new Error("usage: extract-shapes.ts RECORDING... OUT_FILE");

const samples = new Map<string, unknown[]>();
const add = (path: string, body: unknown) => {
  const key = path.replace(/^\/?(v1\/)?/, "").replace(/\?.*$/, "").replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "{id}");
  // Themes were looked up by name, which is content.
  if (key.startsWith("theme/")) return;
  samples.set(key, [...(samples.get(key) ?? []), body]);
};

/** One {url, data} document per blank line, as status/updates sends them. */
const addFrames = (text: string) => {
  for (const frame of text.split("\r\n\r\n")) {
    if (!frame.startsWith('{"url"')) continue;
    try {
      const { url, data } = JSON.parse(frame);
      add(url, data);
    } catch {
      /* cut off when the recording stopped */
    }
  }
};

/** A log downloaded from the app's settings. Entries of several page loads may be interleaved. */
const addLog = (file: string) => {
  const requests = new Map<string, { method: string; url: string; status?: number }>();
  const streams = new Map<string, string>();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const e = JSON.parse(line) as TrafficEntry;
    if (!("id" in e)) continue;
    const key = `${e.session}/${e.id}`;
    if (e.kind === "request") requests.set(key, { method: e.method, url: e.url });
    const request = requests.get(key);
    if (e.kind === "response" && request) request.status = e.status;
    if (e.kind === "chunk") streams.set(key, (streams.get(key) ?? "") + e.text);
    if (e.kind === "body" && e.text && request?.method === "GET" && request.status === 200) {
      add(new URL(request.url, "http://host").pathname, JSON.parse(e.text));
    }
  }
  for (const text of streams.values()) addFrames(text);
};

const addCapture = (dir: string) => {
  for (const f of readdirSync(join(dir, "responses"))) {
    const r = JSON.parse(readFileSync(join(dir, "responses", f), "utf8"));
    if (r.status === 200 && r.body !== undefined) add(r.request.path, r.body);
  }
  for (const f of readdirSync(join(dir, "streams"))) {
    if (f.startsWith("updates__") && f.endsWith(".txt")) addFrames(readFileSync(join(dir, "streams", f), "utf8"));
  }
};

for (const source of sources) {
  if (statSync(source).isDirectory()) addCapture(source);
  else addLog(source);
}
const shapes = Object.fromEntries([...samples].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, shapeOf(v)]));
// One endpoint per line keeps diffs readable.
const lines = Object.entries(shapes).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
writeFileSync(out, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${samples.size} endpoints`);
