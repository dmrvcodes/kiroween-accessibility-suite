/**
 * React binding for `reduceAnnouncement`. Returns the text to render inside a polite live
 * region. A change of `supersedeKey` (for example the number of finalized captions) is applied
 * before the new `text`, so provisional text pending at the moment a caption becomes final is
 * dropped. The timer is cleared on unmount.
 */
import { useEffect, useRef, useState } from "react";
import { INITIAL_ANNOUNCEMENT_STATE, reduceAnnouncement, type AnnouncementInput, type AnnouncementState } from "./announcement-throttle";

export function useThrottledAnnouncement(text: string, intervalMs: number, supersedeKey: number = 0): string {
  const [announced, setAnnounced] = useState("");
  const stateRef = useRef<AnnouncementState>(INITIAL_ANNOUNCEMENT_STATE);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const supersedeRef = useRef(supersedeKey);

  useEffect(() => {
    const apply = (input: AnnouncementInput): void => {
      const step = reduceAnnouncement(stateRef.current, input, intervalMs);
      stateRef.current = step.state;
      if (step.announce !== null) setAnnounced(step.announce);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (step.wakeAt !== null) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          apply({ kind: "tick", at: Date.now() });
        }, Math.max(0, step.wakeAt - Date.now()));
      }
    };
    const now = Date.now();
    if (supersedeRef.current !== supersedeKey) {
      supersedeRef.current = supersedeKey;
      apply({ kind: "supersede", at: now });
    }
    apply({ kind: "update", text, at: now });
  }, [text, supersedeKey, intervalMs]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  return announced;
}
