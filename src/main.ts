/**
 * Composition root: the only module that knows which ProPresenterService
 * implementation is in use. Everything else talks to the domain contract.
 */
import "./ui/styles/main.css";
import { apiBase, loadConfig, modeUrl, saveConfig, type Config } from "./config";
import type { ProPresenterService } from "./domain/service";
import { currentLanguage, resolveLanguage, setLanguage, t } from "./i18n";
import { LogStore } from "./lib/log-store";
import { TrafficLog } from "./lib/traffic-log";
import { Pro7HttpService } from "./services/pro7-http";
import { bindService, createAppStore } from "./state/app-state";
import { createActions, createTicker, type UiContext } from "./ui/context";
import { Scope } from "./ui/dom";
import type { HeaderLinks } from "./ui/components/header";
import { operatorView } from "./ui/views/operator";
import { settingsView } from "./ui/views/settings";
import { stageView } from "./ui/views/stage";

const logStore = new LogStore();
/** Everything exchanged with a ProPresenter on the network is kept, for improving the mock offline. */
const trafficLog = new TrafficLog(logStore);

async function createService(config: Config): Promise<ProPresenterService | null> {
  if (config.service === "demo") {
    // Loaded on demand so the demo costs nothing for real use.
    const { createDemoService } = await import("../mock/demo");
    return createDemoService();
  }
  const base = apiBase(config);
  return base === null ? null : new Pro7HttpService({ baseUrl: base, fetch: trafficLog.wrap((input, init) => fetch(input, init)) });
}

function applyTheme(theme: Config["theme"]) {
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function linkFor(cfg: Config, mode: "operator" | "stage"): string {
  const q = new URLSearchParams();
  if (cfg.service === "demo") q.set("demo", "1");
  else if (cfg.sameOrigin) q.set("proxy", "1");
  else {
    q.set("host", cfg.host);
    q.set("port", String(cfg.port));
  }
  if (cfg.prefs.featuredTimer) q.set("timer", cfg.prefs.featuredTimer);
  if (cfg.lang !== "auto") q.set("lang", cfg.lang);
  if (mode === "stage") q.set("mode", "stage");
  return `${location.origin}${location.pathname}?${q}`;
}

async function main() {
  const root = document.getElementById("app")!;
  const config = loadConfig(location.search);
  // Before anything renders: every view reads its text from `t`.
  setLanguage(resolveLanguage(config.lang, navigator.languages ?? [navigator.language]));
  applyTheme(config.theme);

  const service = await createService(config);
  const mode = service ? config.mode : "settings";
  const store = createAppStore(config.prefs, config.locked);
  const scope = new Scope();
  const noService = (): never => {
    throw new Error(t.banner.title);
  };

  if (service) {
    scope.add(bindService(store, service), () => service.disconnect());
    if (config.service !== "demo") scope.add(service.on("connection", (state) => trafficLog.note("connection", state)));
    service.connect();
  }

  const ctx: UiContext = {
    store,
    scope,
    actions: service ? createActions(service, store) : createActions(new Proxy({}, { get: () => noService }) as ProPresenterService, store),
    slideImage: (...args) => (service ? service.slideImage(...args) : Promise.reject(new Error("offline"))),
    onTick: createTicker(scope),
    savePrefs(patch) {
      store.set((s) => ({ prefs: { ...s.prefs, ...patch } }));
      config.prefs = store.get().prefs;
      saveConfig(config);
    },
    setLocked(locked) {
      store.set({ locked });
      config.locked = locked;
      saveConfig(config);
    },
    toggleLanguage() {
      config.lang = currentLanguage() === "pt-PT" ? "en" : "pt-PT";
      saveConfig(config);
      // A ?lang= in the URL would override the saved choice, so update it too.
      const url = new URL(location.href);
      if (url.searchParams.has("lang")) url.searchParams.set("lang", config.lang);
      location.href = url.toString();
    },
  };

  const links: HeaderLinks = {
    operator: modeUrl("operator"),
    stage: modeUrl("stage"),
    settings: modeUrl("settings"),
    current: mode,
  };

  let view: HTMLElement;
  if (mode === "stage") {
    document.title = t.docTitle.stage;
    view = stageView(ctx, links.operator, { layout: config.stageLayout, center: config.stageCenter });
  } else if (mode === "settings") {
    document.title = t.docTitle.settings;
    view = settingsView(ctx, links, {
      config,
      firstRun: !service,
      linkFor,
      save(next) {
        saveConfig(next);
        // Drop connection params from the URL so the saved settings apply.
        location.href = location.pathname;
      },
      async test(candidate) {
        const s = await createService(candidate);
        if (!s) throw new Error(t.settings.enterHost);
        return s.fetchInfo();
      },
      log: {
        async size() {
          await trafficLog.flush();
          return logStore.size();
        },
        async export() {
          await trafficLog.flush();
          return logStore.export();
        },
        clear: () => logStore.clear(),
      },
    });
  } else {
    document.title = t.docTitle.operator;
    view = operatorView(ctx, links);
  }
  root.replaceChildren(view);
  // Phones may discard a hidden page without further notice.
  document.addEventListener("visibilitychange", () => void trafficLog.flush());
  window.addEventListener("pagehide", () => {
    scope.dispose();
    void trafficLog.flush();
  });
}

void main();
