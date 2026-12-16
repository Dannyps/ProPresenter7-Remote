import { describe, expect, it, vi } from "vitest";
import {
  countdownEndsAt,
  formatDuration,
  formatDurationInput,
  formatTimeOfDay,
  parseClockString,
  parseDurationInput,
  parseTimeOfDay,
  timerLevel,
  timerValueAt,
} from "../src/domain/time";
import { cssColor, findSlide, firstLine } from "../src/domain/presentation";
import type { Timer } from "../src/domain/models";
import { readJsonStream, splitFrames } from "../src/services/pro7-http/stream";
import * as map from "../src/services/pro7-http/mappers";
import { createStore, shallowEqual } from "../src/state/store";
import { bindService, createAppStore, selectFeaturedTimer, selectLiveSlide } from "../src/state/app-state";
import { Emitter } from "../src/lib/emitter";
import type { ProPresenterService, ServiceEvents } from "../src/domain/service";
import { apiBase, loadConfig } from "../src/config";
import { previewMessage } from "../src/ui/components/messages";

const countdown: Timer = { id: { uuid: "t", name: "Pregação", index: 0 }, kind: "countdown", allowsOverrun: true, durationSec: 60 };
const elapsed: Timer = { ...countdown, kind: "elapsed" };

describe("parseClockString", () => {
  it.each([
    ["00:05:00", 300_000],
    ["-00:01:30", -90_000],
    ["01:02:03.50", 3_723_500],
    ["4:05", 245_000],
    ["-01:30:00", -5_400_000], // the old app got this one wrong
    ["  12 ", 12_000],
  ])("%s -> %d", (input, ms) => expect(parseClockString(input)).toBe(ms));

  it("rejects non-times", () => {
    expect(parseClockString("soon")).toBeNull();
    expect(parseClockString("")).toBeNull();
  });
});

describe("formatDuration", () => {
  it("rounds countdowns away from zero", () => {
    expect(formatDuration(4_200)).toBe("0:05");
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(-200)).toBe("-0:01");
    expect(formatDuration(3_723_000)).toBe("1:02:03");
  });
  it("rounds count-up timers down", () => {
    expect(formatDuration(4_900, { roundUp: false })).toBe("0:04");
  });
  it("can force hours", () => expect(formatDuration(65_000, { alwaysHours: true })).toBe("0:01:05"));
});

describe("timer interpolation and levels", () => {
  const reading = { uuid: "t", ms: 10_000, running: true, at: 1_000 };
  it("counts down from the last reading, into overrun", () => {
    expect(timerValueAt(reading, countdown, 4_000)).toBe(7_000);
    expect(timerValueAt(reading, countdown, 13_000)).toBe(-2_000);
  });
  it("clamps at zero when overrun is not allowed", () => {
    expect(timerValueAt(reading, { ...countdown, allowsOverrun: false }, 13_000)).toBe(0);
  });
  it("counts elapsed timers up and holds paused ones", () => {
    expect(timerValueAt(reading, elapsed, 4_000)).toBe(13_000);
    expect(timerValueAt({ ...reading, running: false }, countdown, 99_000)).toBe(10_000);
  });
  it("classifies levels", () => {
    const th = { warnSec: 300, dangerSec: 60 };
    expect(timerLevel(600_000, true, countdown, th)).toBe("normal");
    expect(timerLevel(200_000, true, countdown, th)).toBe("warn");
    expect(timerLevel(30_000, true, countdown, th)).toBe("danger");
    expect(timerLevel(-1, true, countdown, th)).toBe("overrun");
    expect(timerLevel(30_000, false, countdown, th)).toBe("idle");
    expect(timerLevel(30_000, true, elapsed, th)).toBe("normal");
  });
  it("computes the end time of a running countdown", () => {
    expect(countdownEndsAt(reading, countdown)).toBe(11_000);
    expect(countdownEndsAt(reading, elapsed)).toBeNull();
  });
});

