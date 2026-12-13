/**
 * Where to find ProPresenter and how this screen should behave. Saved in
 * localStorage; any field can be overridden with URL parameters so a
 * bookmarked link fully configures a screen, e.g.
 *   ?host=192.168.1.20&port=50001&mode=stage&timer=Pregação&lang=pt
 */
import { parseLangSetting, type LangSetting } from "./i18n";
import { DEFAULT_PREFS, type Preferences } from "./state/app-state";

export type Mode = "operator" | "stage" | "settings";
export type ServiceKind = "pro7-http" | "demo";
export type Theme = "dark" | "light" | "auto";

export interface Config {
  service: ServiceKind;
  host: string;
  port: number;
  /** Talk to the page's own origin (a reverse proxy forwards /v1 and /version). */
  sameOrigin: boolean;
  mode: Mode;
  theme: Theme;
  /** UI language; "auto" follows the browser. */
  lang: LangSetting;
  locked: boolean;
  /** Stage view: "auto" follows ProPresenter's stage layout; "generic" or a layout name pins one. */
  stageLayout: string;
  /** Override the Louvor layout's centre clock: "video" or a timer name; empty keeps the layout's own. */
  stageCenter: string;
  prefs: Preferences;
}

const KEY = "pp-remote:config";

export const DEFAULT_CONFIG: Config = {
  service: "pro7-http",
  host: "",
  port: 50001,
  sameOrigin: import.meta.env?.VITE_SAME_ORIGIN === "1",
  mode: "operator",
  theme: "dark",
  lang: "auto",
  locked: false,
  stageLayout: "auto",
  stageCenter: "",
  prefs: DEFAULT_PREFS,
};

export function loadConfig(search: string, storage: Pick<Storage, "getItem"> = localStorage): Config {
  let saved: Partial<Config> = {};
  try {
    saved = JSON.parse(storage.getItem(KEY) ?? "{}") as Partial<Config>;
  } catch {
    /* ignore corrupt config */
  }
  const cfg: Config = { ...DEFAULT_CONFIG, ...saved, prefs: { ...DEFAULT_PREFS, ...saved.prefs } };

  const q = new URLSearchParams(search);
  const str = (k: string) => q.get(k) ?? undefined;
  const num = (k: string) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
  const bool = (k: string) => (q.has(k) ? ["1", "true", "yes", ""].includes(q.get(k)!.toLowerCase()) : undefined);

  if (bool("demo")) cfg.service = "demo";
  if (str("service") === "demo" || str("service") === "pro7-http") cfg.service = str("service") as ServiceKind;
  if (str("host")) cfg.host = str("host")!;
  if (num("port")) cfg.port = num("port")!;
  if (bool("proxy") !== undefined) cfg.sameOrigin = bool("proxy")!;
  const mode = str("mode");
  if (mode === "operator" || mode === "stage" || mode === "settings") cfg.mode = mode;
  else cfg.mode = "operator";
  const theme = str("theme");
  if (theme === "dark" || theme === "light" || theme === "auto") cfg.theme = theme;
  const lang = parseLangSetting(str("lang"));
  if (lang) cfg.lang = lang;
  if (bool("locked") !== undefined) cfg.locked = bool("locked")!;
  if (str("timer")) cfg.prefs.featuredTimer = str("timer")!;
  if (str("layout")) cfg.stageLayout = str("layout")!;
  if (str("center")) cfg.stageCenter = str("center")!;
  if (num("warn") !== undefined) cfg.prefs.warnSec = num("warn")!;
  if (num("danger") !== undefined) cfg.prefs.dangerSec = num("danger")!;
  return cfg;
}

/** Persist everything except the per-URL mode. */
export function saveConfig(cfg: Config, storage: Pick<Storage, "setItem"> = localStorage): void {
  const { mode: _mode, ...rest } = cfg;
  storage.setItem(KEY, JSON.stringify(rest));
}

/** Base URL for the HTTP API, or null if the user hasn't said where ProPresenter is. */
export function apiBase(cfg: Config): string | null {
  if (cfg.sameOrigin) return "";
  if (!cfg.host.trim()) return null;
  const host = cfg.host.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const withPort = /:\d+$/.test(host) ? host : `${host}:${cfg.port}`;
  return `http://${withPort}`;
}

export function modeUrl(mode: Mode): string {
  const q = new URLSearchParams(location.search);
  if (mode === "operator") q.delete("mode");
  else q.set("mode", mode);
  const s = q.toString();
  return `${location.pathname}${s ? `?${s}` : ""}`;
}
