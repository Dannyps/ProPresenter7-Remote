/**
 * App-owned data model. These types describe what the app needs to know about
 * ProPresenter, independent of how a particular transport encodes it. Service
 * implementations map their wire format into these shapes.
 */

/** ProPresenter identifies most things by UUID, name and index. */
export interface ItemId {
  uuid: string;
  name: string;
  index: number;
}

/** Colour with channels in the 0..1 range. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HostInfo {
  /** e.g. "ProPresenter" */
  name: string;
  platform: "mac" | "win" | "unknown";
  osVersion: string;
  /** Machine description reported by ProPresenter. */
  host: string;
  apiVersion: string;
}

export interface Slide {
  /** Cue index within the presentation, counted across all groups. */
  index: number;
  label: string;
  text: string;
  notes: string;
  enabled: boolean;
  color: Rgba | null;
}

export interface SlideGroup {
  name: string;
  color: Rgba | null;
  slides: Slide[];
}

export interface Presentation {
  id: ItemId;
  groups: SlideGroup[];
  slideCount: number;
  hasTimeline: boolean;
}

/** Which cue of which presentation is live. */
export interface SlidePosition {
  presentationUuid: string;
  index: number;
}

export interface SlideText {
  uuid: string;
  text: string;
  notes: string;
}

export interface SlideStatus {
  current: SlideText | null;
  next: SlideText | null;
}

export type TimerKind = "countdown" | "countdownToTime" | "elapsed" | "unknown";

export interface Timer {
  id: ItemId;
  kind: TimerKind;
  allowsOverrun: boolean;
  /** Countdown length, for kind "countdown". */
  durationSec?: number;
  /** Target time of day in seconds after midnight (24-hour), for kind "countdownToTime". */
  targetTimeSec?: number;
  /** Where an elapsed timer starts counting from, and where it stops (null: no end). */
  elapsedStartSec?: number;
  elapsedEndSec?: number | null;
}

/** A timer's new configuration, as edited in the app. */
export type TimerEdit = { name: string; allowsOverrun: boolean } & (
  | { kind: "countdown"; durationSec: number }
  | { kind: "countdownToTime"; targetTimeSec: number }
  | { kind: "elapsed"; startSec: number; endSec: number | null }
);

/**
 * A timer's value as reported by ProPresenter at a moment in time. `ms` is the
 * value ProPresenter displays: remaining time for countdowns (negative once
 * overrunning), elapsed time for elapsed timers.
 */
export interface TimerReading {
  uuid: string;
  ms: number;
  running: boolean;
  /** Local epoch ms when the reading was received; used to interpolate. */
  at: number;
}

export interface MessageToken {
  name: string;
  kind: "text" | "timer" | "clock";
  /** Current text, for text tokens. */
  text?: string;
}

/** An audience message ("Messages" in ProPresenter). */
export interface Message {
  id: ItemId;
  template: string;
  tokens: MessageToken[];
}

export type PlaylistItemType = "presentation" | "placeholder" | "header" | "media" | "audio" | "livevideo" | "unknown";

export interface PlaylistItem {
  id: ItemId;
  type: PlaylistItemType;
  hidden: boolean;
}

export interface Playlist {
  id: ItemId;
  items: PlaylistItem[];
}

/** Which stage layout a stage screen shows. */
export interface StageScreenLayout {
  screen: ItemId;
  layout: ItemId | null;
}

/** Time left on the playing media (ProPresenter's video countdown), as read at `at`. */
export interface VideoCountdown {
  ms: number;
  /** Local epoch ms when it was received. */
  at: number;
}

export const LAYERS = ["slide", "media", "props", "messages", "announcements", "video_input", "audio"] as const;
export type Layer = (typeof LAYERS)[number];

/** Which output layers currently show something. */
export type LayerStatus = Partial<Record<Layer, boolean>>;

/** The ProPresenter machine's clock, so displays can match it. */
export interface ServerClock {
  /** Server time in epoch ms. */
  serverMs: number;
  /** Local epoch ms when it was received. */
  at: number;
}

export type ConnectionState =
  | { status: "idle" }
  | { status: "connecting" }
  | { status: "connected" }
  | { status: "reconnecting"; attempt: number; retryAt: number; error: string };
