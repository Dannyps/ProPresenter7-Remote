import { t } from "../../i18n";
import { cssColor } from "../../domain/presentation";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { button, h, panel, replace } from "../dom";

/** The current playlist; headers become section titles, items are clickable. */
export function playlistPanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const title = h("span", { class: "muted" });
  const list = h("ol", { class: "playlist" });

  ctx.scope.add(
    store.select(
      (s) => [s.playlist, s.presentation?.id.name] as const,
      ([playlist, liveName]) => {
        title.textContent = playlist?.id.name ?? "";
        if (!playlist) {
          replace(list, h("li", { class: "empty-note" }, t.playlist.none));
          return;
        }
        replace(
          list,
          playlist.items
            .filter((i) => !i.hidden)
            .map((item) => {
              if (item.type === "header") return h("li", { class: "pl-header" }, item.id.name);
              const isLive = item.id.name === liveName;
              return h(
                "li",
                { class: { "pl-item": true, live: isLive } },
                button(
                  h("span", null, h("span", { class: "pl-type" }, item.type === "presentation" ? "" : `${item.type} · `), item.id.name),
                  () => void actions.triggerPlaylistItem(playlist.id.uuid, item.id.uuid),
                  { class: "btn row-btn" },
                ),
              );
            }),
        );
      },
      shallowEqual,
    ),
  );
  return panel("playlist", t.playlist.panel, list, { extra: title });
}

/** Macros as coloured buttons, looks as a segmented switch. */
export function quickPanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const macros = h("div", { class: "macros" });
  const looks = h("div", { class: "looks", attrs: { role: "group", "aria-label": t.quick.looks } });

  ctx.scope.add(
    store.select(
      (s) => s.macros,
      (list) =>
        replace(
          macros,
          list.length
            ? list.map((m) => {
                const b = button(m.id.name, () => void actions.triggerMacro(m.id.uuid), { class: "btn macro" });
                b.style.setProperty("--macro", cssColor(m.color) ?? "var(--muted)");
                return b;
              })
            : h("p", { class: "empty-note" }, t.quick.noMacros),
        ),
    ),
    store.select(
      (s) => [s.looks, s.currentLook?.uuid] as const,
      ([list, current]) =>
        replace(
          looks,
          list.map((l) =>
            button(l.id.name, () => void actions.triggerLook(l.id.uuid), {
              class: `btn seg${l.id.uuid === current ? " on" : ""}`,
            }),
          ),
        ),
      shallowEqual,
    ),
  );
  return panel("quick", t.quick.panel, h("div", { class: "stack" }, macros, h("div", { class: "label" }, t.quick.look), looks));
}
