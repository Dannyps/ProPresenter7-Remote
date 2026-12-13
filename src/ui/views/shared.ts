import { t } from "../../i18n";
import type { UiContext } from "../context";
import { h, replace } from "../dom";

/**
 * Explains a failing connection, including the usual browser-access cause.
 * The technical error itself comes from the service and stays untranslated.
 */
export function connectionBanner(ctx: UiContext): HTMLElement {
  const el = h("div", { class: "conn-banner", hidden: true, attrs: { role: "alert" } });
  ctx.scope.add(
    ctx.store.select(
      (s) => s.connection,
      (c) => {
        el.hidden = c.status !== "reconnecting" || c.attempt < 2;
        if (c.status !== "reconnecting") return;
        replace(
          el,
          h("strong", null, `${t.banner.title} `),
          /network error/i.test(c.error) ? h("span", null, t.banner.networkHint) : null,
          h("div", { class: "muted tech" }, c.error),
        );
      },
    ),
  );
  return el;
}
