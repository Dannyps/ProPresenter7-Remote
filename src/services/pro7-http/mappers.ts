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
  Timer,
  TimerEdit,
  TimerReading,
} from "../../domain/models";
import { LAYERS } from "../../domain/models";
import { parseClockString } from "../../domain/time";
import type {
  ColorDto,
  IdDto,
  LayersDto,
  LookDto,
  MessageDto,
  MessageTokenDto,
  PlaylistCurrentDto,
  PlaylistDto,
  PresentationCurrentDto,
  PresentationDto,
  SlideIndexDto,
  SlideStatusDto,
  SlideStatusEntryDto,
  TimerCurrentDto,
  TimerDto,
  VersionDto,
} from "./dto";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function mapId(dto: IdDto | undefined | null): ItemId {
  return { uuid: dto?.uuid ?? "", name: dto?.name ?? "", index: dto?.index ?? -1 };
}

export function mapColor(dto: ColorDto | undefined | null): Rgba | null {
  if (!dto) return null;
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

export function mapPresentation(dto: PresentationDto | null | undefined): Presentation | null {
  if (!dto || !Array.isArray(dto.groups)) return null;
  let index = 0;
  const groups = dto.groups.map((g) => ({
    name: g.name ?? "",
    color: mapColor(g.color),
    slides: (g.slides ?? []).map((s) => ({
      index: index++,
      label: s.label ?? "",
      text: s.text ?? "",
      notes: s.notes ?? "",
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
  const p = dto?.presentation;
  if (!p || typeof p.index !== "number") return null;
  return { presentationUuid: p.presentation_id?.uuid ?? "", index: p.index };
}

function mapSlideText(dto: SlideStatusEntryDto | null | undefined): SlideText | null {
  if (!dto) return null;
  if (!dto.uuid && !dto.text && !dto.notes) return null;
  return { uuid: dto.uuid ?? "", text: dto.text ?? "", notes: dto.notes ?? "" };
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
    const running = typeof t.is_active === "boolean" ? t.is_active : t.state === "running";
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

/** Pull the playlist UUID out of whichever shape playlist/current came in. */
export function playlistCurrentUuid(dto: PlaylistCurrentDto | unknown): string | null {
  let v: unknown = dto;
  for (let depth = 0; depth < 3 && isObject(v); depth++) {
    if (typeof v.uuid === "string" && v.uuid) return v.uuid;
    v = v.playlist ?? v.id;
  }
  return null;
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

/** The PUT /v1/timer/{id} body for an edit. */
export function timerEditDto(uuid: string, edit: TimerEdit): TimerDto {
  const base: TimerDto = { id: { uuid, name: edit.name, index: 0 }, allows_overrun: edit.allowsOverrun };
  switch (edit.kind) {
    case "countdown":
      return { ...base, countdown: { duration: Math.round(edit.durationSec) } };
    case "countdownToTime":
      return { ...base, count_down_to_time: { time_of_day: Math.round(edit.targetTimeSec), period: "24_hour" } };
    case "elapsed":
      return { ...base, elapsed: { start_time: Math.round(edit.startSec), end_time: edit.endSec === null ? null : Math.round(edit.endSec) } };
  }
}
