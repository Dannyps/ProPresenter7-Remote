import type { Timer, TimerReading } from "../../domain/models";
import { countdownEndsAt, countsDown, formatDuration, timerLevel, timerValueAt } from "../../domain/time";
import { selectFeaturedTimer } from "../../state/app-state";
import type { UiContext } from "../context";
import { button, formatClock, h, panel, replace } from "../dom";

const KIND_LABEL: Record<Timer["kind"], string> = {
  countdown: "Countdown",
  countdownToTime: "Countdown to time",
  elapsed: "Elapsed",
  unknown: "Timer",
};

/** Text and level for a timer at `now`. */
export function timerView(ctx: UiContext, timer: Timer | undefined, reading: TimerReading | undefined, now: number) {
  if (!reading) return { text: "--:--", level: "idle" as const, value: 0 };
  const value = timerValueAt(reading, timer, now);
  const text = formatDuration(value, { roundUp: countsDown(timer) });
  return { text, level: timerLevel(value, reading.running, timer, ctx.store.get().prefs), value };
}

/**
 * The featured timer, large. In the operator view it has controls; in the
 * stage view it's display-only and huge.
 */
export function featuredTimer(ctx: UiContext, variant: "operator" | "stage"): HTMLElement {
  const { store, actions } = ctx;
  const name = h("div", { class: "ft-name" });
  const value = h("div", { class: "ft-value" });
  const meta = h("div", { class: "ft-meta" });
  const controls = h("div", { class: "ft-controls" });
  const root = h("div", { class: `featured-timer ft-${variant}`, attrs: { "aria-live": "off" } }, name, value, meta);
  if (variant === "operator") root.append(controls);

  let current = selectFeaturedTimer(store.get());
  const renderControls = () => {
    if (!current) {
      controls.replaceChildren();
      return;
    }
    const uuid = current.timer.id.uuid;
    const running = current.reading?.running ?? false;
    replace(
      controls,
      button(running ? "Pause" : "Start", () => void actions.timer(uuid, running ? "stop" : "start"), {
        class: running ? "btn" : "btn primary",
      }),
      button("Reset", () => void actions.timer(uuid, "reset"), { class: "btn" }),
    );
  };

  ctx.scope.add(
    store.select(
      (s) => selectFeaturedTimer(s),
      (f) => {
        current = f;
        name.textContent = f ? f.timer.id.name : `No timer named “${store.get().prefs.featuredTimer}”`;
        renderControls();
      },
      (a, b) => a?.timer === b?.timer && a?.reading?.running === b?.reading?.running && a?.reading === b?.reading,
    ),
  );
  ctx.onTick((now) => {
    const v = timerView(ctx, current?.timer, current?.reading, now);
    value.textContent = v.text;
    root.dataset.level = v.level;
    const ends = current?.reading ? countdownEndsAt(current.reading, current.timer) : null;
    meta.textContent =
      ends !== null ? (v.value >= 0 ? `Ends ${formatClock(ends, false)}` : `Over since ${formatClock(ends, false)}`) : current?.reading?.running === false ? "Paused" : "";
  });
  return root;
}

/** All timers with live values and start/pause/reset. ★ picks the featured one. */
export function timersPanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const list = h("ul", { class: "timers" });
  let rows: { timer: Timer; value: HTMLElement; li: HTMLElement }[] = [];

  ctx.scope.add(
    store.select(
      (s) => [s.timers, s.prefs.featuredTimer, ...s.timers.map((t) => s.timerReadings[t.id.uuid]?.running)] as const,
      () => {
        const s = store.get();
        const featured = selectFeaturedTimer(s)?.timer.id.uuid;
        rows = [];
        if (!s.timers.length) {
          replace(list, h("li", { class: "empty-note" }, "No timers configured in ProPresenter."));
          return;
        }
        replace(
          list,
          s.timers.map((timer) => {
            const uuid = timer.id.uuid;
            const running = s.timerReadings[uuid]?.running ?? false;
            const value = h("span", { class: "t-value" });
            const li = h(
              "li",
              { class: { timer: true, running } },
              button(uuid === featured ? "★" : "☆", () => ctx.savePrefs({ featuredTimer: timer.id.name }), {
                class: `btn icon star${uuid === featured ? " on" : ""}`,
                title: "Show this timer large",
              }),
              h("span", { class: "t-name" }, timer.id.name, h("small", { class: "muted" }, KIND_LABEL[timer.kind])),
              value,
              h(
                "span",
                { class: "t-actions" },
                button(running ? "⏸" : "▶", () => void actions.timer(uuid, running ? "stop" : "start"), {
                  class: "btn icon",
                  title: running ? "Pause" : "Start",
                }),
                button("↺", () => void actions.timer(uuid, "reset"), { class: "btn icon", title: "Reset" }),
              ),
            );
            rows.push({ timer, value, li });
            return li;
          }),
        );
      },
      (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
    ),
  );
  ctx.onTick((now) => {
    const s = store.get();
    for (const r of rows) {
      const v = timerView(ctx, r.timer, s.timerReadings[r.timer.id.uuid], now);
      r.value.textContent = v.text;
      r.li.dataset.level = v.level;
    }
  });

  return panel("timers", "Timers", h("div", null, featuredTimer(ctx, "operator"), list));
}
