import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { ExtractionCandidate, PageExtractionResult } from "../src/extraction/contract";
import { extractFromWindow } from "../src/extraction/extract-page";
import { MAX_BLOCK_TEXT_LENGTH, MAX_BLOCKS } from "../src/extraction/limits";
import { mapReadableContent } from "../src/extraction/map-readable-content";
import { sanitizeContent, type DomWindow } from "../src/extraction/sanitize-content";
import { isSupportedContentType, isSupportedPageUrl } from "../src/extraction/supported-page";

const DEMO_URL = "http://127.0.0.1:5173/article.html";
const DEMO_HTML = readFileSync(new URL("../../demo/article.html", import.meta.url), "utf8");

function pageWindow(html: string, url = "https://lesson.example/page"): DomWindow {
  return new JSDOM(html, { url }).window as unknown as DomWindow;
}

function selectContents(win: DomWindow, element: Element): void {
  const range = win.document.createRange();
  range.selectNodeContents(element);
  const selection = win.getSelection();
  if (selection === null) throw new Error("jsdom selection is unavailable");
  selection.removeAllRanges();
  selection.addRange(range);
}

function candidate(result: PageExtractionResult, mode: ExtractionCandidate["mode"]): ExtractionCandidate {
  if (result.status !== "extracted") throw new Error(`expected extraction, got ${result.error}`);
  const found = result.candidates.find((entry) => entry.mode === mode);
  if (found === undefined) throw new Error(`no ${mode} candidate`);
  return found;
}

/** Long, article-like paragraphs so Readability treats the surrounding container as the article. */
const FILLER = Array.from(
  { length: 4 },
  (_, index) =>
    `<p>Paragraph ${index + 1} explains how captions are produced, checked, corrected and read by learners, with enough words, commas and sentences for article detection to score it as real content.</p>`,
).join("");

function article(inner: string, title = "Hostile lesson"): string {
  return `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><article><h1>${title}</h1>${FILLER}${inner}${FILLER}</article></main></body></html>`;
}

describe("demo article extraction (R-1)", () => {
  it("keeps the article's headings, paragraphs, lists, quotation and safe links and drops the page chrome", () => {
    const result = extractFromWindow(pageWindow(DEMO_HTML, DEMO_URL));
    expect(result).toMatchObject({ status: "extracted", sourceUrl: DEMO_URL });
    if (result.status !== "extracted") return;
    expect(result.candidates.map((entry) => entry.mode)).toEqual(["article"]);
    const { title, blocks } = candidate(result, "article");
    expect(title).toBe("How Live Captions Work");

    const headings = blocks.flatMap((block) => (block.kind === "heading" ? [[block.level, block.text]] : []));
    expect(headings).toEqual([
      [1, "How Live Captions Work"],
      [2, "From sound to text"],
      [3, "Provisional and final text"],
      [3, "When audio is missing"],
      [2, "Reading captions comfortably"],
      [2, "Further reading"],
    ]);
    const items = blocks.filter((block) => block.kind === "list-item").map((block) => block.text);
    expect(items).toHaveLength(8);
    expect(items[0]).toBe("The browser captures audio from the tab you chose.");
    expect(items[7]).toBe("a way to jump back to the matching point in the video.");
    expect(blocks.filter((block) => block.kind === "quote").map((block) => block.text)).toEqual([
      "A caption that arrives late but is marked clearly is more useful than a fast caption the reader cannot trust.",
    ]);
    const links = blocks.flatMap((block) => block.links ?? []);
    expect(links).toEqual([
      { text: "captions and transcripts", href: "https://www.w3.org/WAI/media/av/captions/" },
      { text: "WCAG 2.2 specification", href: "https://www.w3.org/TR/WCAG22/" },
      { text: "lesson video", href: "http://127.0.0.1:5173/" },
    ]);

    const allText = JSON.stringify(result);
    for (const chrome of ["Advertisement", "Upgrade to Premium", "Claim offer", "Win a free webcam", "Ad placeholder", "Related links", "cookies", "MIT licence", "Lesson video", "javascript:"]) {
      expect(allText).not.toContain(chrome);
    }
  });

  it("offers the selection and the article when the user selected text", () => {
    const win = pageWindow(DEMO_HTML, DEMO_URL);
    const list = win.document.querySelector("ol");
    if (list === null) throw new Error("demo list missing");
    selectContents(win, list);
    const result = extractFromWindow(win);
    if (result.status !== "extracted") throw new Error("expected extraction");
    expect(result.candidates.map((entry) => entry.mode)).toEqual(["selection", "article"]);
    expect(candidate(result, "selection")).toEqual({
      mode: "selection",
      title: "Selection from How Live Captions Work – Accessibility Suite Demo Article",
      blocks: [
        { kind: "list-item", text: "The browser captures audio from the tab you chose." },
        { kind: "list-item", text: "The audio is converted to a simple, uncompressed format." },
        { kind: "list-item", text: "Small frames are streamed to the speech service." },
        { kind: "list-item", text: "The service returns provisional and final text with timestamps." },
      ],
    });
  });

  it("maps a selection inside one paragraph to a paragraph and resolves relative links", () => {
    const win = pageWindow(`<!doctype html><title>T</title><p id="p">Read <a href="/next">the next lesson</a> soon.</p>`);
    const paragraph = win.document.getElementById("p");
    if (paragraph === null) throw new Error("fixture missing");
    selectContents(win, paragraph);
    expect(candidate(extractFromWindow(win), "selection").blocks).toEqual([
      { kind: "paragraph", text: "Read the next lesson soon.", links: [{ text: "the next lesson", href: "https://lesson.example/next" }] },
    ]);
  });

  it("never changes the source page or the user's selection", () => {
    const win = pageWindow(DEMO_HTML, DEMO_URL);
    const quote = win.document.querySelector("blockquote");
    if (quote === null) throw new Error("demo quote missing");
    selectContents(win, quote);
    const before = win.document.documentElement.outerHTML;
    const selectionBefore = win.getSelection()?.toString();
    const result = extractFromWindow(win);
    expect(result.status).toBe("extracted");
    expect(win.document.documentElement.outerHTML).toBe(before);
    expect(win.getSelection()?.toString()).toBe(selectionBefore);
    expect(win.getSelection()?.rangeCount).toBe(1);
  });
});