describe("timer edit inputs", () => {
  it("reads durations the way people type them", () => {
    expect(parseDurationInput("5")).toBe(300);
    expect(parseDurationInput("1,5")).toBe(90);
    expect(parseDurationInput("4:30")).toBe(270);
    expect(parseDurationInput("1:05:00")).toBe(3900);
    expect(parseDurationInput("4:75")).toBeNull();
    expect(parseDurationInput("soon")).toBeNull();
    expect(formatDurationInput(270)).toBe("4:30");
    expect(formatDurationInput(3900)).toBe("1:05:00");
  });
  it("reads and writes times of day", () => {
    expect(parseTimeOfDay("19:30")).toBe(70200);
    expect(parseTimeOfDay("24:00")).toBeNull();
    expect(formatTimeOfDay(70200)).toBe("19:30");
    expect(formatTimeOfDay(-60)).toBe("23:59");
  });
});

describe("message preview", () => {
  it("fills tokens and leaves unfilled ones visible", () => {
    expect(previewMessage("Car {Plate}, please move", { Plate: " AA-00-BB " })).toBe("Car AA-00-BB, please move");
    expect(previewMessage("Car {Plate} at {Time}", { Plate: "" })).toBe("Car {Plate} at {Time}");
  });
});

describe("stream framing", () => {
  it("splits on CRLF CRLF and keeps the remainder", () => {
    expect(splitFrames('{"a":1}\r\n\r\n{"b":2}\r\n\r\n{"c"')).toEqual({ frames: ['{"a":1}', '{"b":2}'], rest: '{"c"' });
    expect(splitFrames("{}\n\n")).toEqual({ frames: ["{}"], rest: "" });
  });

  it("reassembles documents across arbitrary chunk boundaries, including split UTF-8", async () => {
    const text = '{"url":"stage/message","data":"Olá ção"}\r\n\r\n{"url":"timers","data":[]}\r\n\r\n{"tail":true}';
    const bytes = new TextEncoder().encode(text);
    // Feed it one byte at a time: the worst case for framing and decoding.
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const b of bytes) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    });
    const out: unknown[] = [];
    for await (const doc of readJsonStream(body)) out.push(doc);
    expect(out).toEqual([{ url: "stage/message", data: "Olá ção" }, { url: "timers", data: [] }, { tail: true }]);
  });

  it("skips malformed frames and keeps going", async () => {
    const body = new Response('{"ok":1}\r\n\r\nnot json\r\n\r\n{"ok":2}\r\n\r\n').body!;
    const bad = vi.fn();
    const out: unknown[] = [];
    for await (const doc of readJsonStream(body, bad)) out.push(doc);
    expect(out).toEqual([{ ok: 1 }, { ok: 2 }]);
    expect(bad).toHaveBeenCalledOnce();
  });
});

describe("timer mapping", () => {
  it("normalises countdown-to-time to 24-hour seconds and round-trips edits", () => {
    const id = { uuid: "t", name: "T", index: 0 };
    expect(map.mapTimer({ id, allows_overrun: false, count_down_to_time: { time_of_day: 7 * 3600, period: "pm" } }).targetTimeSec).toBe(19 * 3600);
    expect(map.mapTimer({ id, allows_overrun: false, count_down_to_time: { time_of_day: 12 * 3600, period: "am" } }).targetTimeSec).toBe(0);
    expect(map.mapTimer({ id, allows_overrun: true, elapsed: { start_time: 60 } })).toMatchObject({ elapsedStartSec: 60, elapsedEndSec: null });
    expect(map.timerEditDto("t", { kind: "countdown", name: "N", allowsOverrun: true, durationSec: 300.4 })).toEqual({
      id: { uuid: "t", name: "N", index: 0 },
      allows_overrun: true,
      countdown: { duration: 300 },
    });
  });
});

