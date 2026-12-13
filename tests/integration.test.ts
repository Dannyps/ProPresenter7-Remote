/**
 * The real Pro7HttpService against the mock ProPresenter over real HTTP:
 * connect, initial sync, live updates through the stream, commands, reconnect.
 */
import { afterEach, describe, expect, it } from "vitest";
import { startMockServer, type MockServer } from "../mock/node";
import { Pro7HttpService } from "../src/services/pro7-http";
import { bindService, createAppStore, selectLiveSlide, type AppState, type AppStore } from "../src/state/app-state";
import { MockEngine } from "../mock/engine";
import { createHandler, handlerFetch } from "../mock/handler";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup(opts: { port?: number } = {}) {
  const server = await startMockServer({ port: opts.port, engine: { autoplayMs: 0, tickMs: 200 } });
  cleanups.push(() => server.close());
  const service = new Pro7HttpService({ baseUrl: server.url, minBackoffMs: 100, maxBackoffMs: 300 });
  const store = createAppStore();
  cleanups.push(bindService(store, service), () => service.disconnect());
  service.connect();
  await waitFor(store, (s) => s.connection.status === "connected" && !!s.presentation && s.timers.length > 0 && !!s.playlist);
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
    expect(s.info?.name).toBe("ProPresenter");
    expect(s.presentation?.id.name).toBe("Amazing Grace");
    expect(selectLiveSlide(s)?.slide.text).toMatch(/^Amazing grace/);
    expect(s.slideStatus.next?.text).toMatch(/^I once was lost/);
    expect(s.timers.map((t) => t.kind)).toEqual(["countdown", "countdown", "countdownToTime", "elapsed"]);
    expect(Object.keys(s.timerReadings)).toHaveLength(4);
    expect(s.playlist?.items.length).toBeGreaterThan(3);
    expect(s.macros.length).toBe(4);
    expect(s.looks.length).toBe(3);
    expect(s.currentLook?.name).toBe("Normal");
    expect(s.messages.length).toBe(3);
    expect(s.clock).not.toBeNull();
  });

  it("follows slide changes pushed through the stream, across presentations", async () => {
    const { service, store, server } = await setup();
    await service.next();
    await waitFor(store, (s) => selectLiveSlide(s)?.slide.index === 1);
    const target = server.engine.presentations.find((p) => p.id?.name === "Pregação")!;
    await service.triggerSlide(target.id!.uuid, 2);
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

  it("sets and clears the stage message, shows messages, clears layers, switches looks", async () => {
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

    await service.clearLayer("slide");
    await waitFor(store, (s) => s.layers.slide === false && s.slideStatus.current === null);

    const look = store.get().looks[2]!;
    await service.triggerLook(look.id.uuid);
    await waitFor(store, (s) => s.currentLook?.uuid === look.id.uuid);
  });

  it("triggers playlist items and macros", async () => {
    const { service, store } = await setup();
    const pl = store.get().playlist!;
    const item = pl.items.find((i) => i.id.name === "Holy, Holy, Holy")!;
    await service.triggerPlaylistItem(pl.id.uuid, item.id.uuid);
    await waitFor(store, (s) => s.presentation?.id.name === "Holy, Holy, Holy");
    const macro = store.get().macros.find((m) => m.id.name === "Pregação")!;
    await service.triggerMacro(macro.id.uuid);
    await waitFor(store, (s) => s.presentation?.id.name === "Pregação");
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
    await expect(service.triggerSlide("no-such-presentation", 0)).rejects.toThrow(/HTTP 404/);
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
    await service.next();
    await waitFor(store, (s) => selectLiveSlide(s)?.slide.index === 1);
    expect(engine.subscriberCount).toBe(1);
    service.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    expect(engine.subscriberCount).toBe(0);
  });
});
