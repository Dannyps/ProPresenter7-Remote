/**
 * UI language. Chosen once at startup (setLanguage) before any view is built;
 * changing it saves the setting and reloads the page.
 *
 * Use the live binding `t`: `t.timers.start`, `t.timers.ends(time)`.
 */
import { en, type Messages } from "./en";
import { ptPT } from "./pt-PT";

export const LANGUAGES = ["en", "pt-PT"] as const;
export type Lang = (typeof LANGUAGES)[number];
export type LangSetting = "auto" | Lang;
export type { Messages };

const DICTIONARIES: Record<Lang, Messages> = { en, "pt-PT": ptPT };

export let t: Messages = en;
let current: Lang = "en";

/** Pick a language: an explicit setting wins, else the browser's preferences. */
export function resolveLanguage(setting: LangSetting, preferred: readonly string[]): Lang {
  if (setting !== "auto") return setting;
  for (const tag of preferred) {
    const lower = tag.toLowerCase();
    if (lower.startsWith("pt")) return "pt-PT";
    if (lower.startsWith("en")) return "en";
  }
  return "en";
}

/** Accept the forms people type in URLs: pt, pt-pt, PT_PT, en-GB, auto. */
export function parseLangSetting(value: string | null | undefined): LangSetting | undefined {
  if (!value) return undefined;
  const v = value.toLowerCase().replace("_", "-");
  if (v === "auto") return "auto";
  if (v.startsWith("pt")) return "pt-PT";
  if (v.startsWith("en")) return "en";
  return undefined;
}

export function setLanguage(lang: Lang): void {
  current = lang;
  t = DICTIONARIES[lang];
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function currentLanguage(): Lang {
  return current;
}

/**
 * Locale for dates and times. Portuguese always formats as pt-PT; English
 * keeps the browser's own English variant (en-US, en-GB…) when it has one.
 */
export function locale(): string {
  if (current === "pt-PT") return "pt-PT";
  const nav = typeof navigator !== "undefined" ? navigator.language : "";
  return nav.toLowerCase().startsWith("en") ? nav : "en-GB";
}
