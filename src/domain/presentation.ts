import type { Presentation, Rgba, Slide, SlideGroup } from "./models";

export interface LocatedSlide {
  slide: Slide;
  group: SlideGroup;
  groupIndex: number;
}

/** Find a cue by its presentation-wide index. */
export function findSlide(presentation: Presentation | null, index: number): LocatedSlide | null {
  if (!presentation) return null;
  for (const [groupIndex, group] of presentation.groups.entries()) {
    const slide = group.slides.find((s) => s.index === index);
    if (slide) return { slide, group, groupIndex };
  }
  return null;
}

/** CSS colour for a ProPresenter colour, optionally overriding its alpha. */
export function cssColor(color: Rgba | null | undefined, alpha?: number): string | null {
  if (!color) return null;
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const a = alpha ?? color.a;
  return `rgba(${c(color.r)}, ${c(color.g)}, ${c(color.b)}, ${Math.min(1, Math.max(0, a))})`;
}

/** First non-empty line of slide text, for compact listings. */
export function firstLine(text: string): string {
  return (
    text
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? ""
  );
}
