/** Injected clock and timers so session limits are testable without sleeps. */
export type CancelTimer = () => void;

export interface Scheduler {
  now(): number;
  /** Returns a function that cancels the timer; cancelling twice is harmless. */
  setTimeout(callback: () => void, delayMs: number): CancelTimer;
}

export const systemScheduler: Scheduler = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
};
