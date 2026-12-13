/** Small DOM helpers; no framework. Text always goes in via textContent. */
import { locale } from "../i18n";

type Child = Node | string | number | null | undefined | false | Child[];

type Props<K extends keyof HTMLElementTagNameMap> = Partial<
  Omit<HTMLElementTagNameMap[K], "style" | "dataset" | "className">
> & {
  class?: string | Record<string, boolean>;
  style?: Partial<Record<string, string>>;
  dataset?: Record<string, string>;
  attrs?: Record<string, string | boolean>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props<K> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    const { class: cls, style, dataset, attrs, ...rest } = props;
    if (cls) setClass(el, cls);
    if (style) for (const [k, v] of Object.entries(style)) if (v !== undefined) el.style.setProperty(k, v);
    if (dataset) Object.assign(el.dataset, dataset);
    if (attrs)
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false) continue;
        el.setAttribute(k, v === true ? "" : v);
      }
    Object.assign(el, rest);
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(parent, c);
    else parent.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
}

/** Replace all children. */
export function replace(parent: Element, ...children: Child[]): void {
  parent.replaceChildren();
  append(parent, children);
}

export function setClass(el: Element, cls: string | Record<string, boolean>): void {
  if (typeof cls === "string") el.className = cls;
  else for (const [k, on] of Object.entries(cls)) el.classList.toggle(k, on);
}

/** Collects teardown functions for a mounted component tree. */
export class Scope {
  private cleanups: (() => void)[] = [];
  add(...fns: (() => void)[]): void {
    this.cleanups.push(...fns);
  }
  dispose(): void {
    for (const fn of this.cleanups.splice(0).reverse()) fn();
  }
}

/** A panel with a heading; collapsible on narrow screens, state remembered. */
export function panel(id: string, title: string, body: Node, opts: { extra?: Node; collapsible?: boolean } = {}) {
  const key = `pp-remote:panel:${id}`;
  if (opts.collapsible === false) {
    return h("section", { class: `panel panel-${id}`, attrs: { "aria-label": title } }, h("header", { class: "panel-head" }, h("h2", null, title), opts.extra), body);
  }
  const details = h(
    "details",
    { class: `panel panel-${id}`, open: localStorage.getItem(key) !== "closed" },
    h("summary", { class: "panel-head" }, h("h2", null, title), opts.extra),
    body,
  );
  details.addEventListener("toggle", () => localStorage.setItem(key, details.open ? "open" : "closed"));
  return details;
}

export function button(
  label: string | Node,
  onClick: (ev: MouseEvent) => void,
  opts: { class?: string; title?: string; kbd?: string; disabled?: boolean } = {},
): HTMLButtonElement {
  const b = h("button", { type: "button", class: opts.class ?? "btn", title: opts.title ?? "", disabled: !!opts.disabled }, label);
  if (opts.kbd) b.append(h("kbd", null, opts.kbd));
  b.addEventListener("click", onClick);
  return b;
}

/** Wall-clock time in the UI language's conventions (24-hour in Portuguese). */
export function formatClock(ms: number, seconds = true): string {
  return new Date(ms).toLocaleTimeString(locale(), {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  });
}
