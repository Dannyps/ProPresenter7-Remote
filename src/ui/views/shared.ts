import type { UiContext } from "../context";
import { h, replace } from "../dom";

/** Explains a failing connection, including the usual browser-access cause. */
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
          h("strong", null, "Can't reach ProPresenter. "),
          h("span", null, c.error),
          /network error/i.test(c.error)
            ? h(
                "span",
                { class: "muted" },
                " Check that ProPresenter is running with Network enabled and the address in Settings is right. If it is, the browser may be blocking the request: serve this app through the proxy described in the README.",
              )
            : null,
        );
      },
    ),
  );
  return el;
}