describe("malicious markup (R-2)", () => {
  // Every payload carries PWNED in executable or hidden positions only; visible safe text uses other words.
  const CORPUS = [
    `<script>window.PWNED = 1</script>`,
    `<p>Image test <img src="x" onerror="PWNED()"> done.</p>`,
    `<svg onload="PWNED()"><script>PWNED</script><text>PWNED svg text</text></svg>`,
    `<p><a href="javascript:PWNED()">script link</a> and <a href=" JaVa&#x09;ScRiPt:PWNED()">obfuscated link</a>.</p>`,
    `<p><a href="data:text/html;base64,UFdORUQ=">data link</a> and <a href="vbscript:PWNED">vb link</a>.</p>`,
    `<iframe src="https://evil.example/PWNED" srcdoc="&lt;script&gt;PWNED&lt;/script&gt;"></iframe>`,
    `<p style="background:url(javascript:PWNED)">Styled words stay.</p>`,
    `<div style="width: expression(PWNED())">Expression words stay.</div>`,
    `<template><img src="x" onerror="PWNED()"><p>PWNED template</p></template>`,
    `<noscript><p title="</noscript><img src=x onerror=PWNED()>">noscript</p></noscript>`,
    `<math><mtext><table><mglyph><style><img src=x onerror=PWNED()></style></mglyph></table></mtext></math>`,
    `<form action="https://evil.example/PWNED"><input type="password" value="PWNED-secret"><input type="hidden" value="PWNED"><button>PWNED button</button><textarea>PWNED</textarea><select><option>PWNED</option></select></form>`,
    `<object data="https://evil.example/PWNED"></object><embed src="https://evil.example/PWNED">`,
    `<p onclick="PWNED()" onmouseover="PWNED()">Clickable words stay.</p>`,
    `<p hidden>PWNED hidden</p><p aria-hidden="true">PWNED aria hidden</p>`,
    `<style>p { color: red } /* PWNED */</style><link rel="stylesheet" href="https://evil.example/PWNED.css">`,
    `<p>Literal text &lt;script&gt;stays text&lt;/script&gt; here.</p>`,
  ].join("\n");

  function expectSafe(result: PageExtractionResult): void {
    if (result.status !== "extracted") throw new Error(`expected extraction, got ${result.error}`);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("PWNED");
    for (const entry of result.candidates) {
      for (const block of entry.blocks) {
        expect(Object.keys(block).every((key) => ["kind", "level", "text", "links"].includes(key))).toBe(true);
        for (const link of block.links ?? []) expect(new URL(link.href).protocol).toMatch(/^https?:$/);
      }
    }
  }

  it("article mode returns only plain text and http(s) links", () => {
    const result = extractFromWindow(pageWindow(article(CORPUS)));
    expectSafe(result);
    const text = candidate(result, "article").blocks.map((block) => block.text).join("\n");
    expect(text).toContain("Clickable words stay.");
    expect(text).toContain("Literal text <script>stays text</script> here.");
  });

  it("selection mode, which skips Readability, is equally safe", () => {
    const win = pageWindow(article(CORPUS));
    selectContents(win, win.document.body);
    const result = extractFromWindow(win);
    expectSafe(result);
    const blocks = candidate(result, "selection").blocks;
    const texts = blocks.map((block) => block.text);
    for (const kept of ["Styled words stay.", "Expression words stay.", "Clickable words stay.", "Image test done."]) expect(texts).toContain(kept);
    const linkBlock = blocks.find((block) => block.text.startsWith("script link"));
    expect(linkBlock).toEqual({ kind: "paragraph", text: "script link and obfuscated link." });
    expect(blocks.find((block) => block.text.startsWith("data link"))).toEqual({ kind: "paragraph", text: "data link and vb link." });
  });

  it("the sanitizer keeps only allowlisted elements and http(s) or relative hrefs", () => {
    const win = pageWindow("<!doctype html><title>x</title>");
    const container = win.document.implementation.createHTMLDocument("").createElement("div");
    container.innerHTML = `${CORPUS}<p><a href="https://safe.example/" class="c" id="i" data-x="1" aria-label="l" target="_blank">safe</a></p>`;
    const fragment = sanitizeContent(win, container);
    const elements = Array.from(fragment.querySelectorAll("*"));
    for (const tag of ["script", "style", "iframe", "img", "svg", "math", "template", "noscript", "form", "input", "button", "textarea", "select", "object", "embed", "link"]) {
      expect(fragment.querySelector(tag)).toBeNull();
    }
    for (const element of elements) {
      const names = element.getAttributeNames();
      expect(names.every((name) => name === "href")).toBe(true);
      const href = element.getAttribute("href");
      if (href !== null) expect(href).not.toMatch(/^\s*(javascript|data|vbscript):/i);
    }
    expect(Array.from(fragment.querySelectorAll("a"), (anchor) => anchor.getAttribute("href"))).toEqual([null, null, null, null, "https://safe.example/"]);
  });
});

