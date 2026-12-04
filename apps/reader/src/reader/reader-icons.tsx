/**
 * Decorative inline SVG for the Reader app bar. `aria-hidden`, never the only carrier of meaning:
 * it sits next to the visible "Reader" name inside the page heading. Static shapes only.
 */
import type { ReactElement } from "react";

/** An open book with a pumpkin-orange ribbon (the light Kiroween touch shared with Captions). */
export function ReaderMark(): ReactElement {
  return (
    <svg className="reader-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="M3 7.5c4.6-1.6 8.9-1.2 12.4 1.3V27c-3.5-2.4-7.8-2.8-12.4-1.3z" fill="#3b4cc0" />
      <path d="M29 7.5c-4.6-1.6-8.9-1.2-12.4 1.3V27c3.5-2.4 7.8-2.8 12.4-1.3z" fill="#5262d6" />
      <path d="M6 11.2c2.6-.6 5-.4 7 .7M6 15.2c2.6-.6 5-.4 7 .7M19 11.9c2-1.1 4.4-1.3 7-.7M19 15.9c2-1.1 4.4-1.3 7-.7" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" fill="none" />
      <path d="M21 3.5h4.5v11l-2.25-1.9L21 14.5z" fill="#f2862e" />
    </svg>
  );
}
