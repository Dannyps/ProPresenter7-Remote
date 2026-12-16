/**
 * ProPresenterService over ProPresenter's official HTTP API (v1, ProPresenter
 * 7.9 and later). Initial state comes from plain GETs; live changes come from
 * one long-lived POST /v1/status/updates stream that multiplexes the topics
 * below. On any failure it reconnects with exponential backoff and resyncs.
 */
import type { HostInfo, TimerEdit } from "../../domain/models";
import type { ProPresenterService, ServiceEvents, TimerOperation } from "../../domain/service";
import { Emitter } from "../../lib/emitter";
import { ApiClient, ApiError, type FetchLike, seg } from "./client";
import type {
  LayersDto,
  LookDto,
  MessageDto,
  PlaylistDto,
  PresentationCurrentDto,
  SlideIndexDto,
  SlideStatusDto,
  StageLayoutDto,
  StageLayoutMapDto,
  TimePeriodDto,
  TimerCurrentDto,
  TimerDto,
  VersionDto,
} from "./dto";
import * as map from "./mappers";
import { readJsonStream } from "./stream";

/** Streaming endpoints the app subscribes to (paths relative to /v1/). */
export const STREAM_TOPICS = [
  "presentation/current",
  "presentation/slide_index",
  "status/slide",
  "timers",
  "timers/current",
  "timer/system_time",
  "stage/message",
  "messages",
  "playlist/active",
  "look/current",
  "status/layers",
  "stage/layout_map",
  "timer/video_countdown",
] as const;
type Topic = (typeof STREAM_TOPICS)[number];

const STALL_MS = 20_000;

export interface Pro7HttpOptions {
  /** e.g. "http://192.168.1.20:50001", or "" to use the page's own origin through a proxy. */
  baseUrl: string;
  fetch?: FetchLike;
  /**
   * "url": return direct thumbnail URLs (cheapest; the browser loads them itself).
   * "blob": fetch thumbnails through `fetch` and hand out object URLs. Needed when
   * `fetch` is not the network (the built-in demo).
   */
  imageMode?: "url" | "blob";
  minBackoffMs?: number;
  maxBackoffMs?: number;
  now?: () => number;
}

export class Pro7HttpService implements ProPresenterService {
  private readonly api: ApiClient;
  private readonly events = new Emitter<ServiceEvents>();
  private readonly opts: Required<Omit<Pro7HttpOptions, "fetch" | "baseUrl">>;

  private running = false;
  private session: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  /**
   * Topics this host accepts. ProPresenter refuses the whole stream when it
   * does not know one topic, so those are dropped as the host names them.
   */
  private topics: Topic[] = [...STREAM_TOPICS];
  private playlistUuid: string | null = null;
  private playlistLoad = 0;
  /** Timers as last reported, for what an edit has to echo back. */
  private timerDtos: TimerDto[] = [];
  /** Bumped whenever presentation content arrives, so thumbnails are refetched. */
  private imageGeneration = 0;
  private readonly blobCache = new Map<string, Promise<string>>();
  /** Stream liveness: armed once the server is seen pushing the clock periodically. */
  private clockFrames = 0;
  private lastFrameAt = 0;

  constructor(options: Pro7HttpOptions) {
    this.api = new ApiClient({ baseUrl: options.baseUrl, fetch: options.fetch });
    this.opts = {
      imageMode: options.imageMode ?? "url",
      minBackoffMs: options.minBackoffMs ?? 1000,
      maxBackoffMs: options.maxBackoffMs ?? 15000,
      now: options.now ?? Date.now,
    };
  }

  on: ProPresenterService["on"] = (event, handler) => this.events.on(event, handler);

  connect(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    this.events.emit("connection", { status: "connecting" });
    void this.runSession();
  }

  disconnect(): void {
    this.running = false;
    this.session?.abort();
    this.session = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.events.emit("connection", { status: "idle" });
  }

  async fetchInfo(): Promise<HostInfo> {
    return map.mapVersion(await this.api.getJson<VersionDto>("/version"));
  }

  // ---- session lifecycle -------------------------------------------------

