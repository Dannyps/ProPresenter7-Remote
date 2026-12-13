import { t } from "../../i18n";
import { LAYERS } from "../../domain/models";
import { h, replace } from "../dom";
import type { UiContext } from "../context";

/** Read-only: which layers ProPresenter is showing, and the current look. */
export function onScreen(ctx: UiContext): HTMLElement {
  const chips = h("div", { class: "layer-chips" });
  const look = h("span", { class: "muted look-name" });
  ctx.scope.add(
    ctx.store.select(
      (s) => s.layers,
      (layers) => {
        const live = LAYERS.filter((l) => layers[l] === true);
        replace(
          chips,
          live.length
            ? live.map((l) => h("span", { class: "layer-chip", attrs: { "data-layer": l } }, t.layers[l]))
            : h("span", { class: "muted" }, t.onScreen.nothing),
        );
      },
    ),
    ctx.store.select(
      (s) => s.currentLook?.name ?? "",
      (name) => {
        look.textContent = name ? t.onScreen.look(name) : "";
      },
    ),
  );
  return h("div", { class: "on-screen" }, h("span", { class: "label" }, t.onScreen.label), chips, look);
}
