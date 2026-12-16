import type { Config } from "../../config";
import type { HostInfo } from "../../domain/models";
import { locale, t, type LangSetting } from "../../i18n";
import type { UiContext } from "../context";
import { button, h, replace } from "../dom";
import { header, type HeaderLinks } from "../components/header";

export interface SettingsDeps {
  config: Config;
  save(config: Config): void;
  test(config: Config): Promise<HostInfo>;
  /** Shareable URL that configures a screen with these settings. */
  linkFor(config: Config, mode: "operator" | "stage"): string;
  firstRun: boolean;
  /** The connection log kept in this browser. */
  log: { size(): Promise<number>; export(): Promise<Blob>; clear(): Promise<void> };
}

/** Where ProPresenter is, which timer to feature, thresholds, theme, language. */
export function settingsView(ctx: UiContext, links: HeaderLinks, deps: SettingsDeps): HTMLElement {
  const c = deps.config;
  const s = t.settings;
  const field = (label: string, input: HTMLElement, hint?: string) =>
    h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint ? h("small", { class: "muted" }, hint) : null);

  const service = h(
    "select",
    null,
    h("option", { value: "pro7-http", selected: c.service === "pro7-http" }, s.sourceNetwork),
    h("option", { value: "demo", selected: c.service === "demo" }, s.sourceDemo),
  );
  const host = h("input", { type: "text", value: c.host, placeholder: "192.168.1.20", autocomplete: "off", spellcheck: false });
  const port = h("input", { type: "number", value: String(c.port), min: "1", max: "65535" });
  const sameOrigin = h("input", { type: "checkbox", checked: c.sameOrigin });
  const timerName = h("input", { type: "text", value: c.prefs.featuredTimer, attrs: { list: "timer-names" } });
  const timerNames = h("datalist", { id: "timer-names" });
  const warn = h("input", { type: "number", value: String(c.prefs.warnSec / 60), min: "0", step: "0.5" });
  const danger = h("input", { type: "number", value: String(c.prefs.dangerSec / 60), min: "0", step: "0.5" });
  const theme = h(
    "select",
    null,
    ...(["dark", "light", "auto"] as const).map((v) => h("option", { value: v, selected: c.theme === v }, s.themes[v])),
  );
  const lang = h(
    "select",
    null,
    ...(["auto", "en", "pt-PT"] as const).map((v) =>
      // Language names are shown in their own language, so they're findable from either.
      h("option", { value: v, selected: c.lang === v, lang: v === "auto" ? "" : v }, s.languages[v]),
    ),
  );
  const result = h("div", { class: "test-result", attrs: { role: "status" } });
  const linkBox = h("div", { class: "links stack" });

  ctx.scope.add(
    ctx.store.select(
      (st) => st.timers,
      (timers) => replace(timerNames, timers.map((tm) => h("option", { value: tm.id.name }))),
    ),
  );

  const read = (): Config => ({
    ...c,
    service: service.value === "demo" ? "demo" : "pro7-http",
    host: host.value.trim(),
    port: Number(port.value) || 50001,
    sameOrigin: sameOrigin.checked,
    theme: theme.value as Config["theme"],
    lang: lang.value as LangSetting,
    prefs: {
      ...c.prefs,
      featuredTimer: timerName.value.trim(),
      warnSec: Math.max(0, Number(warn.value) * 60 || 0),
      dangerSec: Math.max(0, Number(danger.value) * 60 || 0),
    },
  });

  const syncDisabled = () => {
    const demo = service.value === "demo";
    host.disabled = demo || sameOrigin.checked;
    port.disabled = demo || sameOrigin.checked;
    sameOrigin.disabled = demo;
  };
  const renderLinks = () => {
    const cfg = read();
    replace(
      linkBox,
      (["operator", "stage"] as const).map((m) => {
        const url = deps.linkFor(cfg, m);
        const copy = button(s.copy, () => {
          void navigator.clipboard?.writeText(url).then(() => {
            copy.textContent = s.copied;
            setTimeout(() => (copy.textContent = s.copy), 1500);
          });
        });
        return h(
          "div",
          { class: "link-row" },
          h("span", { class: "field-label" }, m === "stage" ? s.linkStage : s.linkOperator),
          h("code", null, url),
          copy,
        );
      }),
    );
  };
  for (const el of [service, host, port, sameOrigin, timerName, warn, danger, theme, lang]) {
    el.addEventListener("input", () => {
      syncDisabled();
      renderLinks();
    });
  }
  syncDisabled();
  renderLinks();

  const test = button(s.test, async () => {
    replace(result, h("span", { class: "muted" }, s.testing));
    try {
      const info = await deps.test(read());
      replace(result, h("span", { class: "ok" }, s.testOk(info.name, info.host || info.platform, info.apiVersion || "?")));
    } catch (err) {
      replace(result, h("span", { class: "bad" }, s.testFailed(err instanceof Error ? err.message : String(err))));
    }
  });

  const logSize = h("span", { class: "muted", attrs: { role: "status" } });
  const showLogSize = () =>
    deps.log.size().then(
      (bytes) => (logSize.textContent = s.logSize((bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 2 }))),
      () => (logSize.textContent = s.logUnavailable),
    );
  void showLogSize();
  const downloadLog = button(s.logDownload, async () => {
    try {
      const url = URL.createObjectURL(await deps.log.export());
      h("a", { href: url, download: `pp-remote-log-${new Date().toISOString().slice(0, 16).replace(":", "")}.jsonl` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      logSize.textContent = s.logUnavailable;
    }
  });
  const clearLog = button(s.logClear, async () => {
    if (!confirm(s.logClearConfirm)) return;
    await deps.log.clear().catch(() => {});
    void showLogSize();
  });

  const form = h(
    "form",
    { class: "settings-form" },
    deps.firstRun ? h("p", { class: "intro" }, s.intro) : null,
    h(
      "fieldset",
      null,
      h("legend", null, s.connection),
      field(s.source, service),
      h("div", { class: "row" }, field(s.host, host, s.hostHint), field(s.port, port)),
      h("label", { class: "toggle" }, sameOrigin, s.proxy),
      h("div", { class: "row" }, test, result),
    ),
    h(
      "fieldset",
      null,
      h("legend", null, s.featured),
      field(s.timerName, timerName, s.timerHint),
      timerNames,
      h("div", { class: "row" }, field(s.warn, warn), field(s.danger, danger)),
    ),
    h("fieldset", null, h("legend", null, s.appearance), h("div", { class: "row" }, field(s.language, lang), field(s.theme, theme))),
    h("fieldset", null, h("legend", null, s.links), h("p", { class: "muted" }, s.linksHint), linkBox),
    h(
      "fieldset",
      null,
      h("legend", null, s.log),
      h("p", { class: "muted" }, s.logHint),
      h("div", { class: "row" }, downloadLog, clearLog, logSize),
    ),
    h("div", { class: "row end" }, h("button", { type: "submit", class: "btn primary big" }, s.save)),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    deps.save(read());
  });

  return h("div", { class: "app settings" }, header(ctx, links), h("main", { class: "settings-main" }, h("h1", null, s.title), form));
}
