/**
 * The "Louvor" stage layout from ProPresenter, rebuilt with live data.
 *
 * ProPresenter's API offers no render of a stage screen and no layout
 * geometry, so the frames below were measured from the layout's thumbnail
 * (GET /v1/stage/layout/{id}/thumbnail, 1280×720). The canvas is laid out at
 * that size and scaled to fit, so positions match the real screen at any
 * window size. If the layout changes in ProPresenter, update FRAMES.
 */
import { selectLiveSlide, selectTimerByName, serverNow } from "../../state/app-state";
import { shallowEqual } from "../../state/store";
import { formatDuration, timerValueAt } from "../../domain/time";
import type { UiContext } from "../context";
import { h } from "../dom";
import { fitText, scaledCanvas } from "./canvas";

export interface LouvorOptions {
  /**
   * Override what the big centre clock shows: "video" for ProPresenter's
   * video countdown (time left on the playing media), or a timer's name.
   * Empty: the layout's own choice, the "Check Sound" timer.
   */
  center?: string;
}

/** Frame rectangles in canvas pixels: [left, top, width, height]. */
const FRAMES = {
  current: [22, 22, 1250, 308],
  divider: [8, 329, 1264, 3],
  next: [22, 346, 1250, 178],
  leftLabel: [22, 590, 290, 30],
  left: [22, 612, 288, 106],
  centerLabel: [507, 590, 259, 32],
  center: [253, 622, 767, 96],
  rightLabel: [1027, 590, 233, 30],
  right: [1027, 622, 233, 84],
} as const;

/**
 * Timer frames show only while their timer runs: a frame setting the API
 * doesn't expose, so it is copied here by hand.
 */
const LEFT_TIMER = "Início de Reunião";
/** The layout labels this frame "Clean Stage", but it shows this timer. */
const CENTER_TIMER = "Check Sound";

export function louvorLayout(ctx: UiContext, opts: LouvorOptions): HTMLElement {
  const { store } = ctx;
  const frame = (name: keyof typeof FRAMES, ...children: Node[]) => {
    const [left, top, width, height] = FRAMES[name];
    return h(
      "div",
      { class: `sl-frame sl-${name}`, style: { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` } },
      ...children,
    );
  };

  const current = h("div", { class: "sl-text" });
  const next = h("div", { class: "sl-text" });
  const leftValue = h("span");
  const leftLabel = h("span", null, "INÍCIO DA REUNIÃO");
  const centerValue = h("span");
  const clock = h("span");
  const centerLabel = h("span", null, "Clean Stage");

  const { root, canvas } = scaledCanvas(
    "sl-louvor",
    1280,
    720,
    frame("current", current),
    frame("divider"),
    frame("next", next),
    frame("leftLabel", leftLabel),
    frame("left", leftValue),
    frame("centerLabel", centerLabel),
    frame("center", centerValue),
    frame("rightLabel", h("span", null, "HORA ATUAL")),
    frame("right", clock),
  );

  // Slide text: shrink to fit the frame, as ProPresenter does.
  ctx.scope.add(
    store.select(
      (s) => {
        const cleared = s.layers.slide === false;
        return [
          cleared ? "" : (s.slideStatus.current?.text ?? selectLiveSlide(s)?.slide.text ?? ""),
          cleared ? "" : (s.slideStatus.next?.text ?? ""),
        ] as const;
      },
      ([cur, nxt]) => {
        current.textContent = cur;
        next.textContent = nxt;
        fitText(current, 150, 24);
        fitText(next, 100, 20);
      },
      shallowEqual,
    ),
  );
  // Refit once the canvas is shown or web fonts arrive: sizes measured while hidden are zero.
  const refit = () => {
    fitText(current, 150, 24);
    fitText(next, 100, 20);
  };
  new ResizeObserver(refit).observe(canvas);
  void document.fonts?.ready.then(refit);

  const centerSource = opts.center?.trim() || CENTER_TIMER;
  const useVideo = centerSource.toLowerCase() === "video";

  ctx.onTick((now) => {
    const s = store.get();
    showTimer(s, LEFT_TIMER, now, leftValue, leftLabel);
    if (useVideo) {
      const v = s.videoCountdown;
      // ProPresenter sends this every second; count down smoothly in between.
      centerValue.textContent = hms(v ? Math.max(0, v.ms - Math.max(0, now - v.at)) : 0);
    } else {
      showTimer(s, centerSource, now, centerValue, centerLabel);
    }
    const d = new Date(serverNow(s, now));
    clock.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });

  return root;
}

/** Write a timer's value; hide it and its label while the timer is stopped. */
function showTimer(
  s: Parameters<typeof selectTimerByName>[0],
  name: string,
  now: number,
  value: HTMLElement,
  label: HTMLElement,
): void {
  value.textContent = timerText(s, name, now);
  const running = !!selectTimerByName(s, name)?.reading?.running;
  value.style.visibility = label.style.visibility = running ? "" : "hidden";
}

function timerText(s: Parameters<typeof selectTimerByName>[0], name: string, now: number): string {
  const found = selectTimerByName(s, name);
  if (!found?.reading) return "--:--:--";
  return hms(timerValueAt(found.reading, found.timer, now));
}

/** ProPresenter's stage timer format: HH:MM:SS, with a minus sign when overrunning. */
function hms(ms: number): string {
  const text = formatDuration(ms, { alwaysHours: true });
  return text.replace(/^(-?)(\d):/, "$10$2:");
}

const pad = (n: number) => String(n).padStart(2, "0");
