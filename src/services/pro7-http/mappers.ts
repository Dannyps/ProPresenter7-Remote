/**
 * Wire format -> domain model. This is the only module that knows the API's
 * field names; everything else in the app uses src/domain types.
 */
import type {
  HostInfo,
  ItemId,
  LayerStatus,
  Message,
  MessageToken,
  Playlist,
  PlaylistItemType,
  Presentation,
  Rgba,
  SlidePosition,
  SlideStatus,
  SlideText,
  StageScreenLayout,
  Timer,
  TimerEdit,
  TimerReading,
  VideoCountdown,
} from "../../domain/models";
import { LAYERS } from "../../domain/models";
import { parseClockString } from "../../domain/time";
import type {
  ColorDto,
  GroupDto,
  IdDto,
  LayersDto,
  LookDto,
  MessageDto,
  MessageTokenDto,
  PlaylistActiveDto,
  PlaylistDto,
  PresentationCurrentDto,
  PresentationDto,
  SlideIndexDto,
  SlideStatusDto,
  SlideStatusEntryDto,
  StageLayoutDto,
  StageLayoutMapDto,
  TimePeriodDto,
  TimerCurrentDto,
  TimerDto,
  VersionDto,
} from "./dto";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function mapId(dto: Partial<IdDto> | undefined | null): ItemId {
  return { uuid: dto?.uuid ?? "", name: dto?.name ?? "", index: dto?.index ?? -1 };
}

export function mapColor(dto: ColorDto | undefined | null): Rgba | null {
  // ProPresenter sends "no colour" as fully transparent black.
  if (!dto || dto.alpha === 0) return null;
  return { r: dto.red ?? 0, g: dto.green ?? 0, b: dto.blue ?? 0, a: dto.alpha ?? 1 };
}

export function mapVersion(dto: VersionDto): HostInfo {
  const platform = dto.platform === "mac" || dto.platform === "win" ? dto.platform : "unknown";
  return {
    name: dto.name ?? "ProPresenter",
    platform,
    osVersion: dto.os_version ?? "",
    host: dto.host_description ?? "",
    apiVersion: dto.api_version ?? "",
  };
}

/** Slide text with plain \n line breaks and no blank lines around it (ProPresenter sends \r, \r\n and leading \r). */
function cleanText(text: string | undefined | null): string {
  return (text ?? "").replace(/\r\n?|\u2028|\u2029|\v/g, "\n").replace(/^\s*\n|\s+$/g, "");
}

/** The groups in the order they are played. Cue indexes count along this order. */
function arrangedGroups(dto: PresentationDto): GroupDto[] {
  const current = dto.arrangements?.find((a) => a.id?.uuid === dto.current_arrangement);
  if (!current) return dto.groups;
  const byUuid = new Map(dto.groups.map((g) => [g.uuid, g]));
  const arranged = (current.groups ?? []).flatMap((uuid) => byUuid.get(uuid) ?? []);
  return arranged.length ? arranged : dto.groups;
}

export function mapPresentation(dto: PresentationDto | null | undefined): Presentation | null {
  if (!dto || !Array.isArray(dto.groups)) return null;
  let index = 0;
  const groups = arrangedGroups(dto).map((g) => ({
    name: g.name ?? "",
    color: mapColor(g.color),
    slides: (g.slides ?? []).map((s) => ({
      index: index++,
      label: s.label ?? "",
      text: cleanText(s.text),
      notes: cleanText(s.notes),
      enabled: s.enabled !== false,
      color: mapColor(s.color),
    })),
  }));
  return { id: mapId(dto.id), groups, slideCount: index, hasTimeline: !!dto.has_timeline };
}

export function mapPresentationCurrent(dto: PresentationCurrentDto | null): Presentation | null {
  return mapPresentation(dto?.presentation);
}

export function mapSlideIndex(dto: SlideIndexDto | null): SlidePosition | null {
  const p = dto?.presentation_index ?? dto?.presentation;
  if (!p || typeof p.index !== "number") return null;
  return { presentationUuid: p.presentation_id?.uuid ?? "", index: p.index };
}

function mapSlideText(dto: SlideStatusEntryDto | null | undefined): SlideText | null {
  if (!dto) return null;
  if (!dto.uuid && !dto.text && !dto.notes) return null;
  return { uuid: dto.uuid ?? "", text: cleanText(dto.text), notes: cleanText(dto.notes) };
}

export function mapSlideStatus(dto: SlideStatusDto | null): SlideStatus {
  return { current: mapSlideText(dto?.current), next: mapSlideText(dto?.next) };
}

export function mapTimer(dto: TimerDto): Timer {
  const base = { id: mapId(dto.id), allowsOverrun: !!dto.allows_overrun };
  if (dto.countdown) return { ...base, kind: "countdown", durationSec: dto.countdown.duration };
  if (dto.count_down_to_time) {
    const { time_of_day, period } = dto.count_down_to_time;
    // ProPresenter may report a 12-hour time with an am/pm period; keep 24-hour seconds.
    const half = 12 * 3600;
    let sec = time_of_day % (2 * half);
    if (period === "pm" && sec < half) sec += half;
    if (period === "am" && sec >= half) sec -= half;
    return { ...base, kind: "countdownToTime", targetTimeSec: sec };
  }
  if (dto.elapsed) {
    return { ...base, kind: "elapsed", elapsedStartSec: dto.elapsed.start_time ?? 0, elapsedEndSec: dto.elapsed.end_time ?? null };
  }
  return { ...base, kind: "unknown" };
}

