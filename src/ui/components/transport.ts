import { t } from "../../i18n";
import { LAYERS, type Layer } from "../../domain/models";
import type { UiContext } from "../context";
import { button, h } from "../dom";

/** Previous / next, and per-layer clear buttons that light up when the layer is live. */
export function transport(ctx: UiContext): HTMLElement {
  const { actions, store } = ctx;
  const layerButtons = LAYERS.map((layer) => {
    const b = button(t.layers[layer], () => void actions.clearLayer(layer), {
      class: "btn layer",
      title: t.transport.clearLayerTitle(t.layers[layer].toLowerCase()),
      kbd: layer === "slide" ? "Esc" : undefined,
    });
    b.dataset.layer = layer;
    return b;
  });
  ctx.scope.add(
    store.select(
      (s) => s.layers,
      (layers) => {
        for (const b of layerButtons) {
          const v = layers[b.dataset.layer as Layer];
          b.classList.toggle("active", v === true);
          b.hidden = v === undefined && b.dataset.layer !== "slide";
        }
      },
    ),
  );

  return h(
    "div",
    { class: "transport" },
    h(
      "div",
      { class: "transport-main" },
      button(t.transport.prev, () => void actions.previous(), { class: "btn big", kbd: "←" }),
      button(t.transport.next, () => void actions.next(), { class: "btn big primary", kbd: "→" }),
    ),
    h(
      "div",
      { class: "transport-clear" },
      h("span", { class: "label" }, t.transport.clear),
      ...layerButtons,
      button(t.transport.all, () => void actions.clearAll(), { class: "btn danger", title: t.transport.clearAllTitle }),
    ),
  );
}
