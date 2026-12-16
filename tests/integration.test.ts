/**
 * The real Pro7HttpService against the mock ProPresenter over real HTTP:
 * connect, initial sync, live updates through the stream, commands, reconnect.
 */
import { afterEach, describe, expect, it } from "vitest";
import { startMockServer, type MockServer } from "../mock/node";
import { Pro7HttpService } from "../src/services/pro7-http";
import { bindService, createAppStore, selectLiveSlide, type AppState, type AppStore } from "../src/state/app-state";
import { MockEngine, type EngineOptions } from "../mock/engine";
import { createHandler, handlerFetch } from "../mock/handler";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup(opts: { port?: number; api?: EngineOptions["api"] } = {}) {
  const server = await startMockServer({ port: opts.port, engine: { autoplayMs: 0, tickMs: 200, api: opts.api } });
  cleanups.push(() => server.close());
  const service = new Pro7HttpService({ baseUrl: server.url, minBackoffMs: 100, maxBackoffMs: 300 });
  const store = createAppStore();
  cleanups.push(bindService(store, service), () => service.disconnect());
  service.connect();
  await waitFor(store, (s) => s.connection.status === "connected" && !!s.presentation && s.timers.length > 0 && (opts.api === "7.9" || !!s.playlist));
  return { server, service, store };
}

/** Resolve once the predicate holds for the store's state. */
function waitFor(store: AppStore, pred: (s: AppState) => boolean, ms = 4000): Promise<AppState> {
  return new Promise((resolve, reject) => {
    const done = (s: AppState) => {
      clearTimeout(timer);
      off();
      resolve(s);
    };
    const timer = setTimeout(() => {
      off();
      reject(new Error(`Timed out; state: ${JSON.stringify({ conn: store.get().connection, live: selectLiveSlide(store.get())?.slide.text })}`));
    }, ms);
    const off = store.subscribe((s) => pred(s) && done(s));
    if (pred(store.get())) done(store.get());
  });
}

