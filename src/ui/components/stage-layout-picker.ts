import type { StageScreenLayout } from "../../domain/models";
import { t } from "../../i18n";
import type { UiContext } from "../context";
import { h, replace } from "../dom";

/**
 * One dropdown per stage screen choosing which stage layout it shows. Follows
 * ProPresenter live, but leaves a dropdown alone while it has focus so an open
 * list isn't rebuilt under the operator's finger. Hidden without stage screens.
 */
export function stageLayoutPicker(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const root = h("div", { class: "stage-layouts" });
  /** Select per screen UUID, for in-place updates. */
  let selects = new Map<string, HTMLSelectElement>();
  /** Last structure rendered: screens and layouts (ids and names). */
  let structure = "";

  const current = (screenUuid: string) =>
    store.get().stageLayoutMap.find((m) => m.screen.uuid === screenUuid)?.layout?.uuid ?? "";

  const sync = (sel: HTMLSelectElement, screenUuid: string) => {
    if (document.activeElement === sel) return; // applied on blur
    sel.value = current(screenUuid);
  };

  const build = (map: StageScreenLayout[]) => {
    const { stageLayouts } = store.get();
    const many = map.length > 1;
    selects = new Map();
    replace(
      root,
      map.map(({ screen }) => {
        const sel = h(
          "select",
          { class: "stage-layout-select", attrs: { "aria-label": t.stageLayout.screenLabel(screen.name) } },
          // Placeholder for a screen with no (or an unknown) layout; not selectable.
          h("option", { value: "", disabled: true }, t.stageLayout.none),
          stageLayouts.map((l) => h("option", { value: l.uuid }, l.name)),
        );
        sel.addEventListener("change", () => {
          const layout = sel.value;
          void actions.setStageLayout(screen.uuid, layout).then((ok) => {
            // Refused or failed: show what ProPresenter actually has again.
            if (!ok) sel.value = current(screen.uuid);
          });
        });
        sel.addEventListener("blur", () => sync(sel, screen.uuid));
        selects.set(screen.uuid, sel);
        sync(sel, screen.uuid);
        return h(
          "label",
          { class: "field stage-layout" },
          h("span", { class: "field-label" }, many ? t.stageLayout.screenLabel(screen.name) : t.stageLayout.label),
          sel,
        );
      }),
    );
  };

  const render = () => {
    const s = store.get();
    const map = s.stageLayoutMap;
    root.hidden = map.length === 0;
    const shape = JSON.stringify([map.map((m) => [m.screen.uuid, m.screen.name]), s.stageLayouts.map((l) => [l.uuid, l.name])]);
    if (shape !== structure) {
      structure = shape;
      build(map);
    } else {
      for (const [uuid, sel] of selects) sync(sel, uuid);
    }
    const disabled = s.locked || s.connection.status !== "connected";
    for (const sel of selects.values()) sel.disabled = disabled;
  };

  ctx.scope.add(
    store.select((s) => s.stageLayoutMap, render),
    store.select((s) => s.stageLayouts, render),
    store.select((s) => s.locked, render),
    store.select((s) => s.connection.status, render),
  );
  return root;
}
