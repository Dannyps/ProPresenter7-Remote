/**
 * In-memory stand-in for a running ProPresenter: presentations, a playlist,
 * timers that really tick, messages, macros, looks and output layers. It
 * speaks the wire format recorded from a real ProPresenter 22.1, so the real
 * service implementation can be developed and tested against it; the shapes are
 * checked by tests/mock-fidelity.test.ts. Pass api: "7.9" for the older format
 * in the published spec. Runs in Node and in the browser.
 *
 * Not covered by the recording, so educated guesses: how commands answer, the
 * "overrunning" state, count-up timers, and thumbnail indexes following the
 * arrangement.
 */
import type {
  ArrangementDto,
  ColorDto,
  IdDto,
  LookDto,
  MessageDto,
  PlaylistDto,
  PresentationDto,
  SlideDto,
  TimerCurrentDto,
  TimerDto,
  VersionDto,
} from "../src/services/pro7-http/dto";
import { buildMessages, buildPresentations, buildTimers, fakeUuid, LOOKS, MACROS, STAGE_LAYOUTS } from "./fixtures";

export const TOPICS = [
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
  "props",
  "capture/status",
  "status/screens",
  "status/stage_screens",
  "status/audience_screens",
  "transport/presentation/current",
  "transport/presentation/time",
  "transport/announcement/current",
  "transport/announcement/time",
  "transport/audio/current",
  "transport/audio/time",
] as const;
export type MockTopic = (typeof TOPICS)[number];

export interface EngineOptions {
  now?: () => number;
  /** Advance one slide every N ms (0 = off). */
  autoplayMs?: number;
  /** How often timers/current and the clock are pushed. */
  tickMs?: number;
  /** Whose wire format to speak (default "22.1", as recorded). */
  api?: "22.1" | "7.9";
}

/** The background video on the media layer: loops, so its countdown always moves. */
const CLIP = { name: "Fundo_azul_loop.mp4", duration: 210.0435 };

type Push = (topic: MockTopic, data: unknown) => void;

interface TimerState {
  dto: TimerDto;
  running: boolean;
  /** Run time accumulated before the current start. */
  accumulatedMs: number;
  startedAt: number | null;
}

interface PlaylistEntry {
  id: IdDto;
  type: "header" | "presentation";
  color?: ColorDto;
  presentationUuid?: string;
}

/** Macros as the API lists them. The app no longer uses them; the mock still simulates them. */
interface MacroDto {
  id: IdDto;
  color?: ColorDto | null;
}

const LAYER_NAMES = ["audio", "props", "messages", "announcements", "slide", "media", "video_input"] as const;
type LayerName = (typeof LAYER_NAMES)[number];

export class EngineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Resolve an API id parameter, which may be a UUID, a name or an index. */
function findById<T>(items: T[], id: string, getId: (t: T) => { uuid: string; name?: string }): T {
  const found =
    items.find((t) => getId(t).uuid === id) ??
    items.find((t) => getId(t).name === id) ??
    (/^\d+$/.test(id) ? items[Number(id)] : undefined);
  if (!found) throw new EngineError(404, `No item "${id}"`);
  return found;
}

export class MockEngine {
  readonly now: () => number;
  private readonly autoplayMs: number;
  private readonly tickMs: number;
  private readonly api: "22.1" | "7.9";
  private intervals: ReturnType<typeof setInterval>[] = [];
  private subscribers = new Set<{ topics: Set<MockTopic>; push: Push }>();

  readonly presentations: PresentationDto[];
  private readonly timers: TimerState[];
  private readonly messages: MessageDto[];
  private readonly activeMessages = new Set<string>();
  private readonly macros: (MacroDto & { action: string })[];
  private readonly looks: LookDto[];
  private currentLook: LookDto;
  private readonly playlist: { id: IdDto; items: PlaylistEntry[] };
  private readonly otherPlaylist: { id: IdDto; items: PlaylistEntry[] };
  private readonly clipUuid = fakeUuid("clip");
  private readonly props: { id: IdDto; is_active: boolean }[] = ["Logótipo", "Relógio"].map((name, i) => ({
    id: { uuid: fakeUuid(`prop${i}`), name, index: i },
    is_active: false,
  }));

