export const DEMO_APP_ID = "demo" as const;

const app = document.querySelector<HTMLElement>("#app");

if (app) {
  app.innerHTML = `
    <main>
      <article aria-labelledby="lesson-title">
        <h1 id="lesson-title">Accessibility Suite Demo Lesson</h1>
        <p>This controlled page will host the Reader article and Captions video scenarios.</p>
        <h2>Reader scenario</h2>
        <p>The article intentionally uses semantic headings and paragraphs for deterministic extraction.</p>
        <h2>Captions scenario</h2>
        <p>A licensed HTML5 video will be added by the Captions media-mapping task.</p>
      </article>
    </main>
  `;
}
