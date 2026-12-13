/**
 * In-memory stand-in for a running ProPresenter: presentations, a playlist,
 * timers that really tick, messages, macros, looks and output layers. It
 * speaks the official API's wire format, so the real service implementation
 * can be developed and tested against it. Runs in Node and in the browser.
 */
import type {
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
] as const;
export type MockTopic = (typeof TOPICS)[number];

export interface EngineOptions {
  now?: () => number;
  /** Advance one slide every N ms (0 = off). */
  autoplayMs?: number;
  /** How often timers/current and the clock are pushed. */
  tickMs?: number;
}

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
function findById<T>(items: T[], id: string, getId: (t: T) => IdDto): T {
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

  private activeUuid: string | null;
  private slideIndex = 0;
  private stageMessage = "";
  readonly stageScreens: IdDto[] = [{ uuid: fakeUuid("stagescreen0"), name: "Stage Screen", index: 0 }];
  readonly stageLayouts: IdDto[] = STAGE_LAYOUTS.map((name, i) => ({ uuid: fakeUuid(`stagelayout${i}`), name, index: i }));
  /** Layout UUID per stage screen UUID. */
  private readonly layoutMap = new Map<string, string>();
  private readonly startedAt: number;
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
        header("Palavra", 5),
        item("Pregação", 6),
      ],
    };

    // A service already under way, so every timer state is visible at once:
    // the sermon timer starts with 90 s left and overruns shortly after.
    const t = this.now();
    // "Service starts" timer: always 25 minutes away, whatever the time now.
    const startAt = new Date(t + 25 * 60 * 1000);
    this.timers[2]!.dto.count_down_to_time = {
      time_of_day: startAt.getHours() * 3600 + startAt.getMinutes() * 60,
      period: "24_hour",
    };
    this.activeUuid = byName("Amazing Grace").id!.uuid;
    this.startTimer(this.timers[0]!, t, 30 * 60 * 1000 - 90 * 1000);
    this.startTimer(this.timers[1]!, t, 14 * 60 * 1000);
    this.startTimer(this.timers[2]!, t, 0);
    this.startTimer(this.timers[3]!, t, 38 * 60 * 1000);
  }

  start(): void {
    if (this.intervals.length) return;
    this.intervals.push(setInterval(() => this.notify("timers/current", "timer/system_time", "timer/video_countdown"), this.tickMs));
    if (this.autoplayMs > 0) this.intervals.push(setInterval(() => this.autoplay(), this.autoplayMs));
  }

  stop(): void {
    this.intervals.forEach(clearInterval);
    this.intervals = [];
  }

  // ---- subscriptions -----------------------------------------------------

  /** Subscribe to topics; current values are pushed immediately. */
  subscribe(topics: string[], push: Push): () => void {
    const valid = new Set(topics.filter((t): t is MockTopic => (TOPICS as readonly string[]).includes(t)));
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

  private notify(...topics: MockTopic[]): void {
    for (const sub of this.subscribers) {
      for (const topic of topics) if (sub.topics.has(topic)) sub.push(topic, this.topic(topic));
    }
  }

  isTopic(topic: string): topic is MockTopic {
    return (TOPICS as readonly string[]).includes(topic);
  }

  topic(topic: MockTopic): unknown {
    switch (topic) {
      case "presentation/current":
        return { presentation: this.active() ?? null };
      case "presentation/slide_index": {
        const p = this.active();
        return { presentation: p ? { index: this.slideIndex, presentation_id: p.id } : null };
      }
      case "status/slide":
        return this.slideStatus();
      case "timers":
        return this.timers.map((t) => t.dto);
      case "timers/current":
        return this.timers.map((t) => this.timerCurrent(t));
      case "timer/system_time":
        return Math.floor(this.now() / 1000);
      case "stage/message":
        return this.stageMessage;
      case "messages":
        return this.messages;
      case "playlist/active":
        return {
          presentation: { playlist: this.playlist.id, item: null, playlist_item: null },
          announcements: { playlist: null, item: null, playlist_item: null },
        };
      case "look/current":
        return this.currentLook;
      case "status/layers":
        return { ...this.layers };
      case "stage/layout_map":
        return this.stageScreens.map((screen) => ({
          screen,
          layout: this.stageLayouts.find((l) => l.uuid === this.layoutMap.get(screen.uuid)) ?? null,
        }));
      case "timer/video_countdown": {
        // A 3:30 clip that loops, so the countdown always moves.
        const left = 210 - (Math.floor((this.now() - this.startedAt) / 1000) % 210);
        return `0:${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
      }
    }
  }

  // ---- queries -----------------------------------------------------------

  version(): VersionDto {
    return {
      name: "ProPresenter",
      platform: "mac",
      os_version: "14.5.0",
      host_description: "Mock ProPresenter (propresenter-remote dev server)",
      api_version: "v1",
    };
  }

  presentation(uuid: string): PresentationDto {
    return findById(this.presentations, uuid, (p) => p.id!);
  }

  playlistById(id: string): PlaylistDto {
    if (id !== this.playlist.id.uuid && id !== this.playlist.id.name && id !== "0") {
      throw new EngineError(404, `No playlist "${id}"`);
    }
    return {
      id: this.playlist.id,
      items: this.playlist.items.map((i) => ({ id: i.id, type: i.type, is_hidden: false, is_pco: false })),
    };
  }

  playlists(): unknown {
    return [{ id: this.playlist.id, type: "playlist" }];
  }

  macroList(): MacroDto[] {
    return this.macros.map(({ id, color }) => ({ id, color }));
  }

  stageLayoutList(): { id: IdDto }[] {
    return this.stageLayouts.map((id) => ({ id }));
  }

  lookList(): LookDto[] {
    return this.looks.map((l) => ({ ...l, screens: [] }));
  }

  /** SVG rendering of a cue, standing in for ProPresenter's JPEG thumbnails. */
  thumbnailSvg(uuid: string, index: number, quality: number): string {
    const p = this.presentation(uuid);
    const located = this.slideAt(p, index);
    if (!located) throw new EngineError(404, `No cue ${index}`);
    const { slide, groupColor } = located;
    const w = 640;
    const h = 360;
    const lines = slide.text.split(/\n/);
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
    this.playlistById(playlistId);
    const item = findById(this.playlist.items, itemId, (i) => i.id);
    if (!item.presentationUuid) throw new EngineError(400, "Item has no cues");
    this.trigger(item.presentationUuid, cue);
  }

  clearLayer(layer: string): void {
    if (!(LAYER_NAMES as readonly string[]).includes(layer)) throw new EngineError(400, `No layer "${layer}"`);
    this.layers[layer as LayerName] = false;
    if (layer === "messages") this.activeMessages.clear();
    this.notify("status/layers", ...(layer === "slide" ? (["status/slide"] as const) : []));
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
    this.notify("timers/current");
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
    this.notify("status/layers");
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

  private slideCount(p: PresentationDto): number {
    return p.groups.reduce((n, g) => n + g.slides.length, 0);
  }

  private slideAt(p: PresentationDto, index: number): { slide: SlideDto; groupColor: PresentationDto["groups"][number]["color"] } | null {
    let i = 0;
    for (const g of p.groups) {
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
      return s ? { text: s.slide.text, notes: s.slide.notes, uuid: this.slideUuid(p, index) } : null;
    };
    const current = this.layers.slide ? entry(this.slideIndex) : null;
    return { current, next: entry(this.slideIndex + 1) };
  }

  private show(uuid: string, index: number): void {
    const changed = uuid !== this.activeUuid;
    this.activeUuid = uuid;
    this.slideIndex = index;
    this.layers.slide = true;
    const topics: MockTopic[] = ["presentation/slide_index", "status/slide", "status/layers"];
    if (changed) topics.unshift("presentation/current");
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
    if (after === "Pregação" && before !== after) this.triggerMacro(this.macros[2]!.id.uuid);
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
    } else if (t.dto.count_down_to_time) {
      const d = new Date(now);
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      let target = midnight + t.dto.count_down_to_time.time_of_day * 1000;
      if (target < now - 12 * 3600 * 1000) target += 24 * 3600 * 1000;
      ms = target - now;
    } else {
      const start = (t.dto.elapsed?.start_time ?? 0) * 1000;
      const end = t.dto.elapsed?.end_time;
      ms = start + ran;
      if (typeof end === "number" && !t.dto.allows_overrun) ms = Math.min(ms, end * 1000);
    }
    if (!t.dto.allows_overrun && ms < 0) ms = 0;
    return { id: t.dto.id, time: formatWireTime(ms), is_active: t.running };
  }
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
