import { afterEach, describe, expect, it, vi } from "vitest";
import { startMockServer } from "../mock/node";
import { TrafficLog, type TrafficEntry } from "../src/lib/traffic-log";
import { Pro7HttpService } from "../src/services/pro7-http";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function memoryLog() {
  const entries: TrafficEntry[] = [];
  const log = new TrafficLog({ write: async (lines) => void entries.push(...lines.map((l) => JSON.parse(l))) }, { flushMs: 0 });
  return { entries, log };
}
const of = <K extends TrafficEntry["kind"]>(entries: TrafficEntry[], kind: K) =>
  entries.filter((e): e is Extract<TrafficEntry, { kind: K }> => e.kind === kind);

describe("connection log", () => {
  it("records requests, commands, answers and the stream, without disturbing the app", async () => {
    const server = await startMockServer({ engine: { tickMs: 50 } });
    cleanups.push(() => server.close());
    const { entries, log } = memoryLog();
    const service = new Pro7HttpService({ baseUrl: server.url, fetch: log.wrap((i, init) => fetch(i, init)) });
    cleanups.push(() => service.disconnect());
    let stageMessage = "";
    service.on("stageMessage", (m) => (stageMessage = m));
    service.connect();
    await vi.waitFor(() => expect(of(entries, "chunk").length).toBeGreaterThan(3));
    await service.setStageMessage("Olá, São João");
    await vi.waitFor(() => expect(stageMessage).toBe("Olá, São João"));
    await expect(service.timer("nope", "start")).rejects.toThrow(/404/);

    expect(entries[0]!.kind).toBe("session");
    const requests = of(entries, "request");
    const answer = (id: number) => of(entries, "response").find((r) => r.id === id)!;
    const put = requests.find((r) => r.method === "PUT")!;
    expect(put).toMatchObject({ url: `${server.url}/v1/stage/message`, body: '"Olá, São João"' });
    expect(answer(put.id).status).toBe(204);
    expect(answer(requests.find((r) => r.url.endsWith("/timer/nope/start"))!.id).status).toBe(404);
    // Bodies are kept byte for byte, blank line included.
    const version = requests.find((r) => r.url.endsWith("/version"))!;
    expect(of(entries, "body").find((b) => b.id === version.id)!.text).toMatch(/^\{"name".*\}\r\n\r\n$/);
    const updates = requests.find((r) => r.url.endsWith("/status/updates"))!;
    const stream = () => of(entries, "chunk").filter((c) => c.id === updates.id).map((c) => c.text).join("");
    expect(stream()).toContain('{"url":"stage/message","data":"Olá, São João"}\r\n\r\n');

    service.disconnect();
    await vi.waitFor(() => expect(of(entries, "end").some((e) => e.id === updates.id && e.error)).toBe(true));
    await vi.waitFor(() => expect(server.engine.subscriberCount).toBe(0));
  });

  it("records requests that got no answer, and passes the error on", async () => {
    const { entries, log } = memoryLog();
    const failing = log.wrap(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(failing("http://pp/version")).rejects.toThrow("Failed to fetch");
    await log.flush();
    expect(of(entries, "failed")).toMatchObject([{ id: 1, error: "TypeError: Failed to fetch" }]);
  });

  it("keeps the app working when the log can't be stored", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const write = vi.fn().mockRejectedValue(new Error("quota"));
    const log = new TrafficLog({ write }, { flushMs: 0 });
    const fetch = log.wrap(async () => new Response("{}"));
    await (await fetch("http://pp/version")).text();
    await log.flush();
    expect(await (await fetch("http://pp/version")).text()).toBe("{}");
    await log.flush();
    expect(write).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
