/// <reference types="node" />
import { cleanup, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buttonClassName } from "./button";
import { CheckboxField, NumberField, SelectField, TextField } from "./fields";
import { ErrorMessage, StatusMessage } from "./messages";

afterEach(cleanup);

async function expectNoAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    // jsdom does not compute layout or colours; tokens.css contrast is checked in contrast.test.ts.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.passes.map((rule) => rule.id)).toEqual(expect.arrayContaining(["label", "aria-valid-attr-value"]));
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

describe("StatusMessage", () => {
  it("is a polite live region that exists before its content changes", () => {
    const { rerender } = render(<StatusMessage />);
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    rerender(<StatusMessage>Capturing tab audio.</StatusMessage>);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Capturing tab audio.");
  });

  it("matches :empty with no or empty-string content, so the empty region draws no box", () => {
    // primitives.css styles `.a11y-status:empty` without a border, padding or background.
    for (const content of [undefined, null, ""]) {
      const { container, unmount } = render(<StatusMessage>{content}</StatusMessage>);
      expect(container.querySelector(".a11y-status:empty")).not.toBeNull();
      expect(screen.getByRole("status")).toBeTruthy();
      unmount();
    }
    const { container } = render(<StatusMessage>Ready.</StatusMessage>);
    expect(container.querySelector(".a11y-status:empty")).toBeNull();
  });
});

describe("ErrorMessage", () => {
  it("keeps the alert container mounted while the message appears and clears", () => {
    const { rerender } = render(<ErrorMessage message={null} />);
    const region = screen.getByRole("alert");
    expect(region.childElementCount).toBe(0);
    rerender(<ErrorMessage message="The gateway rejected the session." />);
    expect(screen.getByRole("alert")).toBe(region);
    expect(region.textContent).toBe("The gateway rejected the session.");
    rerender(<ErrorMessage message={null} />);
    expect(screen.getByRole("alert")).toBe(region);
    expect(region.textContent).toBe("");
  });
});

describe("CheckboxField", () => {
  it("names the checkbox by its label and links the error only while invalid", () => {
    const label = "I understand that this tab's audio will be sent to the caption service.";
    const { rerender } = render(<CheckboxField label={label} checked={false} onChange={() => undefined} />);
    const checkbox = screen.getByRole("checkbox", { name: label });
    expect(checkbox.hasAttribute("aria-invalid")).toBe(false);
    expect(checkbox.hasAttribute("aria-describedby")).toBe(false);

    rerender(<CheckboxField label={label} checked={false} onChange={() => undefined} error="Select the checkbox to confirm." />);
    expect(screen.getByRole("checkbox", { name: label })).toBe(checkbox);
    expect(checkbox.getAttribute("aria-invalid")).toBe("true");
    const describedBy = checkbox.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe("Select the checkbox to confirm.");
  });

  it("forwards a ref to the native input so callers can move focus after a failed submit", () => {
    let input: HTMLInputElement | null = null;
    render(<CheckboxField label="Agree" ref={(element) => { input = element; }} />);
    expect(input).toBe(screen.getByRole("checkbox", { name: "Agree" }));
  });
});

describe("NumberField and SelectField", () => {
  it("associate description before error through aria-describedby", () => {
    render(
      <>
        <NumberField label="Font scale" description="From 0.8 to 3." error="Enter a number from 0.8 to 3." min={0.8} max={3} step={0.1} defaultValue={5} />
        <SelectField
          label="Theme"
          description="Applies to the reading view."
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "high-contrast", label: "High contrast" },
          ]}
          defaultValue="dark"
        />
      </>,
    );
    const number = screen.getByRole("spinbutton", { name: "Font scale" });
    const describedText = (number.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(describedText).toEqual(["From 0.8 to 3.", "Enter a number from 0.8 to 3."]);
    expect(number.getAttribute("aria-invalid")).toBe("true");

    const select = screen.getByRole("combobox", { name: "Theme" });
    expect(select.hasAttribute("aria-invalid")).toBe(false);
    expect(document.getElementById(select.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Applies to the reading view.");
    expect((select as HTMLSelectElement).value).toBe("dark");
  });
});

describe("TextField", () => {
  it("names the text input by its label and links description and error", () => {
    const { rerender } = render(<TextField label="Access code" description="From your invitation." autoComplete="off" />);
    const input = screen.getByRole("textbox", { name: "Access code" });
    expect(input.getAttribute("type")).toBe("text");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toBe("From your invitation.");
    rerender(<TextField label="Access code" description="From your invitation." error="The access code is not valid." autoComplete="off" />);
    const describedText = (input.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(describedText).toEqual(["From your invitation.", "The access code is not valid."]);
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("buttonClassName", () => {
  it("builds the base, variant, size and block classes that primitives.css styles", () => {
    expect(buttonClassName()).toBe("a11y-button a11y-button--secondary");
    expect(buttonClassName("primary", { size: "lg", block: true })).toBe("a11y-button a11y-button--primary a11y-button--lg a11y-button--block");
    expect(buttonClassName("danger", { size: "sm", className: "stop" })).toBe("a11y-button a11y-button--danger a11y-button--sm stop");
  });

  it("styles every class it can produce", () => {
    const css = readFileSync(join(import.meta.dirname, "primitives.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    for (const name of ["primary", "secondary", "quiet", "danger", "sm", "lg", "block"]) {
      expect(css).toContain(`.a11y-button--${name} {`);
    }
    // Unavailable buttons keep a solid border; a dashed one looked broken.
    const disabled = /\.a11y-button\[aria-disabled="true"\]\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(disabled).toMatch(/border-style:\s*solid/u);
    expect(disabled).toMatch(/cursor:\s*not-allowed/u);
    expect(css).not.toMatch(/dashed/u);
  });
});

describe("axe-core", () => {
  it("reports no WCAG A/AA violations for the primitives in valid and invalid states", async () => {
    const { container } = render(
      <main>
        <h1>Primitives</h1>
        <StatusMessage>
          <strong>Status: </strong>Ready.
        </StatusMessage>
        <ErrorMessage message="Captions could not start." />
        <ErrorMessage message={null} />
        <CheckboxField label="Consent" error="Select the checkbox." />
        <CheckboxField label="Reduce motion" description="Also follows the system setting." />
        <NumberField label="Line height" min={1} max={3} step={0.1} defaultValue={1.5} />
        <SelectField label="Theme" options={[{ value: "light", label: "Light" }]} error="Choose a theme." />
        <TextField label="Access code" error="The access code is not valid." />
      </main>,
    );
    await expectNoAxeViolations(container);
  });
});
