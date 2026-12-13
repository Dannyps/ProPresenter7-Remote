import { t } from "../../i18n";
import type { Timer, TimerEdit, TimerKind, TimerReading } from "../../domain/models";
import {
  countdownEndsAt,
  countsDown,
  formatDuration,
  formatDurationInput,
  formatTimeOfDay,
  parseDurationInput,
  parseTimeOfDay,
  timerLevel,
  timerValueAt,
} from "../../domain/time";
import { selectFeaturedTimer } from "../../state/app-state";
import type { UiContext } from "../context";
import { button, formatClock, h, panel, replace } from "../dom";

/** Text and level for a timer at `now`. */
export function timerView(ctx: UiContext, timer: Timer | undefined, reading: TimerReading | undefined, now: number) {
  if (!reading) return { text: "--:--", level: "idle" as const, value: 0 };
  const value = timerValueAt(reading, timer, now);
  const text = formatDuration(value, { roundUp: countsDown(timer) });
  return { text, level: timerLevel(value, reading.running, timer, ctx.store.get().prefs), value };
}

/** Start/pause and reset for one timer. */
function runButtons(ctx: UiContext, uuid: string, running: boolean, compact: boolean): HTMLElement[] {
  const toggle = () => void ctx.actions.timer(uuid, running ? "stop" : "start");
  const reset = () => void ctx.actions.timer(uuid, "reset");
  return compact
    ? [
        button(running ? "⏸" : "▶", toggle, { class: "btn icon", title: running ? t.timers.pause : t.timers.start }),
        button("↺", reset, { class: "btn icon", title: t.timers.reset }),
      ]
    : [
        button(running ? t.timers.pause : t.timers.start, toggle, { class: running ? "btn" : "btn primary" }),
        button(t.timers.reset, reset, { class: "btn" }),
      ];
}

/**
 * The featured timer, large. In the operator view it has start/pause/reset;
 * in the stage view it's display-only and huge.
 */
export function featuredTimer(ctx: UiContext, variant: "operator" | "stage"): HTMLElement {
  const { store } = ctx;
  const name = h("div", { class: "ft-name" });
  const value = h("div", { class: "ft-value" });
  const meta = h("div", { class: "ft-meta" });
  const controls = h("div", { class: "ft-controls" });
  const root = h("div", { class: `featured-timer ft-${variant}`, attrs: { "aria-live": "off" } }, name, value, meta);
  if (variant === "operator") root.append(controls);

  let current = selectFeaturedTimer(store.get());

  ctx.scope.add(
    store.select(
      (s) => selectFeaturedTimer(s),
      (f) => {
        current = f;
        name.textContent = f ? f.timer.id.name : t.timers.noTimerNamed(store.get().prefs.featuredTimer);
        replace(controls, f ? runButtons(ctx, f.timer.id.uuid, f.reading?.running ?? false, false) : null);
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
      ends !== null
        ? v.value >= 0
          ? t.timers.ends(formatClock(ends, false))
          : t.timers.overSince(formatClock(ends, false))
        : current?.reading?.running === false
          ? t.timers.paused
          : "";
  });
  return root;
}

/**
 * Form for changing a timer: name, type, and its length / target time /
 * start and end, plus whether it may overrun. Calls onDone after saving or cancelling.
 */
function timerEditor(ctx: UiContext, timer: Timer, onDone: () => void): HTMLElement {
  const s = t.timers.edit;
  const name = h("input", { type: "text", value: timer.id.name, autocomplete: "off" });
  const kind = h(
    "select",
    null,
    (["countdown", "countdownToTime", "elapsed"] as const).map((k) =>
      h("option", { value: k, selected: k === timer.kind }, t.timers.kinds[k]),
    ),
  );
  const duration = h("input", { type: "text", value: formatDurationInput(timer.durationSec ?? 5 * 60), placeholder: "5:00" });
  const target = h("input", { type: "time", value: formatTimeOfDay(timer.targetTimeSec ?? defaultTarget()) });
  const start = h("input", { type: "text", value: formatDurationInput(timer.elapsedStartSec ?? 0), placeholder: "0:00" });
  const end = h("input", {
    type: "text",
    value: timer.elapsedEndSec != null ? formatDurationInput(timer.elapsedEndSec) : "",
    placeholder: s.noEnd,
  });
  const overrun = h("input", { type: "checkbox", checked: timer.allowsOverrun });
  const error = h("p", { class: "form-error", attrs: { role: "alert" } });

  const nudge = (deltaSec: number) => {
    const cur = parseDurationInput(duration.value) ?? timer.durationSec ?? 0;
    duration.value = formatDurationInput(Math.max(0, cur + deltaSec));
  };
  const field = (label: string, input: HTMLElement, ...extra: (HTMLElement | null)[]) =>
    h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, ...extra);

  const countdownFields = h(
    "div",
    { class: "row" },
    field(s.duration, duration, h("small", { class: "muted" }, s.durationHint)),
    button("−1 min", () => nudge(-60), { class: "btn" }),
    button("+1 min", () => nudge(60), { class: "btn" }),
  );
  const targetFields = field(s.target, target);
  const elapsedFields = h("div", { class: "row" }, field(s.start, start), field(s.end, end));
  const showKind = () => {
    const k = kind.value as TimerKind;
    countdownFields.hidden = k !== "countdown";
    targetFields.hidden = k !== "countdownToTime";
    elapsedFields.hidden = k !== "elapsed";
  };
  kind.addEventListener("change", showKind);
  showKind();

  const read = (): TimerEdit | string => {
    const base = { name: name.value.trim() || timer.id.name, allowsOverrun: overrun.checked };
    switch (kind.value as TimerKind) {
      case "countdown": {
        const sec = parseDurationInput(duration.value);
        return sec === null ? s.badDuration : { ...base, kind: "countdown", durationSec: sec };
      }
      case "countdownToTime": {
        const sec = parseTimeOfDay(target.value);
        return sec === null ? s.badTime : { ...base, kind: "countdownToTime", targetTimeSec: sec };
      }
      default: {
        const from = parseDurationInput(start.value || "0");
        const to = end.value.trim() ? parseDurationInput(end.value) : null;
        if (from === null || (end.value.trim() && to === null)) return s.badDuration;
        return { ...base, kind: "elapsed", startSec: from, endSec: to };
      }
    }
  };

  const save = async () => {
    const edit = read();
    if (typeof edit === "string") {
      error.textContent = edit;
      return;
    }
    error.textContent = "";
    if (await ctx.actions.updateTimer(timer.id.uuid, edit)) onDone();
  };

  const form = h(
    "form",
    { class: "timer-editor stack" },
    h("div", { class: "label" }, s.title(timer.id.name)),
    h("div", { class: "row" }, field(s.name, name), field(s.kind, kind)),
    countdownFields,
    targetFields,
    elapsedFields,
    h("label", { class: "toggle" }, overrun, s.overrun),
    error,
    h(
      "div",
      { class: "row end" },
      button(s.cancel, onDone, { class: "btn" }),
      h("button", { type: "submit", class: "btn primary" }, s.save),
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void save();
  });
  return form;
}