  private activeUuid: string | null;
  private slideIndex = 0;
  private stageMessage = "";
  readonly stageScreens: IdDto[] = [{ uuid: fakeUuid("stagescreen0"), name: "Stage Screen", index: 0 }];
  readonly stageLayouts: IdDto[] = STAGE_LAYOUTS.map((name, i) => ({ uuid: fakeUuid(`stagelayout${i}`), name, index: i }));
  /** Layout UUID per stage screen UUID. */
  private readonly layoutMap = new Map<string, string>();
  private readonly startedAt: number;
  private readonly libraryUuid = fakeUuid("library");
  private readonly screenUuids = ["screen0", "screen1", "screen2"].map(fakeUuid);
  private readonly folderUuid = fakeUuid("folder");
  private readonly layers: Record<LayerName, boolean> = {
    audio: false,
    props: false,
    messages: false,
    announcements: false,
    slide: true,
    media: true,
    video_input: false,
  };

  constructor(opts: EngineOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.autoplayMs = opts.autoplayMs ?? 0;
    this.tickMs = opts.tickMs ?? 1000;
    this.api = opts.api ?? "22.1";

    this.presentations = buildPresentations();
    this.messages = buildMessages();
    this.timers = buildTimers().map((dto) => ({ dto, running: false, accumulatedMs: 0, startedAt: null }));
    this.macros = MACROS.map((m, i) => ({
      id: { uuid: fakeUuid(`macro${i}`), name: m.name, index: i },
      color: m.color,
      action: m.name,
    }));
    this.looks = LOOKS.map((name, i) => ({ id: { uuid: fakeUuid(`look${i}`), name, index: i } }));
    this.currentLook = this.looks[0]!;
    this.layoutMap.set(this.stageScreens[0]!.uuid, this.stageLayouts[0]!.uuid);
    this.startedAt = this.now();

    const byName = (n: string) => this.presentations.find((p) => p.id?.name === n)!;
    const header = (name: string, index: number): PlaylistEntry => ({
      id: { uuid: fakeUuid(`h${name}`), name, index },
      type: "header",
      color: { red: 1, green: 0.549, blue: 0, alpha: 1 },
    });
    const item = (name: string, index: number): PlaylistEntry => ({
      id: { uuid: fakeUuid(`i${name}`), name, index },
      type: "presentation",
      presentationUuid: byName(name).id!.uuid,
    });
    this.playlist = {
      id: { uuid: fakeUuid("playlist"), name: "Culto de Domingo", index: 0 },
      items: [
        header("Pré-culto", 0),
        item("Boas-vindas", 1),
        header("Louvor", 2),
        item("Amazing Grace", 3),
        item("Holy, Holy, Holy", 4),
        item("Blessed Assurance", 5),
        header("Palavra", 6),
        item("Pregação", 7),
      ],
    };
    this.otherPlaylist = { id: { uuid: fakeUuid("playlist2"), name: "Ensaio", index: 1 }, items: [item("Holy, Holy, Holy", 0)] };

    // A service already under way, so every timer state is visible at once:
    // the sermon timer starts with 90 s left and overruns shortly after.
    const t = this.now();
    // "Service starts" timer: always 25 minutes away, whatever the time now.
    const startAt = new Date(t + 25 * 60 * 1000);
    this.timers[2]!.dto.count_down_to_time = {
      time_of_day: startAt.getHours() * 3600 + startAt.getMinutes() * 60,
      period: "is_24_hour",
    };
    this.activeUuid = byName("Amazing Grace").id!.uuid;
    this.startTimer(this.timers[0]!, t, 30 * 60 * 1000 - 90 * 1000);
    this.startTimer(this.timers[1]!, t, 14 * 60 * 1000);
    this.startTimer(this.timers[2]!, t, 0);
    this.startTimer(this.timers[3]!, t, 38 * 60 * 1000);
  }

