/**
 * Keyboard-only navigation helpers. `tabTo` presses Tab (or Shift+Tab) until the target has focus
 * and returns how many presses it took, so the keyboard checklist records the real tab order.
 * Key events are CDP `Input.dispatchKeyEvent` events, which the renderer treats as trusted input.
 */
import type { Locator, Page } from "@playwright/test";

export interface KeyRecord {
  readonly target: string;
  readonly presses: number;
  readonly key: "Tab" | "Shift+Tab";
}

export const keyboardLog: KeyRecord[] = [];

export async function isFocused(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => element === element.ownerDocument.activeElement);
}

export async function focusedDescription(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return "body";
    const name = element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 60) ?? "";
    return `${element.tagName.toLowerCase()}${element.getAttribute("type") ? `[type=${element.getAttribute("type")}]` : ""} "${name}"`;
  });
}

export async function tabTo(page: Page, target: Locator, label: string, options: { readonly max?: number; readonly backwards?: boolean } = {}): Promise<number> {
  const max = options.max ?? 60;
  const key = options.backwards === true ? "Shift+Tab" : "Tab";
  for (let presses = 0; presses <= max; presses++) {
    if (await isFocused(target)) {
      keyboardLog.push({ target: label, presses, key });
      return presses;
    }
    await page.keyboard.press(key);
  }
  throw new Error(`${label} was not reached with ${max} ${key} presses (focus: ${await focusedDescription(page)}).`);
}
