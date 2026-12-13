import { h } from "../dom";

let container: HTMLElement | null = null;

/** Show a short-lived notification. */
export function toast(message: string, kind: "info" | "warn" | "error" = "info", ms = 4000): void {
  if (!container) {
    container = h("div", { class: "toasts", attrs: { role: "status", "aria-live": "polite" } });
    document.body.append(container);
  }
  const el = h("div", { class: `toast toast-${kind}` }, message);
  container.append(el);
  setTimeout(() => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 300);
  }, ms);
}