describe("mappers", () => {
  it("numbers cues across groups", () => {
    const p = map.mapPresentation({
      id: { uuid: "p", name: "Song", index: 0 },
      has_timeline: false,
      groups: [
        { name: "V1", color: { red: 1, green: 0, blue: 0, alpha: 1 }, slides: [{ enabled: true, notes: "", text: "a", label: "" }] },
        { name: "C", slides: [{ enabled: false, notes: "n", text: "b", label: "L" }, { enabled: true, notes: "", text: "c", label: "" }] },
      ],
    })!;
    expect(p.slideCount).toBe(3);
    expect(p.groups[1]!.slides.map((s) => s.index)).toEqual([1, 2]);
    expect(p.groups[1]!.slides[0]).toMatchObject({ enabled: false, notes: "n", label: "L" });
    expect(findSlide(p, 2)?.group.name).toBe("C");
  });

  it("reads the slide index in the 22.1 and the 7.9 format", () => {
    const entry = { index: 2, presentation_id: { uuid: "p", name: "Song", index: 0 } };
    expect(map.mapSlideIndex({ presentation_index: entry })).toEqual({ presentationUuid: "p", index: 2 });
    expect(map.mapSlideIndex({ presentation: entry })).toEqual({ presentationUuid: "p", index: 2 });
    expect(map.mapSlideIndex({ presentation_index: null })).toBeNull();
  });

  it("falls back to the plain group order when the arrangement in use isn't listed", () => {
    const slide = (text: string) => ({ enabled: true, notes: "", text, label: "" });
    const p = map.mapPresentation({
      id: { uuid: "p", name: "Song", index: 0 },
      has_timeline: false,
      groups: [{ uuid: "a", name: "A", slides: [slide("\rone\r\ntwo")] }, { uuid: "b", name: "B", slides: [slide("\r")], color: { red: 0, green: 0, blue: 0, alpha: 0 } }],
      arrangements: [{ id: { uuid: "x", name: "Master", index: 0 }, groups: ["b", "a"], total_cues: 2 }],
      current_arrangement: "not-listed",
    })!;
    expect(p.groups.map((g) => g.name)).toEqual(["A", "B"]);
    expect(p.groups.map((g) => g.slides[0]!.text)).toEqual(["one\ntwo", ""]);
    expect(p.groups[1]!.color).toBeNull();
  });

  it("maps every timer kind and reading", () => {
    const timers = map.mapTimers([
      { id: { uuid: "a", name: "A", index: 0 }, allows_overrun: true, countdown: { duration: 300 } },
      { id: { uuid: "b", name: "B", index: 1 }, allows_overrun: false, count_down_to_time: { time_of_day: 0, period: "am" } },
      { id: { uuid: "c", name: "C", index: 2 }, allows_overrun: true, elapsed: { start_time: 0 } },
    ]);
    expect(timers.map((t) => t.kind)).toEqual(["countdown", "countdownToTime", "elapsed"]);
    expect(timers[0]!.durationSec).toBe(300);
    const readings = map.mapTimerReadings(
      [
        { id: { uuid: "a", name: "A", index: 0 }, time: "-00:00:05", is_active: true },
        { id: { uuid: "b", name: "B", index: 1 }, time: "garbage" },
        { id: { uuid: "c", name: "C", index: 2 }, time: "00:10:00", state: "running" },
        { id: { uuid: "d", name: "D", index: 3 }, time: "-00:00:03", state: "overrunning" },
        { id: { uuid: "e", name: "E", index: 4 }, time: "05:05:00", state: "stopped" },
      ],
      42,
    );
    expect(readings).toEqual([
      { uuid: "a", ms: -5000, running: true, at: 42 },
      { uuid: "c", ms: 600_000, running: true, at: 42 },
      { uuid: "d", ms: -3000, running: true, at: 42 },
      { uuid: "e", ms: 18_300_000, running: false, at: 42 },
    ]);
  });

  it("finds the presentation playlist UUID in playlist/active", () => {
    expect(map.activePlaylistUuid({ presentation: { playlist: { uuid: "x", name: "n", index: 0 } } })).toBe("x");
    expect(map.activePlaylistUuid({ presentation: { playlist: { id: { uuid: "y" } } } })).toBe("y");
    expect(map.activePlaylistUuid({ presentation: { playlist: null }, announcements: { playlist: { uuid: "a" } } })).toBeNull();
    expect(map.activePlaylistUuid(null)).toBeNull();
  });

  it("tolerates the spec's misspelt layer name and empty slide status", () => {
    expect(map.mapLayers({ slide: true, messaages: false })).toEqual({ slide: true, messages: false });
    expect(map.mapSlideStatus({ current: { uuid: "", text: "", notes: "" }, next: null })).toEqual({ current: null, next: null });
  });

  it("maps message tokens", () => {
    const [m] = map.mapMessages([
      { id: { uuid: "m", name: "Car", index: 0 }, message: "Car {Plate}", tokens: [{ name: "Plate", text: { text: "AA" } }] },
    ]);
    expect(m!.tokens).toEqual([{ name: "Plate", kind: "text", text: "AA" }]);
  });
});

