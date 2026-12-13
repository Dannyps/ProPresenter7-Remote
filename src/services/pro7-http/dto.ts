/**
 * Wire types for the ProPresenter HTTP API (v1), written from the OpenAPI spec
 * in docs/openapi/pro7.9.json. Only the parts this app uses are modelled.
 * Everything is optional-ish on purpose: mappers must tolerate fields that a
 * given ProPresenter version omits.
 */

export interface IdDto {
  uuid: string;
  name: string;
  index: number;
}

export interface ColorDto {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

export interface VersionDto {
  name: string;
  platform: "win" | "mac" | "unknown";
  os_version: string;
  host_description: string;
  api_version: string;
}

export interface SlideDto {
  enabled: boolean;
  notes: string;
  text: string;
  image?: string;
  label: string;
  color?: ColorDto | null;
  size?: { width: number; height: number };
}

export interface GroupDto {
  name: string;
  color?: ColorDto | null;
  slides: SlideDto[];
}

export interface PresentationDto {
  id?: IdDto;
  groups: GroupDto[];
  has_timeline: boolean;
  presentation_path?: string;
  destination?: "presentation" | "announcements";
}

export interface PresentationCurrentDto {
  presentation?: PresentationDto | null;
  announcements?: PresentationDto | null;
}

export interface SlideIndexDto {
  presentation?: { index: number; presentation_id: IdDto } | null;
  announcements?: { index: number; presentation_id: IdDto } | null;
}

export interface SlideStatusEntryDto {
  text: string;
  notes: string;
  uuid: string;
}

export interface SlideStatusDto {
  current?: SlideStatusEntryDto | null;
  next?: SlideStatusEntryDto | null;
}

export interface TimerDto {
  id: IdDto;
  allows_overrun: boolean;
  countdown?: { duration: number };
  count_down_to_time?: { time_of_day: number; period: "am" | "pm" | "24_hour" };
  elapsed?: { start_time: number; end_time?: number | null };
}

export interface TimerCurrentDto {
  id?: IdDto;
  time?: string;
  is_active?: boolean;
  /** Some versions report the state as a string instead of is_active. */
  state?: string;
}

export interface MessageTokenDto {
  name: string;
  text?: { text: string };
  timer?: unknown;
  clock?: unknown;
}

export interface MessageDto {
  id: IdDto;
  message: string;
  tokens?: MessageTokenDto[];
  theme?: IdDto;
}

export interface PlaylistItemDto {
  id: IdDto;
  type: string;
  is_hidden?: boolean;
  is_pco?: boolean;
}

export interface PlaylistDto {
  id: IdDto;
  items: PlaylistItemDto[];
}

/** GET /v1/playlist/active: the playlists the presentation and announcement layers play from. */
export interface PlaylistActiveDto {
  presentation?: { playlist: IdDto | null } | null;
  announcements?: { playlist: IdDto | null } | null;
}

/** GET /v1/stage/layouts entries. */
export interface StageLayoutDto {
  id: IdDto;
}

/** GET /v1/stage/layout_map entries. */
export interface StageLayoutMapDto {
  screen: IdDto;
  layout: IdDto | null;
}

export interface LookDto {
  id?: IdDto;
}

export type LayersDto = Partial<Record<string, boolean>>;

/** One update from POST /v1/status/updates. */
export interface StatusUpdateDto {
  url: string;
  data: unknown;
}
