/**
 * Side panel theme (C-6, C-11). The Captions panel has no theme preference of its own; it follows
 * the system: `prefers-contrast: more` or forced colours → high contrast, `prefers-color-scheme:
 * dark` → the dark "Kiroween night" theme, otherwise light. The caption surfaces keep the user's
 * caption colour pair in every theme. Pure mapping plus a small `matchMedia` subscription.
 */
import type { Theme } from "@accessibility/core";

export interface SystemAppearance {
  readonly dark: boolean;
  readonly moreContrast: boolean;
}

export function panelTheme(appearance: SystemAppearance): Theme {
  if (appearance.moreContrast) return "high-contrast";
  return appearance.dark ? "dark" : "light";
}

interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

const QUERIES = {
  dark: "(prefers-color-scheme: dark)",
  contrast: "(prefers-contrast: more)",
  forced: "(forced-colors: active)",
} as const;

/** Calls `apply` now and whenever the system appearance changes; returns the unsubscribe function. */
export function watchPanelTheme(matchMedia: (query: string) => MediaQueryListLike, apply: (theme: Theme) => void): () => void {
  const lists = { dark: matchMedia(QUERIES.dark), contrast: matchMedia(QUERIES.contrast), forced: matchMedia(QUERIES.forced) };
  const update = (): void => apply(panelTheme({ dark: lists.dark.matches, moreContrast: lists.contrast.matches || lists.forced.matches }));
  for (const list of Object.values(lists)) list.addEventListener("change", update);
  update();
  return () => {
    for (const list of Object.values(lists)) list.removeEventListener("change", update);
  };
}