describe("presentation helpers", () => {
  it("formats colours and first lines", () => {
    expect(cssColor({ r: 1, g: 0.5, b: 0, a: 0.5 })).toBe("rgba(255, 128, 0, 0.5)");
    expect(cssColor(null)).toBeNull();
    expect(firstLine("\n  Amazing grace\r\nHow sweet")).toBe("Amazing grace");
  });
});

describe("store", () => {
  it("notifies selectors only on change", () => {
    const store = createStore({ a: 1, b: [1, 2] });
    const seen: number[] = [];
    store.select((s) => s.a, (a) => seen.push(a));
    store.set({ b: [3] });
    store.set({ a: 2 });
    store.set((s) => ({ a: s.a }));
    expect(seen).toEqual([1, 2]);
    expect(shallowEqual([1, "x"], [1, "x"])).toBe(true);
  });
});

/** A hand-rolled service proves state depends only on the contract. */
function fakeService() {
  const emitter = new Emitter<ServiceEvents>();
  const service = { on: emitter.on.bind(emitter) } as unknown as ProPresenterService;
  return { service, emit: emitter.emit.bind(emitter) };
}

describe("app state", () => {
  it("applies service events and derives the live slide and featured timer", () => {
    const store = createAppStore({ featuredTimer: "pregacao" });
    const { service, emit } = fakeService();
    const unbind = bindService(store, service);
    const presentation = map.mapPresentation({
      id: { uuid: "p", name: "Sermon", index: 0 },
      has_timeline: false,
      groups: [{ name: "Points", slides: [{ enabled: true, notes: "", text: "one", label: "" }, { enabled: true, notes: "", text: "two", label: "" }] }],
    });
    emit("presentation", presentation);
    emit("slidePosition", { presentationUuid: "p", index: 1 });
    emit("timers", [countdown]);
    emit("timerReadings", [{ uuid: "t", ms: 5, running: true, at: 0 }]);
    emit("timerReadings", [{ uuid: "other", ms: 1, running: false, at: 0 }]);

    const s = store.get();
    expect(selectLiveSlide(s)?.slide.text).toBe("two");
    // Accent- and case-insensitive match on the name.
    expect(selectFeaturedTimer(s)?.timer.id.name).toBe("Pregação");
    // Partial readings merge rather than replace.
    expect(Object.keys(s.timerReadings).sort()).toEqual(["other", "t"]);

    // A position in another presentation isn't shown against this one.
    emit("slidePosition", { presentationUuid: "elsewhere", index: 0 });
    expect(selectLiveSlide(store.get())).toBeNull();

    unbind();
    emit("stageMessage", "ignored");
    expect(store.get().stageMessage).toBe("");
  });
});

describe("config", () => {
  const storage = (v: unknown) => ({ getItem: () => JSON.stringify(v) });
  it("lets URL parameters override saved settings", () => {
    const cfg = loadConfig("?host=10.0.0.5&port=1025&mode=stage&timer=Louvor&warn=120", storage({ host: "old", port: 1 }));
    expect(cfg).toMatchObject({ host: "10.0.0.5", port: 1025, mode: "stage" });
    expect(cfg.prefs).toMatchObject({ featuredTimer: "Louvor", warnSec: 120, dangerSec: 60 });
    expect(apiBase(cfg)).toBe("http://10.0.0.5:1025");
  });
  it("builds the API base", () => {
    const base = loadConfig("", storage({}));
    expect(apiBase(base)).toBeNull();
    expect(apiBase({ ...base, host: "http://pp.local:4000/" })).toBe("http://pp.local:4000");
    expect(apiBase({ ...base, sameOrigin: true })).toBe("");
  });
  it("survives corrupt storage", () => {
    expect(loadConfig("", { getItem: () => "{nope" }).service).toBe("pro7-http");
  });
});

describe("stage layout command", () => {
  it("sets a screen's layout with GET /v1/stage/screen/{id}/layout/{layout_id}", async () => {
    const { Pro7HttpService } = await import("../src/services/pro7-http");
    const calls: [string, string | undefined][] = [];
    const service = new Pro7HttpService({
      baseUrl: "http://pp.invalid",
      fetch: async (input, init) => {
        calls.push([input, init?.method]);
        return new Response(null, { status: 204 });
      },
    });
    await service.setStageLayout("screen 1", "Oração + MC");
    expect(calls).toEqual([["http://pp.invalid/v1/stage/screen/screen%201/layout/Ora%C3%A7%C3%A3o%20%2B%20MC", "GET"]]);
  });
});
