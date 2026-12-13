import type { Config } from "../../config";
import type { HostInfo } from "../../domain/models";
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
}

/** Where ProPresenter is, which timer to feature, thresholds, theme. */
export function settingsView(ctx: UiContext, links: HeaderLinks, deps: SettingsDeps): HTMLElement {
  const c = deps.config;
  const field = (label: string, input: HTMLElement, hint?: string) =>
    h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint ? h("small", { class: "muted" }, hint) : null);

  const service = h(
    "select",
    null,
    h("option", { value: "pro7-http", selected: c.service === "pro7-http" }, "ProPresenter (network API)"),
    h("option", { value: "demo", selected: c.service === "demo" }, "Demo (built-in simulated ProPresenter)"),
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
    ...(["dark", "light", "auto"] as const).map((t) => h("option", { value: t, selected: c.theme === t }, t[0]!.toUpperCase() + t.slice(1))),
  );
  const result = h("div", { class: "test-result", attrs: { role: "status" } });
  const linkBox = h("div", { class: "links stack" });

  ctx.scope.add(
    ctx.store.select(
      (s) => s.timers,
      (timers) => replace(timerNames, timers.map((t) => h("option", { value: t.id.name }))),
    ),
  );

  const read = (): Config => ({
    ...c,
    service: service.value === "demo" ? "demo" : "pro7-http",
    host: host.value.trim(),
    port: Number(port.value) || 50001,
    sameOrigin: sameOrigin.checked,
    theme: theme.value as Config["theme"],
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
        return h(
          "div",
          { class: "link-row" },
          h("span", { class: "field-label" }, m === "stage" ? "Stage screen" : "Operator"),
          h("code", null, url),
          button("Copy", () => void navigator.clipboard?.writeText(url), { class: "btn" }),
        );
      }),
    );
  };
  for (const el of [service, host, port, sameOrigin, timerName, warn, danger, theme]) {
    el.addEventListener("input", () => {
      syncDisabled();
      renderLinks();
    });
  }
  syncDisabled();
  renderLinks();

  const test = button("Test connection", async () => {
    replace(result, h("span", { class: "muted" }, "Testing…"));
    try {
      const info = await deps.test(read());
      replace(result, h("span", { class: "ok" }, `✓ Connected: ${info.name} on ${info.host || info.platform} (API ${info.apiVersion || "?"})`));
    } catch (err) {
      replace(result, h("span", { class: "bad" }, `✗ ${err instanceof Error ? err.message : String(err)}`));
    }
  });

  const form = h(
    "form",
    { class: "settings-form" },
    deps.firstRun
      ? h(
          "p",
          { class: "intro" },
          "Tell PP Remote where ProPresenter is. In ProPresenter open Settings › Network, turn on Network and note the IP address and port. Or try the demo first.",
        )
      : null,
    h(
      "fieldset",
      null,
      h("legend", null, "Connection"),
      field("Source", service),
      h("div", { class: "row" }, field("Host", host, "IP address or name of the ProPresenter machine"), field("Port", port)),
      h("label", { class: "toggle" }, sameOrigin, "Use this page's own server as a proxy (for when the browser blocks direct access)"),
      h("div", { class: "row" }, test, result),
    ),
    h(
      "fieldset",
      null,
      h("legend", null, "Featured timer"),
      field("Timer name", timerName, "Shown large in both views; you can also pick one with ★ in the Timers panel."),
      timerNames,
      h("div", { class: "row" }, field("Amber at (minutes left)", warn), field("Red at (minutes left)", danger)),
    ),
    h("fieldset", null, h("legend", null, "Appearance"), field("Theme", theme)),
    h("fieldset", null, h("legend", null, "Screen links"), h("p", { class: "muted" }, "Open these on other devices to set them up the same way."), linkBox),
    h("div", { class: "row end" }, h("button", { type: "submit", class: "btn primary big" }, "Save and open")),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    deps.save(read());
  });

  return h("div", { class: "app settings" }, header(ctx, links), h("main", { class: "settings-main" }, h("h1", null, "Settings"), form));
}
