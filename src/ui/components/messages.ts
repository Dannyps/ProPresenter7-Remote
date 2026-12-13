import type { UiContext } from "../context";
import { button, h, panel, replace } from "../dom";

const RECENT_KEY = "pp-remote:recent-stage-messages";

function recentMessages(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

/** Stage message: what's showing now, an editor, and recently sent messages for one-tap reuse. */
export function stageMessagePanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const showing = h("div", { class: "stage-current" });
  const input = h("textarea", { rows: 2, placeholder: "Message for the stage display…", class: "stage-input" });
  const recent = h("div", { class: "recent" });

  const send = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    await actions.setStageMessage(t);
    const list = [t, ...recentMessages().filter((m) => m !== t)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    renderRecent();
  };
  const renderRecent = () =>
    replace(
      recent,
      recentMessages().map((m) => button(m, () => void send(m), { class: "btn chip-btn", title: "Send again" })),
    );

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input.value);
    }
    e.stopPropagation();
  });

  ctx.scope.add(
    store.select(
      (s) => s.stageMessage,
      (m) => {
        showing.textContent = m || "No stage message";
        showing.classList.toggle("is-empty", !m);
      },
    ),
  );
  renderRecent();

  return panel(
    "stage-message",
    "Stage message",
    h(
      "div",
      { class: "stack" },
      showing,
      input,
      h(
        "div",
        { class: "row" },
        button("Send", () => void send(input.value), { class: "btn primary", title: "Enter" }),
        button("Clear", () => void actions.clearStageMessage(), { class: "btn" }),
      ),
      recent,
    ),
  );
}

/** Audience messages with inputs for their text tokens. */
export function messagesPanel(ctx: UiContext): HTMLElement {
  const { store, actions } = ctx;
  const list = h("div", { class: "messages stack" });

  ctx.scope.add(
    store.select(
      (s) => s.messages,
      (messages) => {
        if (!messages.length) {
          replace(list, h("p", { class: "empty-note" }, "No messages configured in ProPresenter."));
          return;
        }
        replace(
          list,
          messages.map((m) => {
            const inputs = m.tokens
              .filter((t) => t.kind === "text")
              .map((t) => {
                const input = h("input", { type: "text", value: t.text ?? "", placeholder: t.name, attrs: { "aria-label": t.name } });
                input.addEventListener("keydown", (e) => e.stopPropagation());
                return { name: t.name, input };
              });
            const values = () => Object.fromEntries(inputs.map((i) => [i.name, i.input.value]));
            return h(
              "div",
              { class: "message" },
              h("div", { class: "message-head" }, h("strong", null, m.id.name), h("span", { class: "muted template" }, m.template)),
              inputs.length ? h("div", { class: "tokens" }, inputs.map((i) => i.input)) : null,
              h(
                "div",
                { class: "row" },
                button("Show", () => void actions.triggerMessage(m.id.uuid, values()), { class: "btn primary" }),
                button("Hide", () => void actions.clearMessage(m.id.uuid), { class: "btn" }),
              ),
            );
          }),
        );
      },
    ),
  );
  return panel("messages", "Messages", list);
}
