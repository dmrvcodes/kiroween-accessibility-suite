// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the structure Reader extraction tests and the Reader acceptance scenario rely on
 * (Reader R-1, R-3, R-4). Parsed with DOMParser, so no page script runs.
 */
// Path-based: the jsdom environment replaces the global URL, which node:fs rejects.
const html = readFileSync(resolve(import.meta.dirname, "../article.html"), "utf8");
const page = new DOMParser().parseFromString(html, "text/html");
const article = page.querySelector("main article");

function texts(selector: string, root: ParentNode): string[] {
  return [...root.querySelectorAll(selector)].map((node) => node.textContent?.trim() ?? "");
}

describe("demo article page", () => {
  it("has a titled page with one main landmark containing the article", () => {
    expect(page.title).toContain("How Live Captions Work");
    expect(page.querySelectorAll("main")).toHaveLength(1);
    expect(article).not.toBeNull();
  });

  it("keeps an h1–h3 hierarchy inside the article", () => {
    expect(article && texts("h1, h2, h3", article)).toEqual([
      "How Live Captions Work",
      "From sound to text",
      "Provisional and final text",
      "When audio is missing",
      "Reading captions comfortably",
      "Further reading",
    ]);
  });

  it("contains ordered and unordered lists, an attributed quotation and only http(s) or same-site links", () => {
    if (!article) throw new Error("article missing");
    expect(article.querySelectorAll("ol > li").length).toBeGreaterThanOrEqual(3);
    expect(article.querySelectorAll("ul > li").length).toBeGreaterThanOrEqual(3);
    expect(article.querySelector("blockquote cite")?.textContent).toBeTruthy();
    const hrefs = [...article.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "");
    expect(hrefs.length).toBeGreaterThanOrEqual(3);
    for (const href of hrefs) expect(href).toMatch(/^(https:\/\/|\/)/);
  });

  it("keeps hostile fixtures and page chrome outside the article", () => {
    if (!article) throw new Error("article missing");
    expect(article.querySelector("[onclick], iframe, script, a[href^='javascript:']")).toBeNull();
    const aside = page.querySelector("aside");
    expect(aside?.querySelector("[onclick]")).not.toBeNull();
    expect(aside?.querySelector("a[href^='javascript:']")).not.toBeNull();
    expect(aside?.querySelector("iframe[sandbox]")).not.toBeNull();
    expect(page.querySelector("header nav")).not.toBeNull();
    expect(page.querySelector("[aria-label='Cookie notice']")).not.toBeNull();
    expect(page.querySelector("body > footer")).not.toBeNull();
  });
});
