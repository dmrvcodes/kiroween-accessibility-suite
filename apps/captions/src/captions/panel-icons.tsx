/**
 * Decorative inline SVGs for the side panel. All are `aria-hidden` and never the only carrier of
 * meaning: the phase badge always shows its label as text, and the mark sits next to the "Captions"
 * heading. Static shapes only, no animation.
 */
import type { ReactElement } from "react";
import type { PhaseTone } from "./session-view";

/** A small jack-o'-lantern whose carved face is three caption lines (the light Kiroween touch). */
export function CaptionsMark(): ReactElement {
  return (
    <svg className="captions-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="M15 4.5c0-1.4 1-2.5 2.6-2.5h.6v1.2c-1 .2-1.6.9-1.6 2.3V7h-1.6z" fill="#4f7a3a" />
      <ellipse cx="10.5" cy="18" rx="7.5" ry="10" fill="#d9661c" />
      <ellipse cx="21.5" cy="18" rx="7.5" ry="10" fill="#d9661c" />
      <ellipse cx="16" cy="18" rx="8" ry="11" fill="#f2862e" />
      <rect x="9" y="14" width="5.5" height="2.4" rx="1.2" fill="#2b1406" />
      <rect x="17.5" y="14" width="5.5" height="2.4" rx="1.2" fill="#2b1406" />
      <rect x="9" y="20" width="14" height="2.4" rx="1.2" fill="#2b1406" />
    </svg>
  );
}

/** Shape per tone, so the badge is distinguishable without colour as well as by its text. */
export function PhaseIcon({ tone }: { readonly tone: PhaseTone }): ReactElement {
  return (
    <svg className="a11y-badge__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {tone === "neutral" ? <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" /> : null}
      {tone === "progress" ? (
        <>
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M8 2.5A5.5 5.5 0 0 1 13.5 8H8z" fill="currentColor" />
        </>
      ) : null}
      {tone === "live" ? (
        <>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="3.5" fill="currentColor" />
        </>
      ) : null}
      {tone === "warning" ? (
        <path
          d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3.2H9.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {tone === "danger" ? (
        <>
          <path d="M8 1.8 15 14H1z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M8 6v3.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.8" r="1" fill="currentColor" />
        </>
      ) : null}
    </svg>
  );
}
