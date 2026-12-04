import { describe, expect, it } from "vitest";
import { panelTheme, watchPanelTheme } from "../src/captions/panel-theme";

describe("side panel theme (C-6, Task 15.d)", () => {
  it("follows the system: more contrast first, then dark, otherwise light", () => {
    expect(panelTheme({ dark: false, moreContrast: false })).toBe("light");
    expect(panelTheme({ dark: true, moreContrast: false })).toBe("dark");
    expect(panelTheme({ dark: true, moreContrast: true })).toBe("high-contrast");
    expect(panelTheme({ dark: false, moreContrast: true })).toBe("high-contrast");
  });

  it("applies the theme at once and again on every system change, until unsubscribed", () => {
    const lists = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
    const matchMedia = (query: string) => {
      const list = lists.get(query) ?? { matches: false, listeners: new Set<() => void>() };
      lists.set(query, list);
      return {
        get matches() {
          return list.matches;
        },
        addEventListener: (_type: "change", listener: () => void) => list.listeners.add(listener),
        removeEventListener: (_type: "change", listener: () => void) => list.listeners.delete(listener),
      };
    };
    const applied: string[] = [];
    const stop = watchPanelTheme(matchMedia, (theme) => applied.push(theme));
    const change = (query: string, matches: boolean): void => {
      const list = lists.get(query);
      if (list === undefined) throw new Error(`not watched: ${query}`);
      list.matches = matches;
      for (const listener of list.listeners) listener();
    };
    change("(prefers-color-scheme: dark)", true);
    change("(forced-colors: active)", true);
    change("(forced-colors: active)", false);
    change("(prefers-contrast: more)", true);
    expect(applied).toEqual(["light", "dark", "high-contrast", "dark", "high-contrast"]);
    stop();
    expect([...lists.values()].every((list) => list.listeners.size === 0)).toBe(true);
  });
});
