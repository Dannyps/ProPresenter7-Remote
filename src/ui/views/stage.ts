import { t } from "../../i18n";
import { selectLiveSlide, serverNow } from "../../state/app-state";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { formatClock, h } from "../dom";
import { featuredTimer } from "../components/timers";

/**
 * Confidence monitor: big current text, next text, featured timer, clock and
 * the stage message. Display only. Double-click (or F) toggles fullscreen.
 */
export function stageView(ctx: UiContext, operatorUrl: string): HTMLElement {
  const { store } = ctx;
  const current = h("div", { class: "sv-current" });
  const next = h("div", { class: "sv-next" });
  const clock = h("time", { class: "sv-clock" });
  const message = h("div", { class: "sv-message", hidden: true });
  const offline = h("div", { class: "sv-offline", hidden: true }, t.stage.offline);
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
    store.select(
      (s) => s.connection.status,
      (st) => (offline.hidden = st === "connected" || st === "connecting"),
    ),
  );
  ctx.onTick((now) => (clock.textContent = formatClock(serverNow(store.get(), now))));

  const root = h(
    "div",
    { class: "app stage-view" },
    h("div", { class: "sv-top" }, featuredTimer(ctx, "stage"), group, clock),
    message,
    h("div", { class: "sv-main" }, current),
    h("div", { class: "sv-bottom" }, h("span", { class: "label" }, t.stage.next), next),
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