describe("Pro7HttpService against the mock", () => {
  it("syncs everything on connect", async () => {
    const { store } = await setup();
    const s = store.get();
    expect(s.info?.name).toBe("Mock ProPresenter");
    expect(s.presentation?.id.name).toBe("Amazing Grace");
    expect(selectLiveSlide(s)?.slide.text).toMatch(/^Amazing grace/);
    expect(s.slideStatus.next?.text).toMatch(/^I once was lost/);
    expect(s.timers.map((t) => t.kind)).toEqual(["countdown", "countdown", "countdownToTime", "elapsed", "countdownToTime"]);
    expect(Object.keys(s.timerReadings)).toHaveLength(5);
    expect(s.playlist?.items.length).toBeGreaterThan(3);
    expect(s.currentLook?.name).toBe("Normal");
    expect(s.messages.length).toBe(4);
    expect(s.clock).not.toBeNull();
  });

  it("follows slide changes made in ProPresenter, across presentations", async () => {
    const { store, server } = await setup();
    server.engine.next();
    await waitFor(store, (s) => selectLiveSlide(s)?.slide.index === 1);
    const target = server.engine.presentations.find((p) => p.id?.name === "Pregação")!;
    server.engine.trigger(target.id!.uuid, 2);
    // Index and status/slide arrive as separate frames; wait for both.
    const s = await waitFor(
      store,
      (st) => selectLiveSlide(st)?.slide.text === "2. A graça ensina-nos" && st.slideStatus.current?.text === "2. A graça ensina-nos",
    );
    expect(s.slideStatus.current?.notes).toMatch(/Ponto 2/);
  });

  it("starts, stops and resets timers", async () => {
    const { service, store } = await setup();
    const uuid = store.get().timers[0]!.id.uuid;
    await service.timer(uuid, "stop");
    await waitFor(store, (s) => s.timerReadings[uuid]?.running === false);
    await service.timer(uuid, "reset");
    await waitFor(store, (s) => s.timerReadings[uuid]?.ms === 30 * 60 * 1000);
    await service.timer(uuid, "start");
    await waitFor(store, (s) => s.timerReadings[uuid]?.running === true);
  });

  it("edits timers", async () => {
    const { service, store, server } = await setup();
    const uuid = store.get().timers[1]!.id.uuid;
    await service.updateTimer(uuid, { kind: "countdown", name: "Louvor longo", allowsOverrun: false, durationSec: 25 * 60 });
    await waitFor(store, (s) => s.timers[1]?.durationSec === 25 * 60 && s.timers[1].id.name === "Louvor longo" && !s.timers[1].allowsOverrun);
    await service.updateTimer(uuid, { kind: "countdownToTime", name: "Louvor longo", allowsOverrun: true, targetTimeSec: 19 * 3600 + 30 * 60 });
    await waitFor(store, (s) => s.timers[1]?.kind === "countdownToTime" && s.timers[1].targetTimeSec === 19 * 3600 + 30 * 60);
    await service.updateTimer(uuid, { kind: "elapsed", name: "Louvor longo", allowsOverrun: true, startSec: 60, endSec: null });
    const s = await waitFor(store, (st) => st.timers[1]?.kind === "elapsed");
    expect(s.timers[1]).toMatchObject({ elapsedStartSec: 60, elapsedEndSec: null });
    expect(server.engine.topic("timers")).toHaveLength(5);
  });

  it("finds the live slide in an arrangement that repeats groups", async () => {
    const { store, server } = await setup();
    const song = server.engine.presentations.find((p) => p.id?.name === "Blessed Assurance")!;
    // The second time round the chorus: cue 9 of 14, though there are only 8 slides.
    server.engine.trigger(song.id!.uuid, 9);
    const s = await waitFor(store, (st) => st.presentation?.id.name === "Blessed Assurance" && st.slidePosition?.index === 9 && !!st.slideStatus.current?.text.startsWith("Praising"));
    const live = selectLiveSlide(s)!;
    expect(s.presentation!.groups.map((g) => g.name)).toEqual(["", "Verse 1", "Chorus", "Verse 2", "Chorus", "", ""]);
    expect(live.group.name).toBe("Chorus");
    expect(live.groupIndex).toBe(4);
    expect(live.slide.text).toBe("Praising my Savior all the day long;");
    expect(s.slideStatus.current!.text).toBe(live.slide.text);
  });

  it("agrees with ProPresenter on the live slide at every cue of every presentation", async () => {
    const { store, server } = await setup();
    for (const p of server.engine.presentations) {
      const { total_cues } = p.arrangements!.at(-1)!;
      for (let i = 0; i < total_cues; i++) {
        server.engine.trigger(p.id!.uuid, i);
        await waitFor(store, (s) => {
          const live = selectLiveSlide(s);
          return live?.presentation.id.uuid === p.id!.uuid && live.slide.index === i && live.slide.text === (s.slideStatus.current?.text ?? "");
        });
      }
    }
  });

  it("still works with the older 7.9 format", async () => {
    const { service, store } = await setup({ api: "7.9" });
    await waitFor(store, (s) => selectLiveSlide(s)?.slide.index === 0 && s.timerReadings[s.timers[0]!.id.uuid]?.running === true);
    const uuid = store.get().timers[0]!.id.uuid;
    await service.updateTimer(uuid, { kind: "countdownToTime", name: "Fim", allowsOverrun: true, targetTimeSec: 45000 });
    await waitFor(store, (s) => s.timers[0]!.targetTimeSec === 45000);
  });

  it("sets and clears the stage message, shows and hides messages", async () => {
    const { service, store } = await setup();
    await service.setStageMessage("Mais 5 minutos");
    await waitFor(store, (s) => s.stageMessage === "Mais 5 minutos");
    await service.clearStageMessage();
    await waitFor(store, (s) => s.stageMessage === "");

    const msg = store.get().messages[0]!;
    await service.triggerMessage(msg.id.uuid, { Matrícula: "AA-00-BB" });
    await waitFor(store, (s) => s.layers.messages === true && s.messages[0]?.tokens[0]?.text === "AA-00-BB");
    await service.clearMessage(msg.id.uuid);
    await waitFor(store, (s) => s.layers.messages === false);

    await service.triggerMessage(msg.id.uuid, { Matrícula: "X" });
    await waitFor(store, (s) => s.layers.messages === true);
    await service.clearAllMessages();
    await waitFor(store, (s) => s.layers.messages === false);
  });

  it("switches a stage screen's layout and follows it on the stream", async () => {
    const { service, store, server } = await setup();
    const s = await waitFor(store, (st) => st.stageLayouts.length > 1 && st.stageLayoutMap.length > 0);
    const screen = s.stageLayoutMap[0]!.screen;
    const target = s.stageLayouts.find((l) => l.uuid !== s.stageLayoutMap[0]!.layout?.uuid)!;
    await service.setStageLayout(screen.uuid, target.uuid);
    await waitFor(store, (st) => st.stageLayoutMap[0]?.layout?.uuid === target.uuid);

    // The mock also answers the per-screen query, by uuid, name or index.
    const res = await fetch(`${server.url}/v1/stage/screen/0/layout`);
    expect((await res.json()).uuid).toBe(target.uuid);
    server.engine.setStageLayout(screen.name, "0");
    await waitFor(store, (st) => st.stageLayoutMap[0]?.layout?.uuid === s.stageLayouts[0]!.uuid);

    await expect(service.setStageLayout(screen.uuid, "no-such-layout")).rejects.toThrow(/HTTP 404/);
    await expect(service.setStageLayout("no-such-screen", target.uuid)).rejects.toThrow(/HTTP 404/);
  });

  it("follows playlist and look changes made in ProPresenter", async () => {
    const { store, server } = await setup();
    const pl = store.get().playlist!;
    const item = pl.items.find((i) => i.id.name === "Holy, Holy, Holy")!;
    server.engine.triggerPlaylistItem(pl.id.uuid, item.id.uuid, 0);
    await waitFor(store, (s) => s.presentation?.id.name === "Holy, Holy, Holy");
    server.engine.clearLayer("slide");
    await waitFor(store, (s) => s.layers.slide === false && s.slideStatus.current === null);
  });

  it("serves thumbnails", async () => {
    const { service, store } = await setup();
    const url = await service.slideImage(store.get().presentation!.id.uuid, 0, 320);
    const res = await fetch(url);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toContain("Amazing grace");
  });

  it("surfaces command errors", async () => {
    const { service } = await setup();
    await expect(service.triggerMessage("no-such-message", {})).rejects.toThrow(/HTTP 404/);
    await expect(service.timer("no-such-timer", "start")).rejects.toThrow(/HTTP 404/);
  });

  it("reconnects and resyncs after ProPresenter restarts", async () => {
    const { server, store } = await setup();
    const port = server.port;
    await server.close();
    await waitFor(store, (s) => s.connection.status === "reconnecting");
    const again: MockServer = await startMockServer({ port, engine: { autoplayMs: 0, tickMs: 200 } });
    cleanups.push(() => again.close());
    again.engine.setStageMessage("back");
    await waitFor(store, (s) => s.connection.status === "connected" && s.stageMessage === "back", 6000);
  });

  it("stops cleanly on disconnect", async () => {
    const { service, server, store } = await setup();
    expect(server.engine.subscriberCount).toBe(1);
    service.disconnect();
    expect(store.get().connection.status).toBe("idle");
    await new Promise((r) => setTimeout(r, 200));
    expect(server.engine.subscriberCount).toBe(0);
  });
});

describe("in-page demo transport", () => {
  it("runs the same service over the handler without a network, and aborts cleanly", async () => {
    const engine = new MockEngine({ autoplayMs: 0, tickMs: 200 });
    engine.start();
    cleanups.push(() => engine.stop());
    const service = new Pro7HttpService({ baseUrl: "http://demo.invalid", fetch: handlerFetch(createHandler(engine)), imageMode: "blob" });
    const store = createAppStore();
    cleanups.push(bindService(store, service));
    service.connect();
    await waitFor(store, (s) => s.connection.status === "connected" && !!s.presentation);
    await service.setStageMessage("demo");
    await waitFor(store, (s) => s.stageMessage === "demo");
    expect(engine.subscriberCount).toBe(1);
    service.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    expect(engine.subscriberCount).toBe(0);
  });
});
