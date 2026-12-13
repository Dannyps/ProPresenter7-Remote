import type { UiContext } from "../context";
import { h } from "../dom";
import { header, type HeaderLinks } from "../components/header";
import { livePanel } from "../components/live";
import { messagesPanel, stageMessagePanel } from "../components/messages";
import { playlistPanel, quickPanel } from "../components/playlist";
import { slideList } from "../components/slide-list";
import { timersPanel } from "../components/timers";
import { transport } from "../components/transport";
import { bindKeyboard } from "../keyboard";
import { connectionBanner } from "./shared";

/** The full control surface. */
export function operatorView(ctx: UiContext, links: HeaderLinks): HTMLElement {
  ctx.scope.add(bindKeyboard(ctx.actions));
  return h(
    "div",
    { class: "app operator" },
    header(ctx, links),
    connectionBanner(ctx),
    h(
      "main",
      { class: "grid" },
      h("div", { class: "col col-live" }, livePanel(ctx), transport(ctx)),
      h("div", { class: "col col-slides" }, slideList(ctx)),
      h(
        "div",
        { class: "col col-side" },
        timersPanel(ctx),
        stageMessagePanel(ctx),
        messagesPanel(ctx),
        playlistPanel(ctx),
        quickPanel(ctx),
      ),
    ),
  );
}
