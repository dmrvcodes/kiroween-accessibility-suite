// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import { ReaderApp } from "../src/reader/reader-app";
import type { ReaderPageState } from "../src/reader/open-request";

afterEach(cleanup);

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.documentElement, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    // jsdom computes no layout or colours; token contrast is checked in @accessibility/ui.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const STATES: readonly [ReaderPageState, string][] = [
  [{ status: "loading" }, "Opening Reader…"],
  [{ status: "direct" }, "Reader was opened directly. Use the Reader toolbar button on a lesson page to start."],
  [{ status: "opened", sourceTabId: 42 }, "Opened from tab 42."],
  [{ status: "opened", sourceTabId: null }, "Opened from the toolbar button."],
];

describe("ReaderApp placeholder page", () => {
  it("identifies Reader and the current document, and focuses the heading", async () => {
    document.documentElement.lang = "en";
    render(<ReaderApp state={{ status: "opened", sourceTabId: 42 }} />);
    expect(document.title).toBe("No document yet – Reader");
    expect(screen.getAllByRole("main")).toHaveLength(1);
    const heading = screen.getByRole("heading", { level: 1, name: "Reader: No document yet" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole("status").textContent).toBe("Opened from tab 42.");
    expect(screen.getByRole("alert").textContent).toBe("");
    await expectNoAxeViolations();
  });

  it.each(STATES)("announces %j politely", (state, text) => {
    render(<ReaderApp state={state} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe(text);
  });

  it("shows a typed failure in the alert region with guidance", async () => {
    document.documentElement.lang = "en";
    render(<ReaderApp state={{ status: "failed", failure: "unknown_request" }} />);
    expect(screen.getByRole("alert").textContent).toMatch(/no longer available.*Reader toolbar button again\./);
    expect(screen.getByRole("status").textContent).toBe("");
    await expectNoAxeViolations();
  });
});
