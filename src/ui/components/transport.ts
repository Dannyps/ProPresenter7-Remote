import { LAYERS, type Layer } from "../../domain/models";
import type { UiContext } from "../context";
import { button, h } from "../dom";

const LAYER_LABELS: Record<Layer, string> = {
  slide: "Slide",
  media: "Media",
  props: "Props",
  messages: "Messages",
  announcements: "Announce",
  video_input: "Video in",
  audio: "Audio",
};

/** Previous / next, and per-layer clear buttons that light up when the layer is live. */
export function transport(ctx: UiContext): HTMLElement {
  const { actions, store } = ctx;
  const layerButtons = LAYERS.map((layer) => {
    const b = button(LAYER_LABELS[layer], () => void actions.clearLayer(layer), {
      class: "btn layer",
      title: `Clear ${LAYER_LABELS[layer].toLowerCase()} layer`,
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
      button("◀ Prev", () => void actions.previous(), { class: "btn big", kbd: "←" }),
      button("Next ▶", () => void actions.next(), { class: "btn big primary", kbd: "→" }),
    ),
    h(
      "div",
      { class: "transport-clear" },
      h("span", { class: "label" }, "Clear"),
      ...layerButtons,
      button("All", () => void actions.clearAll(), { class: "btn danger", title: "Clear all visual layers" }),
    ),
  );
}
