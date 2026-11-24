import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { validateDocument } from "@accessibility/core";
import { createOpenRequests } from "../src/background/open-requests";
import { extractTab, type ExtractTabDependencies } from "../src/background/extract-tab";
import { extractFromWindow } from "../src/extraction/extract-page";
import type { DomWindow } from "../src/extraction/sanitize-content";
import { resolveOpenRequest } from "../src/reader/open-request";

const URL_OK = "https://lesson.example/article";
const NOW = "2026-11-24T08:00:00.000Z";

function extracted(overrides: Record<string, unknown> = {}, candidate: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: "extracted",
    protocolVersion: 1,
    sourceUrl: URL_OK,
    candidates: [
      {
        mode: "article",
        title: "Lesson",
        blocks: [
          { kind: "heading", level: 1, text: "Lesson" },
          { kind: "paragraph", text: "See the guide.", links: [{ text: "the guide", href: "https://lesson.example/guide" }] },
        ],
        ...candidate,
      },
    ],
    ...overrides,
  };
}

function deps(runExtraction: ExtractTabDependencies["runExtraction"], reports: unknown[] = []): ExtractTabDependencies {
  let next = 0;
  return {
    runExtraction,
    newDocumentId: () => `doc-${++next}`,
    clock: { now: () => new Date(NOW) },
    report: (error) => reports.push(error),
  };
}

describe("extractTab (R-1, R-2)", () => {
  it("builds validated web-page documents with source-ordered block IDs", async () => {
    const content = await extractTab({ id: 3, url: URL_OK }, deps(() => Promise.resolve(extracted())));
    expect(content).toEqual({
      status: "ready",
      choices: [
        {
          mode: "article",
          document: {
            schemaVersion: 1,
            id: "doc-1",
            title: "Lesson",
            createdAt: NOW,
            updatedAt: NOW,
            blocks: [
              { id: "doc-1:1", kind: "heading", level: 1, text: "Lesson", source: { sourceUrl: URL_OK, sourceType: "web-page" } },
              {
                id: "doc-1:2",
                kind: "paragraph",
                text: "See the guide.",
                links: [{ text: "the guide", href: "https://lesson.example/guide" }],
                source: { sourceUrl: URL_OK, sourceType: "web-page" },
              },
            ],
          },
        },
      ],
    });
    if (content.status === "ready") expect(validateDocument(content.choices[0]?.document).ok).toBe(true);
  });

  it("does not inject into unsupported tabs", async () => {
    const calls: number[] = [];
    const run = (tabId: number) => {
      calls.push(tabId);
      return Promise.resolve(extracted());
    };
    for (const tab of [{ id: 1, url: "chrome://extensions/" }, { id: 1, url: "edge://settings" }, { id: 1, url: "file:///a.html" }, { id: 1 }, { url: URL_OK }]) {
      expect(await extractTab(tab, deps(run))).toEqual({ status: "failed", error: "unsupported_page" });
    }
    expect(calls).toEqual([]);
  });

  it("maps injection rejection, timeouts and page failures to typed errors", async () => {
    const reports: unknown[] = [];
    expect(await extractTab({ id: 1, url: URL_OK }, deps(() => Promise.reject(new Error("Cannot access contents of the page")), reports))).toEqual({
      status: "failed",
      error: "injection_failed",
    });
    const hanging = { ...deps(() => new Promise<never>(() => undefined), reports), timeoutMs: 5 };
    expect(await extractTab({ id: 1, url: URL_OK }, hanging)).toEqual({ status: "failed", error: "extraction_failed" });
    expect(reports).toHaveLength(2);
    expect(
      await extractTab({ id: 1, url: URL_OK }, deps(() => Promise.resolve({ status: "failed", protocolVersion: 1, error: "no_readable_content" }))),
    ).toEqual({ status: "failed", error: "no_readable_content" });
  });

  it("rejects tampered or malformed payloads as invalid_payload", async () => {
    const tampered: unknown[] = [
      undefined,
      null,
      "<p>html</p>",
      extracted({ protocolVersion: 2 }),
      extracted({ sourceUrl: "javascript:alert(1)" }),
      extracted({ sourceUrl: "file:///etc/passwd" }),
      extracted({ html: "<script>x</script>" }),
      extracted({ candidates: [] }),
      extracted({}, { blocks: [] }),
      extracted({}, { title: "   " }),
      extracted({}, { mode: "page" }),
      extracted({}, { html: "<b>x</b>" }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x", html: "<img src=x onerror=alert(1)>" }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x", onclick: "alert(1)" }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "   " }] }),
      extracted({}, { blocks: [{ kind: "caption", text: "x" }] }),
      extracted({}, { blocks: [{ kind: "heading", level: 7, text: "x" }] }),
      extracted({}, { blocks: [{ kind: "paragraph", level: 2, text: "x" }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x", links: [{ text: "x", href: "javascript:alert(1)" }] }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x", links: [{ text: "x", href: "data:text/html,x" }] }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x", links: [{ text: "x", href: "https://a.example/", target: "_self" }] }] }),
      extracted({}, { blocks: [{ kind: "paragraph", text: "x".repeat(20_001) }] }),
      extracted({ candidates: [extracted().candidates, extracted().candidates].flat() }),
      { status: "failed", protocolVersion: 1, error: "invalid_payload" },
    ];
    for (const payload of tampered) {
      expect(await extractTab({ id: 1, url: URL_OK }, deps(() => Promise.resolve(payload)))).toEqual({ status: "failed", error: "invalid_payload" });
    }
  });

  it("delivers the demo article from the page through the service worker to the Reader page", async () => {
    const html = readFileSync(new URL("../../demo/article.html", import.meta.url), "utf8");
    const demoUrl = "http://127.0.0.1:5173/article.html";
    const win = new JSDOM(html, { url: demoUrl }).window as unknown as DomWindow;
    // structuredClone mirrors the copy executeScript makes of the injection result.
    const content = await extractTab({ id: 9, url: demoUrl }, deps(() => Promise.resolve(structuredClone(extractFromWindow(win)))));
    const requestId = "6f1c2d3e-4b5a-4c6d-8e7f-8091a2b3c4d5";
    const requests = createOpenRequests(() => requestId);
    requests.register(9, content);
    const state = await resolveOpenRequest(`?request=${requestId}`, (message) => {
      const answer = requests.answer(structuredClone(message));
      return Promise.resolve(answer.kind === "reply" ? structuredClone(answer.reply) : undefined);
    });
    expect(state.status).toBe("opened");
    if (state.status !== "opened" || state.content.status !== "ready") throw new Error("expected a ready document");
    const doc = state.content.choices[0]?.document;
    expect(doc?.title).toBe("How Live Captions Work");
    expect(doc?.blocks.every((block) => block.source.sourceUrl === demoUrl && block.source.sourceType === "web-page")).toBe(true);
    expect(new Set(doc?.blocks.map((block) => block.id)).size).toBe(doc?.blocks.length);
  });
});