/** Half an hour from now, rounded to five minutes: a sensible default target. */
function defaultTarget(): number {
  const d = new Date(Date.now() + 30 * 60_000);
  return Math.round((d.getHours() * 3600 + d.getMinutes() * 60) / 300) * 300;
}

/** All timers with live values, start/pause/reset and ✎ to edit. ★ picks the featured one. */
export function timersPanel(ctx: UiContext): HTMLElement {
  const { store } = ctx;
  const list = h("ul", { class: "timers" });
  const editorBox = h("div", { class: "timer-editor-box" });
  let rows: { timer: Timer; value: HTMLElement; li: HTMLElement }[] = [];
  let editing: string | null = null;

  const closeEditor = () => {
    editing = null;
    editorBox.replaceChildren();
    for (const r of rows) r.li.classList.remove("editing");
  };
  const openEditor = (timer: Timer) => {
    if (editing === timer.id.uuid) return closeEditor();
    editing = timer.id.uuid;
    editorBox.replaceChildren(timerEditor(ctx, timer, closeEditor));
    for (const r of rows) r.li.classList.toggle("editing", r.timer.id.uuid === editing);
    editorBox.querySelector("input")?.focus();
  };

  ctx.scope.add(
    store.select(
      (s) => [s.timers, s.prefs.featuredTimer, ...s.timers.map((t) => s.timerReadings[t.id.uuid]?.running)] as const,
      () => {
        const s = store.get();
        const featured = selectFeaturedTimer(s)?.timer.id.uuid;
        rows = [];
        // The editor lives outside the list, so re-rendering rows (every start/stop) doesn't lose what's typed.
        if (editing && !s.timers.some((tm) => tm.id.uuid === editing)) closeEditor();
        if (!s.timers.length) {
          replace(list, h("li", { class: "empty-note" }, t.timers.none));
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
              { class: { timer: true, running, editing: uuid === editing } },
              button(uuid === featured ? "★" : "☆", () => ctx.savePrefs({ featuredTimer: timer.id.name }), {
                class: `btn icon star${uuid === featured ? " on" : ""}`,
                title: t.timers.feature,
              }),
              h("span", { class: "t-name" }, timer.id.name, h("small", { class: "muted" }, t.timers.kinds[timer.kind])),
              value,
              h(
                "span",
                { class: "t-actions" },
                ...runButtons(ctx, uuid, running, true),
                timer.kind === "unknown"
                  ? null
                  : button("✎", () => openEditor(timer), { class: "btn icon", title: t.timers.edit.button }),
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

  return panel("timers", t.timers.panel, h("div", null, featuredTimer(ctx, "operator"), list, editorBox));
}
