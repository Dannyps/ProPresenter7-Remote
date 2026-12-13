/** Helpers for stage layouts rebuilt from ProPresenter: a fixed-size canvas, and text that fits its frame. */
import { h } from "../dom";

/**
 * A canvas laid out at the stage screen's own resolution, scaled to fit the
 * window with letterboxing, like the screen it copies.
 */
export function scaledCanvas(
  cls: string,
  width: number,
  height: number,
  ...children: Node[]
): { root: HTMLElement; canvas: HTMLElement } {
  const canvas = h("div", { class: `sl-canvas ${cls}`, style: { width: `${width}px`, height: `${height}px` } }, ...children);
  const root = h("div", { class: "sl-host" }, canvas);
  const fit = () => {
    const scale = Math.min(root.clientWidth / width, root.clientHeight / height) || 1;
    canvas.style.transform = `translate(-50%, -50%) scale(${scale})`;
  };
  new ResizeObserver(fit).observe(root);
  return { root, canvas };
}

/**
 * Largest font size (between min and max, in canvas px) at which the
 * element's text fits inside it without overflowing.
 */
export function fitText(el: HTMLElement, max: number, min: number): void {
  if (!el.isConnected || el.clientHeight === 0) return;
  let lo = min;
  let hi = max;
  el.style.fontSize = `${max}px`;
  if (fits(el)) return;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    el.style.fontSize = `${mid}px`;
    if (fits(el)) lo = mid;
    else hi = mid;
  }
  el.style.fontSize = `${lo}px`;
}

const fits = (el: HTMLElement) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