  private async runSession(): Promise<void> {
    const session = new AbortController();
    this.session = session;
    const { signal } = session;
    let stalled = false;
    this.clockFrames = 0;
    const watchdog = setInterval(() => {
      // A dead Wi-Fi link can leave the stream open but silent forever. Only
      // judge silence once the clock has proven to stream every second.
      if (this.clockFrames >= 2 && this.opts.now() - this.lastFrameAt > STALL_MS) {
        stalled = true;
        session.abort();
      }
    }, 5000);
    try {
      this.events.emit("info", await this.fetchInfoWith(signal));
      await this.initialSync(signal);
      const res = await this.api.request("/v1/status/updates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.topics),
        signal,
        timeoutMs: null,
      });
      if (!res.body) throw new Error("status/updates returned no body");
      this.attempt = 0;
      this.events.emit("connection", { status: "connected" });
      for await (const frame of readJsonStream(res.body)) {
        if (signal.aborted) break;
        this.lastFrameAt = this.opts.now();
        this.handleFrame(frame);
      }
      throw new Error("ProPresenter closed the update stream");
    } catch (err) {
      if (!this.running || (signal.aborted && !stalled)) return;
      if (this.dropRejectedTopics(err)) {
        void this.runSession();
        return;
      }
      this.scheduleRetry(stalled ? new Error(`No updates for ${STALL_MS / 1000} s`) : err);
    } finally {
      clearInterval(watchdog);
      if (this.session === session) this.session = null;
    }
  }

  /**
   * A 400 from status/updates names each topic it refused, e.g.
   * ["URL: playlist/current. Error: 404 Not Found"]. Drop those and report
   * whether any were dropped, so the stream can be reopened at once.
   */
  private dropRejectedTopics(err: unknown): boolean {
    if (!(err instanceof ApiError) || err.status !== 400 || !err.path.endsWith("/status/updates")) return false;
    const rejected = this.topics.filter((t) => err.body?.includes(`URL: ${t}.`));
    if (rejected.length === 0 || rejected.length === this.topics.length) return false;
    console.warn("ProPresenter does not stream these topics; continuing without them:", rejected);
    this.topics = this.topics.filter((t) => !rejected.includes(t));
    return true;
  }

  private scheduleRetry(err: unknown): void {
    this.attempt += 1;
    const base = Math.min(this.opts.maxBackoffMs, this.opts.minBackoffMs * 2 ** (this.attempt - 1));
    const delay = Math.round(base * (0.8 + Math.random() * 0.4));
    const error = err instanceof Error ? err.message : String(err);
    this.events.emit("connection", {
      status: "reconnecting",
      attempt: this.attempt,
      retryAt: this.opts.now() + delay,
      error,
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.running) void this.runSession();
    }, delay);
  }

  private async fetchInfoWith(signal: AbortSignal): Promise<HostInfo> {
    return map.mapVersion(await this.api.getJson<VersionDto>("/version", signal));
  }

  /**
   * Fetch every slice once. Individual failures are tolerated (older versions
   * lack some endpoints); the stream fills in whatever it can afterwards.
   */
  private async initialSync(signal: AbortSignal): Promise<void> {
    const results = await Promise.allSettled([
      ...this.topics.map(async (topic) => {
        const data = await this.api.getJson<unknown>(`/v1/${topic}`, signal);
        this.dispatch(topic, data);
      }),
      // Not streamable; layouts change rarely, so once per session is enough.
      (async () => {
        const data = await this.api.getJson<StageLayoutDto[]>("/v1/stage/layouts", signal);
        this.events.emit("stageLayouts", map.mapStageLayouts(data));
      })(),
    ]);
    if (signal.aborted) throw new Error("aborted");
    for (const r of results) {
      if (r.status === "rejected") console.warn("Initial sync:", r.reason);
    }
  }

  // ---- incoming data -----------------------------------------------------

  private handleFrame(frame: unknown): void {
    if (typeof frame !== "object" || frame === null || !("url" in frame)) return;
    const { url, data } = frame as { url: unknown; data: unknown };
    if (typeof url !== "string") return;
    const topic = url.replace(/^\/?(v1\/)?/, "").replace(/\?.*$/, "");
    if ((this.topics as string[]).includes(topic)) this.dispatch(topic as Topic, data);
  }

  private dispatch(topic: Topic, data: unknown): void {
    const e = this.events;
    switch (topic) {
      case "presentation/current":
        this.imageGeneration++;
        this.dropBlobs();
        e.emit("presentation", map.mapPresentationCurrent(data as PresentationCurrentDto));
        break;
      case "presentation/slide_index":
        e.emit("slidePosition", map.mapSlideIndex(data as SlideIndexDto));
        break;
      case "status/slide":
        e.emit("slideStatus", map.mapSlideStatus(data as SlideStatusDto));
        break;
      case "timers":
        this.timerDtos = Array.isArray(data) ? (data as TimerDto[]) : [];
        e.emit("timers", map.mapTimers(this.timerDtos));
        break;
      case "timers/current":
        e.emit("timerReadings", map.mapTimerReadings(data as TimerCurrentDto[], this.opts.now()));
        break;
      case "timer/system_time":
        this.clockFrames++;
        if (typeof data === "number") e.emit("clock", { serverMs: data * 1000, at: this.opts.now() });
        break;
      case "stage/message":
        e.emit("stageMessage", typeof data === "string" ? data : "");
        break;
      case "messages":
        e.emit("messages", map.mapMessages(data as MessageDto[]));
        break;
      case "playlist/active":
        void this.loadPlaylist(map.activePlaylistUuid(data));
        break;
      case "look/current":
        e.emit("currentLook", map.mapCurrentLook(data as LookDto));
        break;
      case "status/layers":
        e.emit("layers", map.mapLayers(data as LayersDto));
        break;
      case "stage/layout_map":
        e.emit("stageLayoutMap", map.mapStageLayoutMap(data as StageLayoutMapDto[]));
        break;
      case "timer/video_countdown":
        e.emit("videoCountdown", map.mapVideoCountdown(data, this.opts.now()));
        break;
    }
  }

  private async loadPlaylist(uuid: string | null): Promise<void> {
    const load = ++this.playlistLoad;
    this.playlistUuid = uuid;
    if (!uuid) {
      this.events.emit("playlist", null);
      return;
    }
    try {
      const dto = await this.api.getJson<PlaylistDto>(`/v1/playlist/${seg(uuid)}`);
      if (load === this.playlistLoad) this.events.emit("playlist", map.mapPlaylist(dto));
    } catch (err) {
      console.warn("Could not load playlist", uuid, err);
    }
  }

  // ---- images ------------------------------------------------------------

  slideImage(presentationUuid: string, index: number, size: number): Promise<string> {
    const path = `/v1/presentation/${seg(presentationUuid)}/thumbnail/${index}?quality=${Math.round(size)}&v=${this.imageGeneration}`;
    if (this.opts.imageMode === "url") return Promise.resolve(this.api.url(path));
    let cached = this.blobCache.get(path);
    if (!cached) {
      cached = this.api
        .request(path)
        .then((r) => r.blob())
        .then((b) => URL.createObjectURL(b));
      cached.catch(() => this.blobCache.delete(path));
      this.blobCache.set(path, cached);
    }
    return cached;
  }

  private dropBlobs(): void {
    const old = [...this.blobCache.values()];
    this.blobCache.clear();
    // Give the UI time to swap to fresh images before freeing the old ones.
    setTimeout(() => old.forEach((p) => p.then(URL.revokeObjectURL, () => {})), 10_000);
  }

  // ---- commands (messages and timers only) --------------------------------

  timer = (uuid: string, operation: TimerOperation) => this.api.send(`/v1/timer/${seg(uuid)}/${operation}`);

  updateTimer = async (uuid: string, edit: TimerEdit) => {
    const index = this.timerDtos.find((t) => t.id?.uuid === uuid)?.id.index ?? 0;
    const put = (period: TimePeriodDto) =>
      this.api.send(`/v1/timer/${seg(uuid)}`, "PUT", map.timerEditDto(uuid, edit, index, period));
    // The name for 24-hour time changed between versions. Use the one this host
    // reports; if it reports none, try the current name and then the 7.9 one.
    const reported = this.timerDtos.map((t) => t.count_down_to_time?.period).find((p) => p === "is_24_hour" || p === "24_hour");
    try {
      await put(reported ?? "is_24_hour");
    } catch (err) {
      const refused = err instanceof ApiError && (err.status === 400 || err.status === 422);
      if (!refused || reported || edit.kind !== "countdownToTime") throw err;
      await put("24_hour");
    }
    // Not every ProPresenter version pushes "timers" after an edit; fetch it so the list is current.
    this.dispatch("timers", await this.api.getJson<unknown>("/v1/timers"));
  };

  setStageMessage = (text: string) => this.api.send("/v1/stage/message", "PUT", text);
  clearStageMessage = () => this.api.send("/v1/stage/message", "DELETE");
  /** Yes, a GET sets it (ProPresenter 7.9 API). */
  setStageLayout = (screenUuid: string, layoutUuid: string) =>
    this.api.send(`/v1/stage/screen/${seg(screenUuid)}/layout/${seg(layoutUuid)}`);

  triggerMessage = (uuid: string, tokenValues: Record<string, string>) =>
    this.api.send(
      `/v1/message/${seg(uuid)}/trigger`,
      "POST",
      Object.entries(tokenValues).map(([name, text]) => ({ name, text: { text } })),
    );
  clearMessage = (uuid: string) => this.api.send(`/v1/message/${seg(uuid)}/clear`);
  clearAllMessages = () => this.api.send("/v1/clear/layer/messages");

  /** The playlist currently shown, for diagnostics. */
  get currentPlaylistUuid(): string | null {
    return this.playlistUuid;
  }
}
