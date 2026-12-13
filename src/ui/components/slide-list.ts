import { t } from "../../i18n";
import type { Presentation } from "../../domain/models";
import { cssColor, firstLine } from "../../domain/presentation";
import { selectLiveIndex } from "../../state/app-state";
import type { UiContext } from "../context";
import { h, panel, replace } from "../dom";

/**
 * The live presentation's cues, grouped like ProPresenter shows them. Click a
 * cue to take it live. Has a filter box and an optional thumbnail grid.
 */
export function slideList(ctx: UiContext): HTMLElement {
  const { store } = ctx;
  const title = h("span", { class: "muted pres-title" });
  const filter = h("input", { type: "search", placeholder: t.slides.filter, class: "filter", attrs: { "aria-label": t.slides.filter } });
  const thumbsToggle = h("input", { type: "checkbox", checked: localStorage.getItem("pp-remote:thumbs") === "1" });
  const compactToggle = h("input", { type: "checkbox", checked: store.get().prefs.compactSlides });
  const list = h("div", { class: "slides" });
  let rows = new Map<number, HTMLElement>();
  let presentation: Presentation | null = null;

  const render = () => {
    rows = new Map();
    list.classList.toggle("with-thumbs", thumbsToggle.checked);
    if (!presentation) {
      replace(list, h("p", { class: "empty-note" }, t.slides.none));
      return;
    }
    const q = filter.value.trim().toLowerCase();
    const compact = compactToggle.checked;
    const p = presentation;
    replace(
      list,
      p.groups.map((g) => {
        const slides = g.slides.filter((s) => !q || `${g.name}\n${s.label}\n${s.text}`.toLowerCase().includes(q));
        if (!slides.length) return null;
        return h(
          "section",
          { class: "group", style: { "--group": cssColor(g.color) ?? "var(--muted)" } },
          h("h3", { class: "group-name" }, g.name || t.slides.untitledGroup),
          h(
            "ol",
            { class: "group-slides" },
            slides.map((s) => {
              const text = compact ? firstLine(s.text) : s.text;
              const row = h(
                "li",
                null,
                h(
                  "button",
                  {
                    type: "button",
                    class: { slide: true, disabled: !s.enabled },
                    title: s.notes ? t.slides.notesTitle(s.notes) : "",
                    style: s.color ? { "--slide": cssColor(s.color) ?? "" } : undefined,
                  },
                  h("span", { class: "num" }, String(s.index + 1)),
                  thumbsToggle.checked ? lazyThumb(ctx, p.id.uuid, s.index) : null,
                  h(
                    "span",
                    { class: "slide-body" },
                    s.label ? h("span", { class: "slide-label" }, s.label) : null,
                    h("span", { class: { "slide-copy": true, blank: !text } }, text || t.slides.blank),
                  ),
                ),
              );
              row.firstElementChild!.addEventListener("click", () => void ctx.actions.triggerSlide(p.id.uuid, s.index));
              rows.set(s.index, row);
              return row;
            }),
          ),
        );
      }),
    );
    markLive(selectLiveIndex(store.get()), false);
  };

  let lastLive = -1;
  const markLive = (index: number, scroll: boolean) => {
    rows.get(lastLive)?.classList.remove("live");
    const row = rows.get(index);
    row?.classList.add("live");
    lastLive = index;
    // Scroll the list itself, never the page: on phones the list isn't a
    // scroll container, and yanking the page on every cue would be awful.
    if (row && scroll && list.scrollHeight > list.clientHeight) {
      const top = row.offsetTop - list.clientHeight / 3;
      list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  };

  filter.addEventListener("input", render);
  filter.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      filter.value = "";
      render();
      filter.blur();
      e.stopPropagation();
    }
  });
  thumbsToggle.addEventListener("change", () => {
    localStorage.setItem("pp-remote:thumbs", thumbsToggle.checked ? "1" : "0");
    render();
  });
  compactToggle.addEventListener("change", () => {
    ctx.savePrefs({ compactSlides: compactToggle.checked });
    render();
  });

  ctx.scope.add(
    store.select(
      (s) => s.presentation,
      (p) => {
        presentation = p;
        title.textContent = p?.id.name ?? "";
        render();
      },
    ),
    store.select(selectLiveIndex, (i) => markLive(i, true)),
  );

  const tools = h(
    "div",
    { class: "list-tools" },
    filter,
    h("label", { class: "toggle" }, thumbsToggle, t.slides.thumbnails),
    h("label", { class: "toggle" }, compactToggle, t.slides.firstLine),
  );
  return panel("slides", t.slides.panel, h("div", { class: "slides-wrap" }, tools, list), { extra: title, collapsible: false });
}

/** Thumbnails load only when scrolled into view. */
function lazyThumb(ctx: UiContext, uuid: string, index: number): HTMLElement {
  const img = h("img", { class: "mini-thumb", alt: "", decoding: "async" });
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      io.disconnect();
      void ctx.slideImage(uuid, index, 240).then((src) => (img.src = src), () => {});
    }
  });
  io.observe(img);
  return img;
}
