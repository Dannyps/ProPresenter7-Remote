import type {
  ConnectionState,
  HostInfo,
  ItemId,
  LayerStatus,
  Message,
  Playlist,
  Presentation,
  ServerClock,
  SlidePosition,
  SlideStatus,
  StageScreenLayout,
  Timer,
  TimerEdit,
  TimerReading,
  VideoCountdown,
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
  currentLook: ItemId | null;
  layers: LayerStatus;
  clock: ServerClock;
  /** Every stage layout configured in ProPresenter. */
  stageLayouts: ItemId[];
  /** The layout each stage screen currently shows. */
  stageLayoutMap: StageScreenLayout[];
  videoCountdown: VideoCountdown | null;
}

export type ServiceEventName = keyof ServiceEvents;
export type Unsubscribe = () => void;

export type TimerOperation = "start" | "stop" | "reset";

/**
 * The contract between the app and ProPresenter. UI and state code depend on
 * this interface only; src/main.ts picks the implementation. To support a
 * different transport (another API version, the legacy websocket protocol, a
 * relay server), implement this interface in a new folder under src/services/.
 *
 * The app watches everything but controls only messages (audience Messages
 * and the stage message), timers, and which layout each stage screen shows.
 * There are deliberately no commands for slides, playlists, macros or looks.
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

  timer(uuid: string, operation: TimerOperation): Promise<void>;
  /** Change a timer's name, type and length/target. */
  updateTimer(uuid: string, edit: TimerEdit): Promise<void>;

  /** Show an audience message, filling its text tokens by name. */
  triggerMessage(uuid: string, tokenValues: Record<string, string>): Promise<void>;
  clearMessage(uuid: string): Promise<void>;
  /** Take every audience message off screen (clears the messages layer). */
  clearAllMessages(): Promise<void>;

  setStageMessage(text: string): Promise<void>;
  clearStageMessage(): Promise<void>;

  /** Show the given stage layout on the given stage screen. */
  setStageLayout(screenUuid: string, layoutUuid: string): Promise<void>;
}