export function mapTimers(dto: TimerDto[] | null): Timer[] {
  return Array.isArray(dto) ? dto.map(mapTimer) : [];
}

export function mapTimerReadings(dto: TimerCurrentDto[] | null, at: number): TimerReading[] {
  if (!Array.isArray(dto)) return [];
  const out: TimerReading[] = [];
  for (const t of dto) {
    const ms = typeof t.time === "string" ? parseClockString(t.time) : null;
    if (!t.id?.uuid || ms === null) continue;
    // 22.1 reports "stopped", "running" or, past zero, "overrunning".
    const running = typeof t.is_active === "boolean" ? t.is_active : t.state === "running" || t.state === "overrunning";
    out.push({ uuid: t.id.uuid, ms, running, at });
  }
  return out;
}

function mapToken(dto: MessageTokenDto): MessageToken {
  if (dto.text) return { name: dto.name, kind: "text", text: dto.text.text ?? "" };
  if (dto.timer) return { name: dto.name, kind: "timer" };
  return { name: dto.name, kind: "clock" };
}

export function mapMessages(dto: MessageDto[] | null): Message[] {
  if (!Array.isArray(dto)) return [];
  return dto.map((m) => ({ id: mapId(m.id), template: m.message ?? "", tokens: (m.tokens ?? []).map(mapToken) }));
}

const ITEM_TYPES: PlaylistItemType[] = ["presentation", "placeholder", "header", "media", "audio", "livevideo"];

export function mapPlaylist(dto: PlaylistDto | null): Playlist | null {
  if (!dto?.id) return null;
  return {
    id: mapId(dto.id),
    items: (dto.items ?? []).map((i) => ({
      id: mapId(i.id),
      type: (ITEM_TYPES as string[]).includes(i.type) ? (i.type as PlaylistItemType) : "unknown",
      hidden: !!i.is_hidden,
    })),
  };
}

/** The UUID of the playlist the presentation layer plays from, from playlist/active. */
export function activePlaylistUuid(dto: PlaylistActiveDto | unknown): string | null {
  if (!isObject(dto) || !isObject(dto.presentation)) return null;
  const pl = dto.presentation.playlist;
  if (!isObject(pl)) return null;
  const uuid = isObject(pl.id) ? pl.id.uuid : pl.uuid;
  return typeof uuid === "string" && uuid ? uuid : null;
}

export function mapCurrentLook(dto: LookDto | null): ItemId | null {
  return dto?.id?.uuid ? mapId(dto.id) : null;
}

export function mapLayers(dto: LayersDto | null): LayerStatus {
  const out: LayerStatus = {};
  if (!isObject(dto)) return out;
  for (const layer of LAYERS) {
    const v = dto[layer];
    if (typeof v === "boolean") out[layer] = v;
  }
  // The 7.9 spec misspells "messages" as "messaages" in one place.
  if (out.messages === undefined && typeof dto.messaages === "boolean") out.messages = dto.messaages;
  return out;
}

/** The PUT /v1/timer/{id} body for an edit. `period` is this host's name for 24-hour time. */
export function timerEditDto(uuid: string, edit: TimerEdit, index = 0, period: TimePeriodDto = "is_24_hour"): TimerDto {
  const base: TimerDto = { id: { uuid, name: edit.name, index }, allows_overrun: edit.allowsOverrun };
  switch (edit.kind) {
    case "countdown":
      return { ...base, countdown: { duration: Math.round(edit.durationSec) } };
    case "countdownToTime":
      return { ...base, count_down_to_time: { time_of_day: Math.round(edit.targetTimeSec), period } };
    case "elapsed":
      return { ...base, elapsed: { start_time: Math.round(edit.startSec), end_time: edit.endSec === null ? null : Math.round(edit.endSec) } };
  }
}

export function mapStageLayouts(dto: StageLayoutDto[] | null): ItemId[] {
  return Array.isArray(dto) ? dto.filter((l) => l?.id?.uuid).map((l) => mapId(l.id)) : [];
}

export function mapStageLayoutMap(dto: StageLayoutMapDto[] | null): StageScreenLayout[] {
  if (!Array.isArray(dto)) return [];
  return dto
    .filter((e) => e?.screen?.uuid)
    .map((e) => ({ screen: mapId(e.screen), layout: e.layout?.uuid ? mapId(e.layout) : null }));
}

/** timer/video_countdown is a clock string such as "0:03:25". */
export function mapVideoCountdown(dto: unknown, at: number): VideoCountdown | null {
  const ms = typeof dto === "string" ? parseClockString(dto) : null;
  return ms === null ? null : { ms, at };
}
