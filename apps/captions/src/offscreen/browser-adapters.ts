/** Real browser implementations of the tab-audio dependencies (offscreen document only). */
import { CaptionsError } from "../session/session-state";
import type { RecorderLike, TabAudioDeps } from "./tab-audio";

const RECORDER_TIMESLICE_MS = 250;
const PREFERRED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm"] as const;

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

  createRecorder(stream, onChunk, onError): RecorderLike {
    if (!(stream instanceof MediaStream)) {
      throw new CaptionsError("capture_unavailable", "Captured stream is not a MediaStream.");
    }
    if (typeof MediaRecorder === "undefined") {
      throw new CaptionsError("capture_unavailable", "MediaRecorder is not available in this browser.");
    }
    const mimeType = PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    // Only the audio track is recorded; chunks stay in memory and go straight to the socket.
    const audioOnly = new MediaStream(stream.getAudioTracks());
    const recorder =
      mimeType === undefined ? new MediaRecorder(audioOnly) : new MediaRecorder(audioOnly, { mimeType });
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) onChunk(event.data);
    });
    recorder.addEventListener("error", (event) => onError(event));
    return {
      mimeType: recorder.mimeType,
      start: () => recorder.start(RECORDER_TIMESLICE_MS),
      stop: () => {
        if (recorder.state !== "inactive") recorder.stop();
      },
    };
  },
};
