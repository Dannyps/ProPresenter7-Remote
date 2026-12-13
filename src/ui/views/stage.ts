import { t } from "../../i18n";
import { foldName, selectLiveSlide, selectStageLayout, serverNow } from "../../state/app-state";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { formatClock, h } from "../dom";
import { featuredTimer } from "../components/timers";
import { louvorLayout } from "../stage-layouts/louvor";

export interface StageOptions {
  /**
   * "auto": mirror the layout ProPresenter's stage screen shows, where it has
   * been rebuilt here, else the generic view. "generic", or a layout's name,
   * to pin one.
   */
  layout: string;
  /** Override Louvor's centre clock ("Check Sound" timer): "video" (video countdown) or a timer name. */
  center: string;
}

/** ProPresenter stage layouts rebuilt in this app, by folded layout name. */
const TEMPLATES: Record<string, (ctx: UiContext, opts: StageOptions) => HTMLElement> = {
  louvor: (ctx, opts) => louvorLayout(ctx, { center: opts.center }),
};

/**
 * The stage display. Shows a rebuilt ProPresenter stage layout when there is
 * one for the layout in use (see TEMPLATES), else the generic confidence
 * monitor. Display only. Double-click (or F) toggles fullscreen.
 */
export function stageView(ctx: UiContext, operatorUrl: string, opts: StageOptions): HTMLElement {
  const { store } = ctx;
  const generic = genericStage(ctx);
  // Built once and shown or hidden, so switching layouts costs nothing.
  const templates = new Map(Object.entries(TEMPLATES).map(([key, build]) => [key, build(ctx, opts)]));
  const offline = h("div", { class: "sv-offline", hidden: true }, t.stage.offline);

  const pinned = foldName(opts.layout || "auto");
  ctx.scope.add(
    store.select(
      (s) => (pinned === "auto" ? foldName(selectStageLayout(s)?.name ?? "") : pinned),
      (key) => {
        const active = templates.get(key);
        generic.hidden = !!active;
        for (const [k, el] of templates) el.hidden = k !== key;
      },
    ),
    store.select(
      (s) => s.connection.status,
      (st) => (offline.hidden = st === "connected" || st === "connecting"),
    ),
  );

  const root = h(
    "div",
    { class: "stage-host" },
    generic,
    ...templates.values(),
    offline,
    h("a", { class: "sv-exit", href: operatorUrl, title: t.stage.back }, "×"),
  );

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.requestFullscreen?.().catch(() => {});
  };
  root.addEventListener("dblclick", toggleFullscreen);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "f" || e.key === "F") toggleFullscreen();
  };
  window.addEventListener("keydown", onKey);
  ctx.scope.add(() => window.removeEventListener("keydown", onKey), keepAwake());
  return root;
}

/** Big current text, next text, featured timer, clock and the stage message. */
function genericStage(ctx: UiContext): HTMLElement {
  const { store } = ctx;
  const current = h("div", { class: "sv-current" });
  const next = h("div", { class: "sv-next" });
  const clock = h("time", { class: "sv-clock" });
  const message = h("div", { class: "sv-message", hidden: true });
  const group = h("div", { class: "sv-group" });

  ctx.scope.add(
    store.select(
      (s) => {
        const live = selectLiveSlide(s);
        const cleared = s.layers.slide === false;
        return [
          cleared ? "" : (s.slideStatus.current?.text ?? live?.slide.text ?? ""),
          s.slideStatus.next?.text ?? "",
          live?.group.name ?? "",
        ] as const;
      },
      ([cur, nxt, groupName]) => {
        current.textContent = cur;
        // Shrink long slides so they still fit.
        current.dataset.size = cur.length > 160 ? "s" : cur.length > 80 ? "m" : "l";
        next.textContent = nxt;
        next.hidden = !nxt;
        group.textContent = groupName;
      },
      shallowEqual,
    ),
    store.select(
      (s) => s.stageMessage,
      (m) => {
        message.textContent = m;
        message.hidden = !m;
      },
    ),
  );
  ctx.onTick((now) => (clock.textContent = formatClock(serverNow(store.get(), now))));

  return h(
    "div",
    { class: "app stage-view" },
    h("div", { class: "sv-top" }, featuredTimer(ctx, "stage"), group, clock),
    message,
    h("div", { class: "sv-main" }, current),
    h("div", { class: "sv-bottom" }, h("span", { class: "label" }, t.stage.next), next),
  );
}

/** Keep the screen on while the stage view is open (where supported). */
function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let disposed = false;
  const request = async () => {
    try {
      if (!disposed && document.visibilityState === "visible" && "wakeLock" in navigator) {
        lock = await navigator.wakeLock.request("screen");
      }
    } catch {
      /* not allowed; fine */
    }
  };
  void request();
  const onVisible = () => void request();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", onVisible);
    void lock?.release().catch(() => {});
  };
}
