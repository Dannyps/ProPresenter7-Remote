import type { UiContext } from "../context";
import { h } from "../dom";
import { header, type HeaderLinks } from "../components/header";
import { livePanel } from "../components/live";
import { messagesPanel, stageMessagePanel } from "../components/messages";
import { playlistPanel } from "../components/playlist";
import { slideList } from "../components/slide-list";
import { timersPanel } from "../components/timers";
import { onScreen } from "../components/on-screen";
import { connectionBanner } from "./shared";

/**
 * Everything ProPresenter is doing, read-only, plus the one thing this app
 * controls: audience messages, the stage message and the stage layout.
 */
export function operatorView(ctx: UiContext, links: HeaderLinks): HTMLElement {
  return h(
    "div",
    { class: "app operator" },
    header(ctx, links),
    connectionBanner(ctx),
    h(
      "main",
      { class: "grid" },
      h("div", { class: "col col-live" }, livePanel(ctx), onScreen(ctx), messagesPanel(ctx)),
      h("div", { class: "col col-slides" }, slideList(ctx)),
      h(
        "div",
        { class: "col col-side" },
        stageMessagePanel(ctx),
        timersPanel(ctx),
        playlistPanel(ctx),
      ),
    ),
  );
}
