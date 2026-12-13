import type { Layer } from "../domain/models";
import type { ProPresenterService, TimerOperation } from "../domain/service";
import type { AppStore, Preferences } from "../state/app-state";
import type { Scope } from "./dom";
import { toast } from "./components/toast";

/** Commands as the UI sees them: guarded by the operator lock, errors surfaced as toasts. */
export interface Actions {
  next(): Promise<void>;
  previous(): Promise<void>;
  triggerSlide(presentationUuid: string, index: number): Promise<void>;
  clearLayer(layer: Layer): Promise<void>;
  clearAll(): Promise<void>;
  timer(uuid: string, op: TimerOperation): Promise<void>;
  setStageMessage(text: string): Promise<void>;
  clearStageMessage(): Promise<void>;
  triggerMessage(uuid: string, tokens: Record<string, string>): Promise<void>;
  clearMessage(uuid: string): Promise<void>;
  triggerPlaylistItem(playlistUuid: string, itemUuid: string): Promise<void>;
  triggerMacro(uuid: string): Promise<void>;
  triggerLook(uuid: string): Promise<void>;
}

export interface UiContext {
  store: AppStore;
  actions: Actions;
  scope: Scope;
  slideImage: ProPresenterService["slideImage"];
  /** Fires ~5 times a second; for ticking clocks and timers. */
  onTick(fn: (now: number) => void): void;
  savePrefs(patch: Partial<Preferences>): void;
  setLocked(locked: boolean): void;
}

export function createActions(service: ProPresenterService, store: AppStore): Actions {
  const guard =
    <A extends unknown[]>(label: string, fn: (...args: A) => Promise<void>) =>
    async (...args: A): Promise<void> => {
      if (store.get().locked) {
        toast("Locked: unlock to control ProPresenter", "warn");
        return;
      }
      try {
        await fn(...args);
      } catch (err) {
        toast(`${label} failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      }
    };
  return {
    next: guard("Next", () => service.next()),
    previous: guard("Previous", () => service.previous()),
    triggerSlide: guard("Trigger slide", (p: string, i: number) => service.triggerSlide(p, i)),
    clearLayer: guard("Clear", (l: Layer) => service.clearLayer(l)),
    clearAll: guard("Clear all", () => service.clearAll()),
    timer: guard("Timer", (u: string, op: TimerOperation) => service.timer(u, op)),
    setStageMessage: guard("Stage message", (t: string) => service.setStageMessage(t)),
    clearStageMessage: guard("Clear stage message", () => service.clearStageMessage()),
    triggerMessage: guard("Show message", (u: string, t: Record<string, string>) => service.triggerMessage(u, t)),
    clearMessage: guard("Hide message", (u: string) => service.clearMessage(u)),
    triggerPlaylistItem: guard("Playlist", (p: string, i: string) => service.triggerPlaylistItem(p, i)),
    triggerMacro: guard("Macro", (u: string) => service.triggerMacro(u)),
    triggerLook: guard("Look", (u: string) => service.triggerLook(u)),
  };
}

/** One shared ticker for every live clock on the page. */
export function createTicker(scope: Scope, intervalMs = 200): (fn: (now: number) => void) => void {
  const fns = new Set<(now: number) => void>();
  const id = setInterval(() => {
    const now = Date.now();
    fns.forEach((fn) => fn(now));
  }, intervalMs);
  scope.add(() => clearInterval(id));
  return (fn) => {
    fns.add(fn);
    fn(Date.now());
  };
}