  start(): void {
    if (this.intervals.length) return;
    this.intervals.push(setInterval(() => this.tick(), this.tickMs));
    if (this.autoplayMs > 0) this.intervals.push(setInterval(() => this.autoplay(), this.autoplayMs));
  }

  stop(): void {
    this.intervals.forEach(clearInterval);
    this.intervals = [];
  }

  // ---- subscriptions -----------------------------------------------------

  /** Subscribe to topics; current values are pushed immediately. */
  subscribe(topics: string[], push: Push): () => void {
    const valid = new Set(topics.filter((t): t is MockTopic => this.isTopic(t)));
    const sub = { topics: valid, push };
    this.subscribers.add(sub);
    for (const topic of valid) push(topic, this.topic(topic));
    return () => {
      this.subscribers.delete(sub);
    };
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }

  /** What ProPresenter pushes every second: the clock always, the rest only while it moves. */
  private tick(): void {
    this.notify("timer/system_time");
    if (this.timers.some((t) => t.running)) this.notify("timers/current");
    if (this.layers.media) this.notify("timer/video_countdown", "transport/presentation/time");
  }

  private notify(...topics: MockTopic[]): void {
    for (const sub of this.subscribers) {
      for (const topic of topics) if (sub.topics.has(topic)) sub.push(topic, this.topic(topic));
    }
  }

  /** Whether this version streams (and GETs) the topic. playlist/active came after 7.9. */
  isTopic(topic: string): topic is MockTopic {
    if (this.api === "7.9" && topic === "playlist/active") return false;
    return (TOPICS as readonly string[]).includes(topic);
  }

