import { t } from "../../i18n";
import { shallowEqual } from "../../state/store";
import type { UiContext } from "../context";
import { h, panel, replace } from "../dom";

/** The current playlist, read-only: headers become section titles, the live item is highlighted. */
export function playlistPanel(ctx: UiContext): HTMLElement {
  const { store } = ctx;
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
            .map((item) =>
              item.type === "header"
                ? h("li", { class: "pl-header" }, item.id.name)
                : h(
                    "li",
                    { class: { "pl-item": true, live: item.id.name === liveName } },
                    item.type === "presentation" ? null : h("span", { class: "pl-type" }, `${item.type} · `),
                    item.id.name,
                  ),
            ),
        );
      },
      shallowEqual,
    ),
  );
  return panel("playlist", t.playlist.panel, list, { extra: title });
}
