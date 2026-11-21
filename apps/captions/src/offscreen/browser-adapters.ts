/** Real browser implementations of the tab-audio dependencies (offscreen document only). */
import pcm16WorkletUrl from "./pcm16-worklet?worker&url";
import { parsePcm16AudioFrame } from "../audio/audio-frame";
import { CaptionsError } from "../session/session-state";
import type { TabAudioDeps } from "./tab-audio";

const PCM16_PROCESSOR_NAME = "captions-pcm16-capture";

/** Chrome's legacy tab-capture constraint shape. It is not described by lib.dom.d.ts. */
interface ChromeTabAudioConstraints {
  readonly audio: { readonly mandatory: { readonly chromeMediaSource: "tab"; readonly chromeMediaSourceId: string } };
  readonly video: false;
}

export const browserTabAudioDeps: TabAudioDeps = {
  getUserMedia(streamId) {
    const constraints: ChromeTabAudioConstraints = {
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: false,
    };
    // The DOM typings do not model `mandatory`; Chrome requires it for tab capture.
    return navigator.mediaDevices.getUserMedia(constraints as MediaStreamConstraints);
  },

  createAudioContext: () => new AudioContext(),

  async createPcm16Worklet(contextLike, onFrame, onError) {
    const context = contextLike as AudioContext;
    if (!(context instanceof AudioContext)) {
      throw new CaptionsError("capture_unavailable", "AudioContext is not available for PCM processing.");
    }
    await context.audioWorklet.addModule(pcm16WorkletUrl);
    const node = new AudioWorkletNode(context, PCM16_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    // Keep the processor in the rendered graph. It emits silence; audible playback uses the
    // direct source -> destination branch in tab-audio.ts, so audio is neither doubled nor muted.
    node.connect(context.destination);
    node.port.addEventListener("message", (event: MessageEvent<unknown>) => {
      const parsed = parsePcm16AudioFrame(event.data);
      if (parsed.ok) onFrame(parsed.value);
      else onError(new CaptionsError("capture_unavailable", `AudioWorklet emitted an invalid frame: ${parsed.reason}.`));
    });
    node.port.start();
    node.addEventListener("processorerror", (event) => onError(event));
    return { input: node, disconnect: () => node.disconnect() };
  },
};