  topic(topic: MockTopic): unknown {
    switch (topic) {
      case "presentation/current":
        return { presentation: this.activeWire() };
      case "presentation/slide_index": {
        const p = this.active();
        if (this.api === "7.9") return { presentation: p ? { index: this.slideIndex, presentation_id: p.id } : null };
        const total = p ? this.slideCount(p) : 0;
        return {
          presentation_index: p
            ? { index: this.slideIndex, presentation_id: p.id, total_cues: total, remaining_cues: total - this.slideIndex - 1 }
            : null,
        };
      }
      case "status/slide":
        return this.slideStatus();
      case "timers":
        return this.timers.map((t) => this.timerConfig(t.dto));
      case "timers/current":
        return this.timers.map((t) => this.timerCurrent(t));
      case "timer/system_time":
        return Math.floor(this.now() / 1000);
      case "stage/message":
        return this.stageMessage;
      case "messages":
        if (this.api === "7.9") return this.messages.map(({ id, message, tokens, theme }) => ({ id, message, tokens, theme }));
        return this.messages.map((m) => ({ ...m, is_active: this.activeMessages.has(m.id.uuid) }));
      case "playlist/active":
        return {
          presentation: this.activePlaylistItem(),
          announcements: { playlist: null, item: null, playlist_item: null },
        };
      case "look/current":
        return this.lookWire(this.currentLook);
      case "status/layers":
        return { ...this.layers };
      case "stage/layout_map":
        return this.stageScreens.map((screen) => ({
          screen,
          layout: this.stageLayouts.find((l) => l.uuid === this.layoutMap.get(screen.uuid)) ?? null,
        }));
      case "timer/video_countdown": {
        const left = this.layers.media ? Math.floor(CLIP.duration - this.clipTime()) : 0;
        return `0:${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
      }
      case "props":
        return this.props.map((p) => ({ ...p, auto_clear_enabled: false, auto_clear_duration: 0, transition: null }));
      case "capture/status":
        return { status: "inactive", capture_time: "0:00", status_text: "" };
      case "status/screens":
        return this.screens();
      case "status/stage_screens":
      case "status/audience_screens":
        return true;
      case "transport/presentation/current":
        return this.layers.media
          ? { is_playing: true, uuid: this.clipUuid, name: CLIP.name, artist: "", audio_only: false, duration: CLIP.duration }
          : idleTransport();
      case "transport/presentation/time":
        return this.layers.media ? this.clipTime() : 0;
      case "transport/announcement/current":
      case "transport/audio/current":
        return idleTransport();
      case "transport/announcement/time":
      case "transport/audio/time":
        return 0;
    }
  }

  // ---- queries -----------------------------------------------------------

  version(): VersionDto {
    // "name" is the computer's name; "host_description" the product and version.
    return {
      name: "Mock ProPresenter",
      platform: "win",
      os_version: "10.0.26300",
      host_description: `ProPresenter ${this.api}`,
      api_version: "v1",
    };
  }

  presentation(uuid: string): PresentationDto {
    return findById(this.presentations, uuid, (p) => p.id!);
  }

  /** GET /v1/presentation/{uuid}. */
  presentationById(uuid: string): unknown {
    return { presentation: this.presentationWire(this.presentation(uuid)) };
  }

  /** GET /v1/presentation/focused. The mock's operator always has the live one selected. */
  focusedPresentation(): IdDto | null {
    return this.active()?.id ?? null;
  }

  playlistById(id: string): PlaylistDto {
    const playlist = findById([this.playlist, this.otherPlaylist], id, (p) => p.id);
    return { id: playlist.id, items: playlist.items.map((i) => this.playlistItemWire(i)) };
  }

  /** Playlists sit in a tree of folders ("group"). */
  playlists(): unknown {
    const leaf = (id: IdDto) => ({ id, field_type: "playlist", children: [] });
    return [
      { id: { uuid: this.folderUuid, name: "Domingos", index: 0 }, field_type: "group", children: [leaf(this.playlist.id), leaf(this.otherPlaylist.id)] },
    ];
  }

  /** GET /v1/playlist/focused: the active one without the presentation/announcements wrapper. */
  activePlaylistItem(): unknown {
    const item = this.playlist.items.find((i) => i.presentationUuid && i.presentationUuid === this.activeUuid);
    return { playlist: this.playlist.id, item: item?.id ?? null, playlist_item: item ? this.playlistItemWire(item) : null };
  }

  private playlistItemWire(i: PlaylistEntry): PlaylistDto["items"][number] {
    const base = { id: i.id, type: i.type, is_hidden: false, is_pco: false };
    if (!i.presentationUuid) return { ...base, header_color: i.color, destination: "presentation" };
    const p = this.presentation(i.presentationUuid);
    const arrangement = this.arrangement(p);
    return {
      ...base,
      presentation_info: {
        presentation_uuid: i.presentationUuid,
        arrangement_name: arrangement && arrangement.id.uuid !== p.id!.uuid ? arrangement.id.name : "",
        arrangement_uuid: arrangement?.id.uuid ?? "",
      },
      target_uuid: i.presentationUuid,
      destination: "presentation",
    };
  }

  libraries(): IdDto[] {
    return [{ uuid: this.libraryUuid, name: "Demo", index: 0 }];
  }

  library(id: string): unknown {
    findById(this.libraries(), id, (l) => l);
    return { update_type: "all", items: this.presentations.map((p, index) => ({ ...p.id!, index })) };
  }

  screens(): unknown {
    const screen = (name: string, index: number, type: string) => ({
      id: { uuid: this.screenUuids[index]!, name, index },
      size: { width: 1920, height: 1080 },
      screen_type: type,
    });
    return [screen("Sala", 0, "audience"), screen("Livestream", 1, "audience"), screen("Stage Screen", 2, "stage")];
  }

  macroList(): MacroDto[] {
    return this.macros.map(({ id, color }) => ({ id, color }));
  }

  stageLayoutList(): { id: IdDto }[] {
    return this.stageLayouts.map((id) => ({ id }));
  }

  lookList(): LookDto[] {
    return this.looks.map((l) => this.lookWire(l));
  }

  private lookWire(l: LookDto): LookDto {
    const screen = { video_input: true, media: true, slide: true, announcements: true, props: true, messages: true, presentation: "", mask: "" };
    return { ...l, screens: [screen, screen] } as LookDto;
  }

  /** SVG rendering of a cue, standing in for ProPresenter's JPEG thumbnails. */
  thumbnailSvg(uuid: string, index: number, quality: number): string {
    const p = this.presentation(uuid);
    const located = this.slideAt(p, index);
    if (!located) throw new EngineError(404, `No cue ${index}`);
    const { slide, groupColor } = located;
    const w = 640;
    const h = 360;
    const lines = slide.text.trim().split(/\r\n|\r|\n/);
    const longest = Math.max(1, ...lines.map((l) => l.length));
    // Fit the longest line into ~90% of the width (serif glyphs ≈ 0.5em wide).
    const fontSize = Math.min(lines.length > 2 ? 26 : 32, Math.floor((w * 0.9) / (longest * 0.5)));
    const startY = h / 2 - ((lines.length - 1) * fontSize * 1.3) / 2;
    const c = groupColor
      ? `rgb(${Math.round(groupColor.red * 255)},${Math.round(groupColor.green * 255)},${Math.round(groupColor.blue * 255)})`
      : "#666";
    const text = lines
      .map(
        (l, i) =>
          `<text x="${w / 2}" y="${startY + i * fontSize * 1.3}" font-size="${fontSize}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-family="Georgia, serif">${escapeXml(l)}</text>`,
      )
      .join("");
    const width = Math.max(32, Math.min(quality || w, 1920));
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round((width * h) / w)}" viewBox="0 0 ${w} ${h}">` +
      `<defs><radialGradient id="g" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#26304a"/><stop offset="1" stop-color="#0b0e16"/></radialGradient></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#g)"/><rect width="${w}" height="6" fill="${c}"/>${text}</svg>`
    );
  }

  // ---- commands ----------------------------------------------------------

  next(): void {
    const p = this.active();
    if (!p) return;
    if (this.slideIndex + 1 < this.slideCount(p)) this.show(p.id!.uuid, this.slideIndex + 1);
    else this.advancePlaylist(1);
  }

  previous(): void {
    const p = this.active();
    if (!p) return;
    if (this.slideIndex > 0) this.show(p.id!.uuid, this.slideIndex - 1);
    else this.advancePlaylist(-1, true);
  }

  trigger(uuid: string, index: number): void {
    const p = this.presentation(uuid);
    if (!Number.isInteger(index) || index < 0 || index >= this.slideCount(p)) {
      throw new EngineError(400, `Cue ${index} out of range`);
    }
    this.show(p.id!.uuid, index);
  }

  triggerPlaylistItem(playlistId: string, itemId: string, cue: number): void {
    const playlist = findById([this.playlist, this.otherPlaylist], playlistId, (p) => p.id);
    const item = findById(playlist.items, itemId, (i) => i.id);
    if (!item.presentationUuid) throw new EngineError(400, "Item has no cues");
    this.trigger(item.presentationUuid, cue);
  }

  clearLayer(layer: string): void {
    if (!(LAYER_NAMES as readonly string[]).includes(layer)) throw new EngineError(400, `No layer "${layer}"`);
    this.layers[layer as LayerName] = false;
    this.notify("status/layers");
    if (layer === "slide") this.notify("status/slide");
    if (layer === "media") this.notify("timer/video_countdown", "transport/presentation/current", "transport/presentation/time");
    if (layer === "messages") {
      this.activeMessages.clear();
      this.notify("messages");
    }
    if (layer === "props") {
      for (const p of this.props) p.is_active = false;
      this.notify("props");
    }
  }

  timerOp(id: string, op: string): void {
    const t = findById(this.timers, id, (x) => x.dto.id);
    const now = this.now();
    if (op === "start") {
      if (!t.running) this.startTimer(t, now, t.accumulatedMs);
    } else if (op === "stop") {
      if (t.running) {
        t.accumulatedMs += now - (t.startedAt ?? now);
        t.running = false;
        t.startedAt = null;
      }
    } else if (op === "reset") {
      t.accumulatedMs = 0;
      t.startedAt = t.running ? now : null;
    } else {
      throw new EngineError(400, `Unknown timer operation "${op}"`);
    }
    // Starting or stopping re-sends the configuration too.
    this.notify("timers", "timers/current");
  }

  /** GET /v1/timers/{operation}: every timer at once. */
  allTimersOp(op: string): void {
    for (const t of this.timers) this.timerOp(t.dto.id.uuid, op);
  }

  setProp(id: string, on: boolean): void {
    findById(this.props, id, (p) => p.id).is_active = on;
    this.layers.props = this.props.some((p) => p.is_active);
    this.notify("props", "status/layers");
  }

  /** PUT /v1/timer/{id}: replace the timer's configuration, keeping its run state. */
  updateTimer(id: string, body: unknown): void {
    const t = findById(this.timers, id, (x) => x.dto.id);
    if (typeof body !== "object" || body === null) throw new EngineError(400, "Expected a timer object");
    const b = body as Partial<TimerDto>;
    if (typeof b.allows_overrun !== "boolean") throw new EngineError(400, "allows_overrun is required");
    const kinds = [b.countdown, b.count_down_to_time, b.elapsed].filter(Boolean);
    if (kinds.length !== 1) throw new EngineError(400, "Expected exactly one of countdown, count_down_to_time, elapsed");
    if (b.countdown && !(Number.isInteger(b.countdown.duration) && b.countdown.duration >= 0)) {
      throw new EngineError(400, "countdown.duration must be a non-negative integer");
    }
    if (b.count_down_to_time) {
      const { time_of_day, period } = b.count_down_to_time;
      const periods = ["am", "pm", this.api === "7.9" ? "24_hour" : "is_24_hour"];
      if (!Number.isInteger(time_of_day) || !periods.includes(period)) {
        throw new EngineError(400, `count_down_to_time needs an integer time_of_day and a period in ${periods.join(", ")}`);
      }
    }
    const name = typeof b.id?.name === "string" && b.id.name.trim() ? b.id.name.trim() : t.dto.id.name;
    t.dto = {
      id: { ...t.dto.id, name },
      allows_overrun: b.allows_overrun,
      ...(b.countdown ? { countdown: b.countdown } : {}),
      ...(b.count_down_to_time ? { count_down_to_time: b.count_down_to_time } : {}),
      ...(b.elapsed ? { elapsed: b.elapsed } : {}),
    };
    this.notify("timers", "timers/current");
  }

  /** The layout a stage screen shows (GET /v1/stage/screen/{id}/layout). */
  stageScreenLayout(screenId: string): IdDto | null {
    const screen = findById(this.stageScreens, screenId, (x) => x);
    return this.stageLayouts.find((l) => l.uuid === this.layoutMap.get(screen.uuid)) ?? null;
  }

  setStageLayout(screenId: string, layoutId: string): void {
    const screen = findById(this.stageScreens, screenId, (x) => x);
    const layout = findById(this.stageLayouts, layoutId, (x) => x);
    this.layoutMap.set(screen.uuid, layout.uuid);
    this.notify("stage/layout_map");
  }

  setStageMessage(text: string): void {
    this.stageMessage = text;
    this.notify("stage/message");
  }

  triggerMessage(id: string, tokens: { name: string; text?: { text: string } }[]): void {
    const m = findById(this.messages, id, (x) => x.id);
    for (const tok of tokens) {
      const existing = m.tokens?.find((t) => t.name === tok.name);
      if (existing?.text && tok.text) existing.text.text = tok.text.text;
    }
    this.activeMessages.add(m.id.uuid);
    this.layers.messages = true;
    this.notify("messages", "status/layers");
  }

  clearMessage(id: string): void {
    const m = findById(this.messages, id, (x) => x.id);
    this.activeMessages.delete(m.id.uuid);
    this.layers.messages = this.activeMessages.size > 0;
    this.notify("messages", "status/layers");
  }

  triggerMacro(id: string): void {
    const macro = findById(this.macros, id, (m) => m.id);
    const pres = (name: string) => this.presentations.find((p) => p.id?.name === name)!;
    // Each demo macro does what its name promises in a real church setup.
    switch (macro.action) {
      case "Pré-culto":
        this.show(pres("Boas-vindas").id!.uuid, 0);
        break;
      case "Louvor":
        this.show(pres("Amazing Grace").id!.uuid, 0);
        this.timerOp(this.timers[1]!.dto.id.uuid, "reset");
        this.timerOp(this.timers[1]!.dto.id.uuid, "start");
        break;
      case "Pregação":
        this.show(pres("Pregação").id!.uuid, 0);
        this.timerOp(this.timers[0]!.dto.id.uuid, "reset");
        this.timerOp(this.timers[0]!.dto.id.uuid, "start");
        break;
      case "Fim":
        for (const l of ["slide", "media", "props", "messages"]) this.clearLayer(l);
        break;
    }
  }

  triggerLook(id: string): void {
    this.currentLook = findById(this.looks, id, (l) => l.id!);
    this.notify("look/current");
  }

  // ---- internals ---------------------------------------------------------

  private active(): PresentationDto | undefined {
    return this.presentations.find((p) => p.id?.uuid === this.activeUuid);
  }

  private arrangement(p: PresentationDto): ArrangementDto | undefined {
    return p.arrangements?.find((a) => a.id.uuid === p.current_arrangement);
  }

  /** Groups in playing order; cue indexes count along it. */
  private playedGroups(p: PresentationDto): PresentationDto["groups"] {
    const order = this.arrangement(p)?.groups;
    return order ? order.map((uuid) => p.groups.find((g) => g.uuid === uuid)!) : p.groups;
  }

  private slideCount(p: PresentationDto): number {
    return this.playedGroups(p).reduce((n, g) => n + g.slides.length, 0);
  }

  private presentationWire(p: PresentationDto): PresentationDto {
    if (this.api !== "7.9") return p;
    // The 7.9 spec knows no arrangements: groups come in playing order.
    const groups = this.playedGroups(p).map(({ name, color, slides }) => ({ name, color, slides }));
    return { id: p.id, groups, has_timeline: p.has_timeline, presentation_path: p.presentation_path, destination: p.destination };
  }

  /** presentation/current: its id carries the index of the playlist item, unlike everywhere else. */
  private activeWire(): PresentationDto | null {
    const p = this.active();
    if (!p) return null;
    const index = this.playlist.items.find((i) => i.presentationUuid === p.id!.uuid)?.id.index ?? 0;
    return { ...this.presentationWire(p), id: { ...p.id!, index } };
  }

  private timerConfig(dto: TimerDto): TimerDto {
    const c = dto.count_down_to_time;
    if (this.api !== "7.9" || c?.period !== "is_24_hour") return dto;
    return { ...dto, count_down_to_time: { ...c, period: "24_hour" } };
  }

  /** Seconds into the looping clip. */
  private clipTime(): number {
    return ((this.now() - this.startedAt) / 1000) % CLIP.duration;
  }

  private slideAt(p: PresentationDto, index: number): { slide: SlideDto; groupColor: PresentationDto["groups"][number]["color"] } | null {
    let i = 0;
    for (const g of this.playedGroups(p)) {
      for (const s of g.slides) {
        if (i++ === index) return { slide: s, groupColor: g.color };
      }
    }
    return null;
  }

  private slideUuid(p: PresentationDto, index: number): string {
    return `${p.id!.uuid.slice(0, 24)}${String(index).padStart(12, "0")}`;
  }

  private slideStatus() {
    const p = this.active();
    const entry = (index: number) => {
      const s = p && this.slideAt(p, index);
      return s ? { text: s.slide.text.trim(), notes: s.slide.notes, uuid: this.slideUuid(p, index) } : null;
    };
    const current = this.layers.slide ? entry(this.slideIndex) : null;
    return { current, next: entry(this.slideIndex + 1) };
  }

  private show(uuid: string, index: number): void {
    const changed = uuid !== this.activeUuid;
    this.activeUuid = uuid;
    this.slideIndex = index;
    this.layers.slide = true;
    // Separate frames, and the index can come before the presentation it refers to.
    const topics: MockTopic[] = ["presentation/slide_index", "status/slide", "status/layers"];
    if (changed) topics.splice(1, 0, "presentation/current", "playlist/active");
    this.notify(...topics);
  }

  private advancePlaylist(direction: 1 | -1, toLastCue = false): void {
    const items = this.playlist.items.filter((i) => i.presentationUuid);
    const pos = items.findIndex((i) => i.presentationUuid === this.activeUuid);
    const nextItem = items[(pos + direction + items.length) % items.length];
    if (!nextItem?.presentationUuid) return;
    const p = this.presentation(nextItem.presentationUuid);
    this.show(nextItem.presentationUuid, toLastCue ? this.slideCount(p) - 1 : 0);
  }

  private autoplay(): void {
    const before = this.active()?.id?.name;
    this.next();
    const after = this.active()?.id?.name;
    if (after === "Pregação" && before !== after) this.triggerMacro("Pregação");
  }

  private startTimer(t: TimerState, now: number, accumulatedMs: number): void {
    t.accumulatedMs = accumulatedMs;
    t.running = true;
    t.startedAt = now;
  }

  private timerCurrent(t: TimerState): TimerCurrentDto {
    const now = this.now();
    const ran = t.accumulatedMs + (t.running && t.startedAt !== null ? now - t.startedAt : 0);
    let ms: number;
    if (t.dto.countdown) {
      ms = t.dto.countdown.duration * 1000 - ran;
    } else if (t.dto.count_down_to_time && !t.running) {
      // Stopped, it shows the time of day it counts to: 05:25:00 for 05:25.
      ms = secondsOfDay(t.dto.count_down_to_time) * 1000;
    } else if (t.dto.count_down_to_time) {
      const d = new Date(now);
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      let target = midnight + secondsOfDay(t.dto.count_down_to_time) * 1000;
      if (target < now - 12 * 3600 * 1000) target += 24 * 3600 * 1000;
      ms = target - now;
    } else {
      const start = (t.dto.elapsed?.start_time ?? 0) * 1000;
      const end = t.dto.elapsed?.end_time;
      ms = start + ran;
      if (typeof end === "number" && !t.dto.allows_overrun) ms = Math.min(ms, end * 1000);
    }
    if (!t.dto.allows_overrun && ms < 0) ms = 0;
    if (this.api === "7.9") return { id: t.dto.id, time: formatWireTime(ms), is_active: t.running };
    const state = !t.running ? "stopped" : ms < 0 ? "overrunning" : "running";
    return { id: t.dto.id, time: formatWireTime(ms), state };
  }
}

function secondsOfDay({ time_of_day, period }: NonNullable<TimerDto["count_down_to_time"]>): number {
  if (period === "pm") return (time_of_day % 43200) + 43200;
  return period === "am" ? time_of_day % 43200 : time_of_day;
}

/** What a transport reports with nothing on its layer. */
function idleTransport() {
  return { is_playing: false, uuid: "", name: "", artist: "", audio_only: false, duration: 0 };
}

/** ProPresenter-style "HH:MM:SS" with a leading "-" when negative. */
export function formatWireTime(ms: number): string {
  const neg = ms < 0;
  const total = Math.floor(Math.abs(ms) / 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${neg ? "-" : ""}${p(Math.floor(total / 3600))}:${p(Math.floor((total % 3600) / 60))}:${p(total % 60)}`;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}
