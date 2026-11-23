/**
 * Process-wide concurrent stream slots (C-12). Per-grant limits are Task 6; this bound keeps a
 * single gateway process from opening unbounded provider streams.
 */
export interface SessionSlot {
  /** Idempotent. */
  release(): void;
}

export interface SessionRegistry {
  /** Returns null when every slot is taken. */
  tryReserve(): SessionSlot | null;
  readonly active: number;
}

export function createSessionRegistry(capacity: number): SessionRegistry {
  let active = 0;
  return {
    tryReserve() {
      if (active >= capacity) return null;
      active += 1;
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          active -= 1;
        },
      };
    },
    get active() {
      return active;
    },
  };
}
