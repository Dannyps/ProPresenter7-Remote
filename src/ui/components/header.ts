import { t } from "../../i18n";
import type { ConnectionState } from "../../domain/models";
import { serverNow } from "../../state/app-state";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { button, formatClock, h } from "../dom";

export interface HeaderLinks {
  operator: string;
  stage: string;
  settings: string;
  current: "operator" | "stage" | "settings";
}

/** Top bar: connection state, ProPresenter info, clock, lock, navigation. */
export function header(ctx: UiContext, links: HeaderLinks): HTMLElement {
  const { store } = ctx;
  const dot = h("span", { class: "conn-dot" });
  const connText = h("span", { class: "conn-text" });
  const conn = h("div", { class: "conn", attrs: { role: "status" } }, dot, connText);
  const host = h("span", { class: "host muted" });
  const clock = h("time", { class: "clock" });
  const lock = button("", () => ctx.setLocked(!store.get().locked), { class: "btn lock" });

  let state: ConnectionState = store.get().connection;
  const renderConn = (now: number) => {
    conn.dataset.status = state.status;
    let text: string;
    switch (state.status) {
      case "idle":
        text = t.conn.idle;
        break;
      case "connecting":
        text = t.conn.connecting;
        break;
      case "connected":
        text = t.conn.connected;
        break;
      case "reconnecting": {
        const secs = Math.max(0, Math.ceil((state.retryAt - now) / 1000));
        text = secs > 0 ? t.conn.retryingIn(secs) : t.conn.retrying;
        break;
      }
    }
    connText.textContent = text;
    conn.title = state.status === "reconnecting" ? state.error : "";
  };

  ctx.scope.add(
    store.select(
      (s) => s.connection,
      (c) => {
        state = c;
        renderConn(Date.now());
      },
    ),
    store.select(
      (s) => [s.info?.host, s.info?.platform] as const,
      ([desc, platform]) => {
        host.textContent = desc ? `${desc}${platform && platform !== "unknown" ? ` · ${platform}` : ""}` : "";
      },
      shallowEqual,
    ),
    store.select(
      (s) => s.locked,
      (locked) => {
        lock.replaceChildren(locked ? t.lock.locked : t.lock.unlocked);
        lock.classList.toggle("on", locked);
        lock.title = locked ? t.lock.lockedTitle : t.lock.unlockedTitle;
        document.body.classList.toggle("is-locked", locked);
      },
    ),
  );
  ctx.onTick((now) => {
    renderConn(now);
    clock.textContent = formatClock(serverNow(store.get(), now));
  });

  const nav = h(
    "nav",
    { class: "modes", attrs: { "aria-label": t.nav.label } },
    ...(["operator", "stage", "settings"] as const).map((m) =>
      h(
        "a",
        { href: links[m], class: m === links.current ? "active" : "", attrs: m === links.current ? { "aria-current": "page" } : {} },
        t.nav[m],
      ),
    ),
  );

  const langButton = button(t.language.switchTo, () => ctx.toggleLanguage(), { class: "btn lang", title: t.language.switchTitle });

  return h(
    "header",
    { class: "topbar" },
    h("div", { class: "brand" }, "PP Remote"),
    conn,
    host,
    h("div", { class: "spacer" }),
    clock,
    lock,
    langButton,
    nav,
  );
}
