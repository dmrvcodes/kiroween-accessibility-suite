/**
 * Holder for a server-side secret (C-3, C-12). Serializing, string-converting or inspecting it
 * yields a placeholder, so an accidentally logged config object cannot leak the value. Only
 * the adapter that needs the secret calls `reveal()`.
 */
const REDACTED = "[redacted]";

export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED;
  }
}
