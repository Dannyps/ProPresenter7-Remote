/**
 * The mock answers the way a real ProPresenter 22.1 did. The reference holds
 * structure only; regenerate it with mock/extract-shapes.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { MockEngine, TOPICS } from "../mock/engine";
import { createHandler } from "../mock/handler";
import { mismatches, type Shape } from "../mock/shapes";
import { STREAM_TOPICS } from "../src/services/pro7-http";
import recorded from "./fixtures/pp22.1-shapes.json";

const shapes = recorded as unknown as Record<string, Shape>;

/** Things the mock does that the recording has no example of. */
const NOT_RECORDED = [
  /^timers.*\.elapsed: unknown field/, // that machine had no count-up timer
  /^status\/slide \.(current|next): null/, // never recorded on a last slide, or with slides cleared
  /^timers\/current.*"overrunning" never recorded/, // no timer ran over while recording
];

let now = new Date(2026, 0, 4, 10, 0, 0).getTime();
const engine = new MockEngine({ now: () => now });
const handler = createHandler(engine);
const call = (path: string, init?: RequestInit) => handler(new Request(`http://mock${path}`, init));
const problems = (key: string, data: unknown) =>
  mismatches(data, shapes[key]!)
    .map((m) => `${key} ${m}`)
    .filter((m) => !NOT_RECORDED.some((r) => r.test(m)));

describe("mock against the 22.1 recording", () => {
  const uuid = engine.presentations[3]!.id!.uuid;
  const ids: Record<string, string> = {
    "playlist/{id}": "playlist/0",
    "library/{id}": "library/0",
    "presentation/{id}": `presentation/${uuid}`,
  };
  const plain = [
    "version", "playlists", "libraries", "looks", "stage/layouts", "stage/screens", "playlist/focused", "presentation/active",
    "presentation/focused", "presentation/active/timeline", "announcement/active", "transport/presentation/auto_advance",
  ];

  it.each([...TOPICS, ...plain, ...Object.keys(ids)])("GET %s has the recorded structure", async (key) => {
    expect(shapes[key], "recorded").toBeDefined();
    const res = await call(key === "version" ? "/version" : `/v1/${ids[key] ?? key}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.endsWith("\r\n\r\n")).toBe(true);
    expect(problems(key, JSON.parse(text))).toEqual([]);
  });

  it("keeps that structure through every slide, and with the output cleared", () => {
    for (let i = 0; i < 40; i++) {
      engine.next();
      for (const t of ["presentation/current", "presentation/slide_index", "status/slide", "playlist/active"] as const) {
        expect(problems(t, engine.topic(t))).toEqual([]);
      }
    }
    engine.clearLayer("media");
    for (const t of ["transport/presentation/current", "timer/video_countdown", "status/layers"] as const) {
      expect(problems(t, engine.topic(t))).toEqual([]);
    }
  });

  it("subscribes the app to topics that 22.1 streams", () => {
    for (const t of STREAM_TOPICS) expect(shapes[t], t).toBeDefined();
  });

  it("refuses a stream with an unknown topic, with the recorded body", async () => {
    const res = await call("/v1/status/updates", { method: "POST", body: '["timers","playlist/current"]' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(["URL: playlist/current. Error: 404 Not Found"]);
    const missing = await call("/v1/playlist/current");
    expect([missing.status, await missing.text()]).toEqual([404, ""]);
  });
});

describe("what the mock pushes", () => {
  const intervals: MockEngine[] = [];
  afterEach(() => intervals.splice(0).forEach((e) => e.stop()));

  it("always sends the clock, but timer readings only while one runs", async () => {
    const quiet = new MockEngine({ tickMs: 10 });
    intervals.push(quiet);
    quiet.allTimersOp("stop");
    quiet.start();
    const res = await createHandler(quiet)(new Request("http://mock/v1/status/updates", { method: "POST", body: '["timers/current"]' }));
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    const reader = res.body!.getReader();
    const urls: string[] = [];
    const read = async (n: number) => {
      urls.length = 0;
      while (urls.length < n) urls.push(JSON.parse(new TextDecoder().decode((await reader.read()).value)).url);
      return [...urls];
    };
    expect(await read(5)).toEqual(["timer/system_time", "timers/current", "timer/system_time", "timer/system_time", "timer/system_time"]);
    quiet.timerOp("0", "start");
    expect(await read(6)).toContain("timers/current");
    await reader.cancel();
  });

  it("counts cues along the arrangement", () => {
    const e = new MockEngine();
    const song = e.presentations.find((p) => p.id?.name === "Blessed Assurance")!;
    e.trigger(song.id!.uuid, 9);
    expect(song.total_cues).toBe(8);
    expect(e.topic("presentation/slide_index")).toMatchObject({ presentation_index: { index: 9, total_cues: 14, remaining_cues: 4 } });
  });

  it("shows a stopped time-of-day timer as that time, and overruns below zero", () => {
    const e = new MockEngine({ now: () => now });
    const read = () => e.topic("timers/current") as { time: string; state: string }[];
    expect(read()[4]).toMatchObject({ time: "09:05:00", state: "stopped" });
    expect(read()[0]).toMatchObject({ time: "00:01:30", state: "running" });
    now += 95_000;
    expect(read()[0]).toMatchObject({ time: "-00:00:05", state: "overrunning" });
  });
});
