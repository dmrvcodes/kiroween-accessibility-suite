/**
 * Minimal RFC 6455 framing for the loopback fake gateway, so task 1 needs no extra dependency.
 * Supports text, binary, continuation, ping, pong and close; enforces a maximum message size.
 */
import { createHash } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function acceptKey(clientKey: string): string {
  return createHash("sha1").update(clientKey + WS_GUID).digest("base64");
}

export type Frame =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary"; readonly byteLength: number }
  | { readonly kind: "ping"; readonly payload: Buffer }
  | { readonly kind: "pong" }
  | { readonly kind: "close" };

export class FrameTooLargeError extends Error {
  constructor() {
    super("WebSocket message exceeds the maximum size.");
    this.name = "FrameTooLargeError";
  }
}

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

/** Incremental decoder for masked client frames. */
export class FrameDecoder {
  readonly #maxMessageBytes: number;
  #buffer: Buffer = Buffer.alloc(0);
  #fragments: Buffer[] = [];
  #fragmentOpcode: number | null = null;
  #fragmentBytes = 0;

  constructor(maxMessageBytes: number) {
    this.#maxMessageBytes = maxMessageBytes;
  }

  /** Throws `FrameTooLargeError` or `ProtocolError`; the caller must close the connection. */
  push(chunk: Buffer): Frame[] {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const frames: Frame[] = [];
    for (;;) {
      const frame = this.#next();
      if (frame === null) return frames;
      if (frame !== "partial-message") frames.push(frame);
    }
  }

  #next(): Frame | "partial-message" | null {
    const buf = this.#buffer;
    if (buf.length < 2) return null;
    const first = buf.readUInt8(0);
    const second = buf.readUInt8(1);
    const fin = (first & 0x80) !== 0;
    const opcode = first & 0x0f;
    if ((second & 0x80) === 0) throw new ProtocolError("Client frames must be masked.");
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buf.length < 4) return null;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) return null;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(this.#maxMessageBytes)) throw new FrameTooLargeError();
      length = Number(big);
      offset = 10;
    }
    if (length > this.#maxMessageBytes) throw new FrameTooLargeError();
    if (buf.length < offset + 4 + length) return null;

    const mask = buf.subarray(offset, offset + 4);
    const payload = Buffer.from(buf.subarray(offset + 4, offset + 4 + length));
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
    }
    this.#buffer = buf.subarray(offset + 4 + length);

    switch (opcode) {
      case 0x8:
        return { kind: "close" };
      case 0x9:
        return { kind: "ping", payload };
      case 0xa:
        return { kind: "pong" };
      case 0x0:
      case 0x1:
      case 0x2:
        return this.#data(opcode, fin, payload);
      default:
        throw new ProtocolError(`Unsupported opcode ${opcode}.`);
    }
  }

  #data(opcode: number, fin: boolean, payload: Buffer): Frame | "partial-message" {
    if (opcode === 0x0) {
      if (this.#fragmentOpcode === null) throw new ProtocolError("Unexpected continuation frame.");
    } else {
      if (this.#fragmentOpcode !== null) throw new ProtocolError("Interleaved data frames.");
      this.#fragmentOpcode = opcode;
    }
    this.#fragmentBytes += payload.length;
    if (this.#fragmentBytes > this.#maxMessageBytes) throw new FrameTooLargeError();
    this.#fragments.push(payload);
    if (!fin) return "partial-message";

    const message = Buffer.concat(this.#fragments);
    const messageOpcode = this.#fragmentOpcode;
    this.#fragments = [];
    this.#fragmentOpcode = null;
    this.#fragmentBytes = 0;
    return messageOpcode === 0x1
      ? { kind: "text", text: message.toString("utf8") }
      : { kind: "binary", byteLength: message.length };
  }
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 0x10000) {
    header = Buffer.alloc(4);
    header.writeUInt8(0x80 | opcode, 0);
    header.writeUInt8(126, 1);
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header.writeUInt8(0x80 | opcode, 0);
    header.writeUInt8(127, 1);
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

export const encodeText = (text: string): Buffer => encodeFrame(0x1, Buffer.from(text, "utf8"));
export const encodePong = (payload: Buffer): Buffer => encodeFrame(0xa, payload);

export function encodeClose(code: number, reason: string): Buffer {
  const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
  payload.writeUInt16BE(code, 0);
  payload.write(reason, 2, "utf8");
  return encodeFrame(0x8, payload);
}
