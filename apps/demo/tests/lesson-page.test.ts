// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The lesson page (Captions media-time mapping scenario): which media file the single
 * `<video data-captions-demo-media>` plays by default and with `?media=tone`.
 */
const PUBLIC = resolve(import.meta.dirname, "../public");

async function renderLessonPage(search: string): Promise<HTMLVideoElement> {
  window.history.replaceState(null, "", `/${search}`);
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  await import("../src/index");
  const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
  if (video === null) throw new Error("lesson video missing");
  return video;
}

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("demo lesson page", () => {
  it("plays the narrated lesson by default and the tone copy with ?media=tone", async () => {
    expect((await renderLessonPage("")).getAttribute("src")).toBe("media/lesson-narrated.webm");
    expect((await renderLessonPage("?media=tone")).getAttribute("src")).toBe("media/lesson.webm");
  });

  it("references committed media files that exist", async () => {
    for (const search of ["", "?media=tone"]) {
      const src = (await renderLessonPage(search)).getAttribute("src") ?? "";
      expect(existsSync(resolve(PUBLIC, src)), src).toBe(true);
    }
  });

  it("names the page, both scenarios and the Reader article link, with one observed video (Task 15.d)", async () => {
    const video = await renderLessonPage("");
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelector("h1")?.textContent).toBe("Accessibility Suite Demo Lesson");
    expect([...document.querySelectorAll("main h2")].map((heading) => heading.textContent)).toEqual(["Captions scenario", "Reader scenario"]);
    expect(document.querySelectorAll("[data-captions-demo-media]")).toHaveLength(1);
    expect(video.getAttribute("aria-labelledby")).toBe("video-title");
    expect(document.querySelector("nav[aria-label='Demo pages'] a[aria-current='page']")?.getAttribute("href")).toBe("/");
    const articleLinks = [...document.querySelectorAll<HTMLAnchorElement>("main a[href='/article.html']")];
    expect(articleLinks.some((link) => link.textContent?.includes("Open the article"))).toBe(true);
  });

  it("says a speech provider can caption the default audio, and that the tone copy is not speech", async () => {
    await renderLessonPage("");
    expect(document.querySelector("#video-note")?.textContent).toMatch(/spoken lesson/);
    await renderLessonPage("?media=tone");
    expect(document.querySelector("#video-note")?.textContent).toMatch(/not speech/);
  });
});
