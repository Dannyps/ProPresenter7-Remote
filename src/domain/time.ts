import type { Timer, TimerReading } from "./models";

/**
 * Parse a ProPresenter timer string such as "00:05:00", "-00:01:30",
 * "01:02:03.50" or "4:05" into signed milliseconds. Returns null when the
 * string is not a time.
 */
export function parseClockString(value: string): number | null {
  const m = /^\s*([-+])?\s*(\d+(?::\d+){0,2})(?:[.,](\d+))?\s*$/.exec(value);
  if (!m) return null;
  const [, sign, hms = "", frac] = m;
  const parts = hms.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [h = 0, min = 0, s = 0] = parts;
  let ms = ((h * 60 + min) * 60 + s) * 1000;
  if (frac) ms += Math.round(Number(`0.${frac}`) * 1000);
  return sign === "-" ? -ms : ms;
}

/**
 * Format signed milliseconds as h:mm:ss or m:ss. By default rounds away from
 * zero, the way a countdown should read: 4.2s left shows 0:05 and overrun shows
 * -0:01 as soon as it starts. Pass roundUp: false for count-up timers.
 */
export function formatDuration(ms: number, opts: { alwaysHours?: boolean; roundUp?: boolean } = {}): string {
  const negative = ms < 0;
  const abs = Math.abs(ms) / 1000;
  const totalSec = opts.roundUp === false ? Math.floor(abs) : Math.ceil(abs);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const ss = String(s).padStart(2, "0");
  const body = h > 0 || opts.alwaysHours ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  return negative ? `-${body}` : body;
}

/** Whether a timer counts down (towards zero) or up. */
export function countsDown(timer: Pick<Timer, "kind"> | undefined): boolean {
  return timer?.kind !== "elapsed";
}

/**
 * The timer's value at local time `now`, extrapolated from the last reading
 * so displays tick smoothly between updates from ProPresenter.
 */
export function timerValueAt(reading: TimerReading, timer: Timer | undefined, now: number): number {
  if (!reading.running) return reading.ms;
  const delta = Math.max(0, now - reading.at);
  if (!countsDown(timer)) return reading.ms + delta;
  const value = reading.ms - delta;
  if (timer && !timer.allowsOverrun && value < 0) return 0;
  return value;
}

export type TimerLevel = "idle" | "normal" | "warn" | "danger" | "overrun";

export interface TimerThresholds {
  warnSec: number;
  dangerSec: number;
}

/** Classify a countdown value for colouring. Elapsed timers are always "normal". */
export function timerLevel(
  valueMs: number,
  running: boolean,
  timer: Timer | undefined,
  thresholds: TimerThresholds,
): TimerLevel {
  if (!countsDown(timer)) return running ? "normal" : "idle";
  if (valueMs < 0 || (valueMs === 0 && running)) return "overrun";
  if (!running) return "idle";
  if (valueMs <= thresholds.dangerSec * 1000) return "danger";
  if (valueMs <= thresholds.warnSec * 1000) return "warn";
  return "normal";
}

/** For a running countdown, the local wall-clock time at which it reaches zero. */
export function countdownEndsAt(reading: TimerReading, timer: Timer | undefined): number | null {
  if (!countsDown(timer) || !reading.running) return null;
  return reading.at + reading.ms;
}

/**
 * Read a duration typed by a person, in seconds: "5" (minutes), "4:30"
 * (minutes:seconds) or "1:05:00" (hours:minutes:seconds). Null if it isn't one.
 */
export function parseDurationInput(value: string): number | null {
  const v = value.trim();
  if (/^\d+([.,]\d+)?$/.test(v)) return Math.round(Number(v.replace(",", ".")) * 60);
  const m = /^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/.exec(v);
  if (!m) return null;
  const [, a = "0", b = "0", c] = m;
  return c === undefined ? Number(a) * 60 + Number(b) : (Number(a) * 60 + Number(b)) * 60 + Number(c);
}

/** Seconds as the edit form shows them: "m:ss", or "h:mm:ss" from an hour up. */
export function formatDurationInput(sec: number): string {
  return formatDuration(Math.max(0, Math.round(sec)) * 1000, { roundUp: false });
}

/** "HH:MM" (as <input type="time"> gives it) to seconds after midnight. */
export function parseTimeOfDay(value: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null;
}

/** Seconds after midnight to "HH:MM" for <input type="time">. */
export function formatTimeOfDay(sec: number): string {
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}`;
}
