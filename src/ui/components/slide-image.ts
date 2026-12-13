import type { UiContext } from "../context";
import { h } from "../dom";

/**
 * An <img> showing a cue thumbnail. Ignores stale loads when the cue changes
 * quickly, and shows a placeholder when there's nothing to show.
 */
export function slideImage(ctx: UiContext, size: number, alt: string) {
  const img = h("img", { class: "thumb", alt, decoding: "async", draggable: false });
  const box = h("div", { class: "thumb-box empty" }, img);
  let request = 0;
  img.addEventListener("error", () => box.classList.add("empty"));
  img.addEventListener("load", () => box.classList.remove("empty"));

  return {
    el: box,
    show(presentationUuid: string | null, index: number | null) {
      const id = ++request;
      if (!presentationUuid || index === null || index < 0) {
        img.removeAttribute("src");
        box.classList.add("empty");
        return;
      }
      ctx.slideImage(presentationUuid, index, size).then(
        (src) => {
          if (id === request && img.getAttribute("src") !== src) img.src = src;
        },
        () => {
          if (id === request) box.classList.add("empty");
        },
      );
    },
  };
}
