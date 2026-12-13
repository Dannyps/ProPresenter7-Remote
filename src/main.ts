/**
 * Composition root: the only module that knows which ProPresenterService
 * implementation is in use. Everything else talks to the domain contract.
 */
import "./ui/styles/main.css";
import { apiBase, loadConfig, modeUrl, saveConfig, type Config } from "./config";
import type { ProPresenterService } from "./domain/service";
import { Pro7HttpService } from "./services/pro7-http";
import { bindService, createAppStore } from "./state/app-state";
import { createActions, createTicker, type UiContext } from "./ui/context";
import { Scope } from "./ui/dom";
import type { HeaderLinks } from "./ui/components/header";
import { operatorView } from "./ui/views/operator";
import { settingsView } from "./ui/views/settings";
import { stageView } from "./ui/views/stage";

async function createService(config: Config): Promise<ProPresenterService | null> {
  if (config.service === "demo") {
    // Loaded on demand so the demo costs nothing for real use.
    const { createDemoService } = await import("../mock/demo");
    return createDemoService();
  }
  const base = apiBase(config);
  return base === null ? null : new Pro7HttpService({ baseUrl: base });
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
  if (mode === "stage") q.set("mode", "stage");
  return `${location.origin}${location.pathname}?${q}`;
}

async function main() {
  const root = document.getElementById("app")!;
  const config = loadConfig(location.search);
  applyTheme(config.theme);

  const service = await createService(config);
  const mode = service ? config.mode : "settings";
  const store = createAppStore(config.prefs, config.locked);
  const scope = new Scope();
  const noService = (): never => {
    throw new Error("No ProPresenter configured");
  };

  if (service) {
    scope.add(bindService(store, service), () => service.disconnect());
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
  };

  const links: HeaderLinks = {
    operator: modeUrl("operator"),
    stage: modeUrl("stage"),
    settings: modeUrl("settings"),
    current: mode,
  };

  let view: HTMLElement;
  if (mode === "stage") {
    document.title = "Stage · PP Remote";
    view = stageView(ctx, links.operator);
  } else if (mode === "settings") {
    document.title = "Settings · PP Remote";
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
        if (!s) throw new Error("Enter the host first");
        return s.fetchInfo();
      },
    });
  } else {
    view = operatorView(ctx, links);
  }
  root.replaceChildren(view);
  window.addEventListener("pagehide", () => scope.dispose());
}

void main();
