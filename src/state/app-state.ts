/**
 * The app's single source of truth: what ProPresenter last told us, plus local
 * preferences. Fed by any ProPresenterService through bindService().
 */
import type {
  ConnectionState,
  HostInfo,
  ItemId,
  LayerStatus,
  Look,
  Macro,
  Message,
  Playlist,
  Presentation,
  ServerClock,
  Slide,
  SlideGroup,
  SlidePosition,
  SlideStatus,
  Timer,
  TimerReading,
} from "../domain/models";
import { findSlide } from "../domain/presentation";
import type { ProPresenterService, ServiceEventName, ServiceEvents } from "../domain/service";
import type { TimerThresholds } from "../domain/time";
import { createStore, type Store } from "./store";

export interface Preferences extends TimerThresholds {
  /** Name of the timer shown large ("Pregação" in the original app). */
  featuredTimer: string;
  /** Slide list shows only each slide's first line. */
  compactSlides: boolean;
}

export interface AppState {
  connection: ConnectionState;
  info: HostInfo | null;
  presentation: Presentation | null;
  slidePosition: SlidePosition | null;
  slideStatus: SlideStatus;
  timers: Timer[];
  /** Latest reading per timer UUID. */
  timerReadings: Record<string, TimerReading>;
  stageMessage: string;
  messages: Message[];
  playlist: Playlist | null;
  macros: Macro[];
  looks: Look[];
  currentLook: ItemId | null;
  layers: LayerStatus;
  clock: ServerClock | null;
  prefs: Preferences;
  /** Operator lock: when true, every command is refused locally. */
  locked: boolean;
}

export type AppStore = Store<AppState>;

export const DEFAULT_PREFS: Preferences = {
  featuredTimer: "Pregação",
  warnSec: 5 * 60,
  dangerSec: 60,
  compactSlides: false,
};

export function initialState(prefs: Partial<Preferences> = {}, locked = false): AppState {
  return {
    connection: { status: "idle" },
    info: null,
    presentation: null,
    slidePosition: null,
    slideStatus: { current: null, next: null },
    timers: [],
    timerReadings: {},
    stageMessage: "",
    messages: [],
    playlist: null,
    macros: [],
    looks: [],
    currentLook: null,
    layers: {},
    clock: null,
    prefs: { ...DEFAULT_PREFS, ...prefs },
    locked,
  };
}

export function createAppStore(prefs?: Partial<Preferences>, locked?: boolean): AppStore {
  return createStore(initialState(prefs, locked));
}

type Reducers = { [K in ServiceEventName]: (value: ServiceEvents[K], state: AppState) => Partial<AppState> };

/** How each service event lands in state. Most slices are replaced as-is. */
export const reducers: Reducers = {
  connection: (connection) => ({ connection }),
  info: (info) => ({ info }),
  presentation: (presentation) => ({ presentation }),
  slidePosition: (slidePosition) => ({ slidePosition }),
  slideStatus: (slideStatus) => ({ slideStatus }),
  timers: (timers) => ({ timers }),
  // Readings are merged, so a partial update doesn't drop other timers.
  timerReadings: (readings, state) => ({
    timerReadings: { ...state.timerReadings, ...Object.fromEntries(readings.map((r) => [r.uuid, r])) },
  }),
  stageMessage: (stageMessage) => ({ stageMessage }),
  messages: (messages) => ({ messages }),
  playlist: (playlist) => ({ playlist }),
  macros: (macros) => ({ macros }),
  looks: (looks) => ({ looks }),
  currentLook: (currentLook) => ({ currentLook }),
  layers: (layers) => ({ layers }),
  clock: (clock) => ({ clock }),
};

/** Pipe every service event into the store. Returns an unbind function. */
export function bindService(store: AppStore, service: ProPresenterService): () => void {
  const offs = (Object.keys(reducers) as ServiceEventName[]).map((event) =>
    service.on(event, (value) => {
      const reduce = reducers[event] as (v: typeof value, s: AppState) => Partial<AppState>;
      store.set((s) => reduce(value, s));
    }),
  );
  return () => offs.forEach((off) => off());
}

// ---- selectors -------------------------------------------------------------

export interface LiveSlide {
  presentation: Presentation;
  slide: Slide;
  group: SlideGroup;
  groupIndex: number;
}

/** The live cue, if the position refers to the presentation we have. */
export function selectLiveSlide(s: AppState): LiveSlide | null {
  const { presentation, slidePosition } = s;
  if (!presentation || !slidePosition) return null;
  if (slidePosition.presentationUuid && slidePosition.presentationUuid !== presentation.id.uuid) return null;
  const found = findSlide(presentation, slidePosition.index);
  return found ? { presentation, ...found } : null;
}

export function selectLiveIndex(s: AppState): number {
  return selectLiveSlide(s)?.slide.index ?? -1;
}

/** The featured timer: by name (case- and accent-insensitive), else by UUID. */
export function selectFeaturedTimer(s: AppState): { timer: Timer; reading: TimerReading | undefined } | null {
  const wanted = fold(s.prefs.featuredTimer);
  if (!wanted) return null;
  const timer = s.timers.find((t) => fold(t.id.name) === wanted) ?? s.timers.find((t) => t.id.uuid === s.prefs.featuredTimer);
  return timer ? { timer, reading: s.timerReadings[timer.id.uuid] } : null;
}

/** Current time on the ProPresenter machine, estimated from the last clock update. */
export function serverNow(s: AppState, localNow: number): number {
  return s.clock ? s.clock.serverMs + (localNow - s.clock.at) : localNow;
}

export function isConnected(s: AppState): boolean {
  return s.connection.status === "connected";
}

const fold = (v: string) =>
  v
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
