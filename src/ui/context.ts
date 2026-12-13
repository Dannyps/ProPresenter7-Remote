import { t } from "../i18n";
import type { TimerEdit } from "../domain/models";
import type { ProPresenterService, TimerOperation } from "../domain/service";
import type { AppStore, Preferences } from "../state/app-state";
import type { Scope } from "./dom";
import { toast } from "./components/toast";

/**
 * The only commands the app sends: messages, timers and stage layouts. Guarded by the operator lock,
 * errors surfaced as toasts; each resolves to whether the command went through.
 */
export interface Actions {
  triggerMessage(uuid: string, tokens: Record<string, string>): Promise<boolean>;
  clearMessage(uuid: string): Promise<boolean>;
  clearAllMessages(): Promise<boolean>;
  setStageMessage(text: string): Promise<boolean>;
  clearStageMessage(): Promise<boolean>;
  timer(uuid: string, op: TimerOperation): Promise<boolean>;
  updateTimer(uuid: string, edit: TimerEdit): Promise<boolean>;
  setStageLayout(screenUuid: string, layoutUuid: string): Promise<boolean>;
}

export interface UiContext {
  store: AppStore;
  actions: Actions;
  scope: Scope;
  slideImage: ProPresenterService["slideImage"];
  /** Fires ~5 times a second; for ticking clocks and timers. */
  onTick(fn: (now: number) => void): void;
  /** Local display preferences (featured timer, compact list…); never sent to ProPresenter. */
  savePrefs(patch: Partial<Preferences>): void;
  setLocked(locked: boolean): void;
  /** Switch between the supported languages (saves and reloads). */
  toggleLanguage(): void;
}

export function createActions(service: ProPresenterService, store: AppStore): Actions {
  const guard =
    <A extends unknown[]>(label: string, fn: (...args: A) => Promise<void>) =>
    async (...args: A): Promise<boolean> => {
      if (store.get().locked) {
        toast(t.lock.refused, "warn");
        return false;
      }
      try {
        await fn(...args);
        return true;
      } catch (err) {
        toast(t.actions.failed(label, err instanceof Error ? err.message : String(err)), "error");
        return false;
      }
    };
  return {
    triggerMessage: guard(t.actions.showMessage, (u: string, tokens: Record<string, string>) => service.triggerMessage(u, tokens)),
    clearMessage: guard(t.actions.hideMessage, (u: string) => service.clearMessage(u)),
    clearAllMessages: guard(t.actions.hideAll, () => service.clearAllMessages()),
    setStageMessage: guard(t.actions.stageMessage, (text: string) => service.setStageMessage(text)),
    clearStageMessage: guard(t.actions.clearStageMessage, () => service.clearStageMessage()),
    timer: guard(t.actions.timer, (u: string, op: TimerOperation) => service.timer(u, op)),
    updateTimer: guard(t.actions.updateTimer, (u: string, e: TimerEdit) => service.updateTimer(u, e)),
    setStageLayout: guard(t.actions.stageLayout, (screen: string, layout: string) => service.setStageLayout(screen, layout)),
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
