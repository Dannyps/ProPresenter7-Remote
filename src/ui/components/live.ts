import { t } from "../../i18n";
import { cssColor, findSlide } from "../../domain/presentation";
import { selectLiveSlide, type AppState } from "../../state/app-state";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { h, panel, replace } from "../dom";
import { slideImage } from "./slide-image";

/** Live and next slide, notes, and an arrangement strip showing where we are. */
export function livePanel(ctx: UiContext): HTMLElement {
  const { store } = ctx;
  const currentImg = slideImage(ctx, 800, t.live.liveSlide);
  const nextImg = slideImage(ctx, 400, t.live.nextSlide);
  const currentText = h("div", { class: "slide-text live-text" });
  const nextText = h("div", { class: "slide-text next-text" });
  const notesText = h("span");
  const notes = h("div", { class: "notes" }, h("strong", null, `${t.live.notes} · `), notesText);
  const where = h("div", { class: "where" });
  const strip = h("div", { class: "strip", attrs: { role: "group", "aria-label": t.live.arrangement } });

  // What's live: [presentation uuid, live index, slide status, layer]
  const select = (s: AppState) => {
    const live = selectLiveSlide(s);
    return [s.presentation, live?.slide.index ?? -1, s.slideStatus, s.layers.slide] as const;
  };

  ctx.scope.add(
    store.select(
      select,
      ([presentation, index, status, slideLayer]) => {
        const pUuid = presentation?.id.uuid ?? null;
        const live = findSlide(presentation, index);
        const next = findSlide(presentation, index + 1);
        const cleared = slideLayer === false;

        currentImg.show(cleared ? null : pUuid, live ? index : null);
        nextImg.show(pUuid, next ? index + 1 : null);

        // Prefer status/slide (what ProPresenter says is on screen); fall back to the cue text.
        currentText.textContent = cleared ? "" : (status.current?.text ?? live?.slide.text ?? "");
        currentText.classList.toggle("is-empty", !currentText.textContent);
        nextText.textContent = status.next?.text ?? next?.slide.text ?? "";
        nextText.classList.toggle("is-empty", !nextText.textContent);
        const noteText = status.current?.notes || live?.slide.notes || "";
        notesText.textContent = noteText;
        notes.hidden = !noteText;

        if (presentation && live) {
          replace(
            where,
            h("span", { class: "chip", style: { "--chip": cssColor(live.group.color) ?? "var(--muted)" } }, live.group.name || "—"),
            h("span", { class: "muted" }, t.live.position(presentation.id.name, index + 1, presentation.slideCount)),
            cleared ? h("span", { class: "badge warn" }, t.live.cleared) : null,
          );
        } else {
          replace(where, h("span", { class: "muted" }, presentation ? presentation.id.name : t.live.nothingLive));
        }

        renderStrip(presentation, index);
      },
      shallowEqual,
    ),
  );

  function renderStrip(presentation: AppState["presentation"], index: number) {
    if (!presentation || presentation.slideCount === 0) {
      strip.replaceChildren();
      return;
    }
    replace(
      strip,
      presentation.groups.map((g) => {
        const first = g.slides[0];
        const seg = h("button", {
          type: "button",
          class: "strip-seg",
          title: g.name,
          style: { "flex-grow": String(Math.max(1, g.slides.length)), "--seg": cssColor(g.color) ?? "var(--muted)" },
        });
        if (first) seg.addEventListener("click", () => void ctx.actions.triggerSlide(presentation.id.uuid, first.index));
        return seg;
      }),
      index >= 0 ? h("div", { class: "strip-marker", style: { left: `${((index + 0.5) / presentation.slideCount) * 100}%` } }) : null,
    );
  }

  const body = h(
    "div",
    { class: "live-grid" },
    h("div", { class: "live-now" }, h("div", { class: "label" }, t.live.live), currentImg.el, currentText, where),
    h("div", { class: "live-next" }, h("div", { class: "label" }, t.live.next), nextImg.el, nextText, notes),
    strip,
  );
  return panel("live", t.live.panel, body, { collapsible: false });
}
