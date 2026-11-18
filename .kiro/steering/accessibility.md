# Accessibility requirements

Treat accessibility as product behavior and acceptance criteria, not final polish. Target WCAG 2.2 AA for extension-owned interfaces.

## Interaction

- Every action must work with a keyboard.
- Use native elements before custom ARIA widgets.
- Keep focus visible and predictable.
- Opening a view must place focus on its heading or first meaningful control according to the scenario.
- Closing a dialog or transient view must restore focus to the trigger.
- Provide keyboard shortcuts only when they do not conflict with browser or assistive-technology shortcuts. Make them discoverable and configurable where possible.
- Never use drag-only, hover-only or color-only interactions.

## Visual presentation

- Support browser zoom to 400% without losing information or requiring two-dimensional scrolling for ordinary text.
- Use relative units and allow text to reflow.
- Meet contrast requirements for text, controls, focus indicators and meaningful graphics.
- Keep line length, line height, paragraph spacing and content width configurable in Reader.
- Honor `prefers-reduced-motion`; no essential information may depend on animation.
- Do not replace established focus outlines unless the replacement is at least as visible.

## Screen readers and dynamic content

- Every control needs a stable accessible name.
- Associate validation and error messages programmatically with their controls.
- Announce session status, search result counts and failures through appropriate live regions without moving focus.
- Do not announce every interim caption update by default. Provide a deliberate mode for live screen-reader announcements.
- Finalized captions and transcript entries must use semantic reading order.
- Page title and main heading must identify the current application and document.

## Captions

- Show interim text visually distinct from final text without relying on color alone.
- Allow font size, foreground, background and panel position to be adjusted.
- Preserve the transcript when the visible panel closes, while capture remains explicitly active.
- Display capture, reconnecting, stopped and gap states in text.
- Never hide uncertainty or dropped audio.

## Reader speech

- Speech begins only after user action.
- Provide play/pause, previous/next paragraph, speed, voice and stop controls.
- Keep the currently spoken block programmatically identifiable and visually highlighted.
- Do not steal focus as speech advances.
- Stop speech when the document is closed or the user presses Stop.

## Validation

Automated checks support manual evaluation. For every complete user flow, perform:

1. keyboard-only testing;
2. 200% and 400% zoom testing;
3. axe-core scan of stable views;
4. VoiceOver on macOS and NVDA on Windows for the primary path;
5. testing with representative users before submission.

Record known limitations honestly in the README and Devpost submission.
