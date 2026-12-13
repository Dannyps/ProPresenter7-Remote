import type {
  ConnectionState,
  HostInfo,
  ItemId,
  Layer,
  LayerStatus,
  Look,
  Macro,
  Message,
  Playlist,
  Presentation,
  ServerClock,
  SlidePosition,
  SlideStatus,
  Timer,
  TimerReading,
} from "./models";

/**
 * Everything a service pushes to the app. Each event carries the complete,
 * current value of its slice (not a diff), so the app can simply replace what
 * it had. A service emits every slice it knows about after (re)connecting.
 */
export interface ServiceEvents {
  connection: ConnectionState;
  info: HostInfo;
  presentation: Presentation | null;
  slidePosition: SlidePosition | null;
  slideStatus: SlideStatus;
  timers: Timer[];
  timerReadings: TimerReading[];
  stageMessage: string;
  messages: Message[];
  playlist: Playlist | null;
  macros: Macro[];
  looks: Look[];
  currentLook: ItemId | null;
  layers: LayerStatus;
  clock: ServerClock;
}

export type ServiceEventName = keyof ServiceEvents;
export type Unsubscribe = () => void;

export type TimerOperation = "start" | "stop" | "reset";

/**
 * The contract between the app and ProPresenter. UI and state code depend on
 * this interface only; src/main.ts picks the implementation. To support a
 * different transport (another API version, the legacy websocket protocol, a
 * relay server), implement this interface in a new folder under src/services/.
 */
export interface ProPresenterService {
  /** Start connecting; keeps reconnecting until disconnect() is called. */
  connect(): void;
  disconnect(): void;
  on<K extends ServiceEventName>(event: K, handler: (value: ServiceEvents[K]) => void): Unsubscribe;

  /** One-off check that the target answers; used by the settings screen. */
  fetchInfo(): Promise<HostInfo>;

  /** A URL usable as an <img> src for a cue's thumbnail. */
  slideImage(presentationUuid: string, index: number, size: number): Promise<string>;

  next(): Promise<void>;
  previous(): Promise<void>;
  triggerSlide(presentationUuid: string, index: number): Promise<void>;
  clearLayer(layer: Layer): Promise<void>;
  /** Clear everything visual (not audio). */
  clearAll(): Promise<void>;

  timer(uuid: string, operation: TimerOperation): Promise<void>;

  setStageMessage(text: string): Promise<void>;
  clearStageMessage(): Promise<void>;

  /** Show an audience message, filling its text tokens by name. */
  triggerMessage(uuid: string, tokenValues: Record<string, string>): Promise<void>;
  clearMessage(uuid: string): Promise<void>;

  triggerPlaylistItem(playlistUuid: string, itemUuid: string): Promise<void>;
  triggerMacro(uuid: string): Promise<void>;
  triggerLook(uuid: string): Promise<void>;
}