describe("empty, oversized and unsupported pages (R-1)", () => {
  it("reports no readable content instead of returning an empty document", () => {
    for (const html of [
      `<!doctype html><title>Empty</title><body></body>`,
      `<!doctype html><title>Blank</title><body><p>   </p><div>\u00a0</div><script>var x = "hidden";</script></body>`,
      `<!doctype html><title>Form</title><body><form><input type="password"><button>Sign in</button></form></body>`,
    ]) {
      expect(extractFromWindow(pageWindow(html))).toEqual({ status: "failed", protocolVersion: 1, error: "no_readable_content" });
    }
  });

  it("falls back to the article when the selection has no text", () => {
    const win = pageWindow(article(""));
    const range = win.document.createRange();
    range.setStart(win.document.body, 0);
    range.collapse(true);
    win.getSelection()?.addRange(range);
    const result = extractFromWindow(win);
    expect(result.status === "extracted" && result.candidates.map((entry) => entry.mode)).toEqual(["article"]);
  });

  it("reports content_too_large for an oversized block or too many blocks", () => {
    const huge = `<p>${"word ".repeat(MAX_BLOCK_TEXT_LENGTH / 5 + 1)}</p>`;
    expect(extractFromWindow(pageWindow(article(huge)))).toEqual({ status: "failed", protocolVersion: 1, error: "content_too_large" });

    const win = pageWindow("<!doctype html><title>x</title>");
    const many = win.document.createElement("div");
    many.innerHTML = "<p>Item</p>".repeat(MAX_BLOCKS + 1);
    expect(mapReadableContent(many, "https://lesson.example/")).toEqual({ ok: false, error: "content_too_large" });
    many.innerHTML = "<p>Item</p>".repeat(MAX_BLOCKS);
    expect(mapReadableContent(many, "https://lesson.example/")).toMatchObject({ ok: true });
  });

  it("refuses non-web pages before and during extraction", () => {
    for (const url of [
      undefined,
      "chrome://extensions/",
      "edge://settings/",
      "about:blank",
      "chrome-extension://abcdefghijklmnop/reader.html",
      "file:///Users/learner/lesson.html",
      "view-source:https://lesson.example/",
      "data:text/html,<p>x</p>",
      "https://chromewebstore.google.com/detail/reader/abc",
      "https://chrome.google.com/webstore/detail/abc",
      "https://microsoftedge.microsoft.com/addons/detail/abc",
      "not a url",
    ]) {
      expect(isSupportedPageUrl(url)).toBe(false);
    }
    for (const url of ["https://lesson.example/a", DEMO_URL, "https://chrome.google.com/search"]) expect(isSupportedPageUrl(url)).toBe(true);
    expect(isSupportedContentType("application/pdf")).toBe(false);
    expect(isSupportedContentType("text/plain")).toBe(false);
    expect(isSupportedContentType("text/html")).toBe(true);
    expect(extractFromWindow(pageWindow(article(""), "file:///Users/learner/lesson.html"))).toEqual({
      status: "failed",
      protocolVersion: 1,
      error: "unsupported_page",
    });
  });
});
