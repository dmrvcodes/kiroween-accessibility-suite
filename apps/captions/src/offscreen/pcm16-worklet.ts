import { floatSampleToPcm16 } from "../audio/pcm16";

declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(inputs: readonly (readonly Float32Array[])[]): boolean;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

const PROCESSOR_NAME = "captions-pcm16-capture";
const FRAME_DURATION_MS = 20;

/** Downmixes the captured tab to mono and posts transferable 20 ms PCM16 frames. */
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  readonly #frameSamples = Math.max(1, Math.round((sampleRate * FRAME_DURATION_MS) / 1000));
  #buffer = new ArrayBuffer(this.#frameSamples * 2);
  #view = new DataView(this.#buffer);
  #offset = 0;
  #seq = 0;
  #startSample = 0;

  process(inputs: readonly (readonly Float32Array[])[]): boolean {
    const channels = inputs[0];
    const first = channels?.[0];
    if (channels === undefined || first === undefined) return true;

    for (let sampleIndex = 0; sampleIndex < first.length; sampleIndex += 1) {
      let mono = 0;
      for (const channel of channels) mono += channel[sampleIndex] ?? 0;
      mono /= channels.length;
      this.#view.setInt16(this.#offset * 2, floatSampleToPcm16(mono), true);
      this.#offset += 1;

      if (this.#offset === this.#frameSamples) this.#emitFrame();
    }
    return true;
  }

  #emitFrame(): void {
    const pcm = this.#buffer;
    this.port.postMessage(
      {
        type: "pcm16.frame",
        seq: this.#seq,
        startSample: this.#startSample,
        sampleCount: this.#frameSamples,
        sampleRateHz: sampleRate,
        pcm,
      },
      [pcm],
    );
    this.#seq += 1;
    this.#startSample += this.#frameSamples;
    this.#buffer = new ArrayBuffer(this.#frameSamples * 2);
    this.#view = new DataView(this.#buffer);
    this.#offset = 0;
  }
}

registerProcessor(PROCESSOR_NAME, Pcm16CaptureProcessor);
