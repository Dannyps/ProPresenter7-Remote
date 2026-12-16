import type { Message } from "../../domain/models";
import { t } from "../../i18n";
import type { UiContext } from "../context";
import { button, h, panel, replace } from "../dom";
import { stageLayoutPicker } from "./stage-layout-picker";

const RECENT_KEY = "pp-remote:recent-stage-messages";

function recentMessages(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

/**
 * Stage message: what's showing now, an editor, and recently sent messages for
 * one-tap reuse; plus the stage layout each stage screen shows.
 */
export function stageMessagePanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const showing = h("div", { class: "stage-current" });
  const input = h("textarea", { rows: 2, placeholder: t.stageMessage.placeholder, class: "stage-input" });
  const recent = h("div", { class: "recent" });

  const send = async (text: string) => {
    const message = text.trim();
    if (!message) return;
    await actions.setStageMessage(message);
    const list = [message, ...recentMessages().filter((m) => m !== message)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    renderRecent();
  };
  const renderRecent = () =>
    replace(
      recent,
      recentMessages().map((m) => button(m, () => void send(m), { class: "btn chip-btn", title: t.stageMessage.sendAgain })),
    );

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input.value);
    }
  });

  ctx.scope.add(
    store.select(
      (s) => s.stageMessage,
      (m) => {
        showing.textContent = m || t.stageMessage.none;
        showing.classList.toggle("is-empty", !m);
      },
    ),
  );
  renderRecent();

  return panel(
    "stage-message",
    t.stageMessage.panel,
    h(
      "div",
      { class: "stack" },
      showing,
      input,
      h(
        "div",
        { class: "row" },
        button(t.stageMessage.send, () => void send(input.value), { class: "btn primary", title: t.stageMessage.sendTitle }),
        button(t.stageMessage.clear, () => void actions.clearStageMessage(), { class: "btn" }),
      ),
      recent,
      stageLayoutPicker(ctx),
    ),
  );
}

/** The message text with {Token} placeholders filled from the given values (unfilled ones stay as they are). */
export function previewMessage(template: string, values: Record<string, string>): string {
  return template.replace(/\{([^{}]+)\}/g, (whole, name: string) => values[name]?.trim() || whole);
}

/**
 * Audience messages: each one with fields for its text tokens, a live preview,
 * and Show/Hide. ProPresenter only says whether *any* message is on screen, so
 * which one was shown is remembered locally.
 */
export function messagesPanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const list = h("div", { class: "messages" });
  const status = h("span", { class: "on-air" });
  const hideAll = button(t.messages.hideAll, () => void actions.clearAllMessages(), { class: "btn" });
  /** UUIDs this screen has shown and not hidden since. */
  const shownHere = new Set<string>();
  const cards = new Map<string, HTMLElement>();

  const markShown = () => {
    for (const [uuid, card] of cards) card.classList.toggle("shown", shownHere.has(uuid));
  };

  const card = (m: Message) => {
    const fields = m.tokens
      .filter((tok) => tok.kind === "text")
      .map((tok) => {
        const input = h("input", { type: "text", value: tok.text ?? "", placeholder: tok.name, autocomplete: "off" });
        return { name: tok.name, input };
      });
    const automatic = m.tokens.filter((tok) => tok.kind !== "text");
    const values = () => Object.fromEntries(fields.map((f) => [f.name, f.input.value]));
    const preview = h("div", { class: "preview" });
    const updatePreview = () => (preview.textContent = previewMessage(m.template, values()));

    const show = async () => {
      if (await actions.triggerMessage(m.id.uuid, values())) {
        shownHere.add(m.id.uuid);
        markShown();
      }
    };
    const hide = async () => {
      if (await actions.clearMessage(m.id.uuid)) {
        shownHere.delete(m.id.uuid);
        markShown();
      }
    };
    for (const f of fields) {
      f.input.addEventListener("input", updatePreview);
      f.input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") void show();
      });
    }
    updatePreview();

    const el = h(
      "article",
      { class: "message" },
      h("div", { class: "message-head" }, h("h3", null, m.id.name || `#${m.id.index + 1}`), h("span", { class: "badge live-badge" }, t.messages.shown)),
      preview,
      fields.length
        ? h(
            "div",
            { class: "tokens" },
            fields.map((f) => h("label", { class: "field" }, h("span", { class: "field-label" }, f.name), f.input)),
          )
        : null,
      automatic.length ? h("small", { class: "muted" }, t.messages.automatic(automatic.map((a) => a.name).join(", "))) : null,
      h(
        "div",
        { class: "row" },
        button(t.messages.show, () => void show(), { class: "btn primary" }),
        button(t.messages.hide, () => void hide(), { class: "btn" }),
      ),
    );
    cards.set(m.id.uuid, el);
    return el;
  };

  ctx.scope.add(
    store.select(
      (s) => s.messages,
      (messages) => {
        cards.clear();
        if (!messages.length) {
          replace(list, h("p", { class: "empty-note" }, t.messages.none));
          return;
        }
        replace(list, messages.map(card));
        markShown();
      },
    ),
    store.select(
      (s) => s.layers.messages === true,
      (showing) => {
        status.textContent = showing ? t.messages.onScreen : t.messages.nothingOnScreen;
        status.classList.toggle("on", showing);
        hideAll.disabled = !showing;
        // Whatever hid them (this screen, another one, ProPresenter itself), nothing is shown now.
        if (!showing) {
          shownHere.clear();
          markShown();
        }
      },
    ),
  );

  return panel("messages", t.messages.panel, list, { extra: h("div", { class: "row head-tools" }, status, hideAll), collapsible: false });
}
