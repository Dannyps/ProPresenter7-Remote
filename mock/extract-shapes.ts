/**
 * Turn a recording of a real ProPresenter (kept out of git: it holds real names
 * and lyrics) into the content-free tests/fixtures/pp22.1-shapes.json:
 *   npx tsx mock/extract-shapes.ts docs/api-capture/pp22.1 tests/fixtures/pp22.1-shapes.json
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shapeOf } from "./shapes";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error("usage: extract-shapes.ts CAPTURE_DIR OUT_FILE");

const samples = new Map<string, unknown[]>();
const add = (path: string, body: unknown) => {
  const key = path.replace(/^\/?(v1\/)?/, "").replace(/\?.*$/, "").replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "{id}");
  // Themes were looked up by name, which is content.
  if (key.startsWith("theme/")) return;
  samples.set(key, [...(samples.get(key) ?? []), body]);
};

for (const f of readdirSync(join(dir, "responses"))) {
  const r = JSON.parse(readFileSync(join(dir, "responses", f), "utf8"));
  if (r.status === 200 && r.body !== undefined) add(r.request.path, r.body);
}
for (const f of readdirSync(join(dir, "streams"))) {
  if (!f.startsWith("updates__") || !f.endsWith(".txt")) continue;
  for (const frame of readFileSync(join(dir, "streams", f), "utf8").split("\r\n\r\n")) {
    if (!frame.startsWith('{"url"')) continue;
    try {
      const { url, data } = JSON.parse(frame);
      add(url, data);
    } catch {
      /* cut off when the recording stopped */
    }
  }
}
const shapes = Object.fromEntries([...samples].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, shapeOf(v)]));
// One endpoint per line keeps diffs readable.
const lines = Object.entries(shapes).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
writeFileSync(out, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${samples.size} endpoints`);
