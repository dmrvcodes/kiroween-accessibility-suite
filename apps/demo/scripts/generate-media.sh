#!/bin/sh
# Generates the demo lesson media for the Captions media-time mapping scenario (Captions Task 12).
#
#   sh scripts/generate-media.sh                    # committed media: public/media/lesson.webm
#   sh scripts/generate-media.sh --local-narration  # private narrated copy (never committed)
#
# Committed media (see CONTENT-RIGHTS.md): every frame and sample is synthesized by FFmpeg's
# built-in lavfi sources from the formulas below. No recording, voice, image, font or third-party
# clip is used, so the output is project work under the repository's MIT licence.
# - Video: `testsrc2` (FFmpeg's generated test pattern, which shows a running time counter, so
#   source navigation can be checked by eye), 640x360, 5 frames per second.
# - Audio: a 220 Hz tone, on for 2.5 s and off for 1.5 s in every 4 s, with a slow pitch wobble.
#   It is "speech-like" only in rhythm. The repository's fake speech provider produces captions
#   from audio duration, so it captions this track; a real speech provider will not.
#
# --local-narration additionally speaks NARRATION with the macOS `say` command into
# public/media/lesson-narrated.local.webm (git-ignored) for testing a real speech provider on
# this computer. Apple's macOS licence does not clearly allow publishing or redistributing
# System Voice output, so that file must not be committed, hosted or submitted.
#
# Requires FFmpeg with libvpx-vp9 and libopus. Deterministic flags (bitexact, no metadata) make the
# output depend only on the FFmpeg version and these parameters.
set -eu

cd "$(dirname "$0")/.."
OUT_DIR="public/media"
DURATION=90
mkdir -p "$OUT_DIR"

command -v ffmpeg >/dev/null 2>&1 || {
  echo "ffmpeg is required (for example: brew install ffmpeg)." >&2
  exit 1
}

encode() {
  # $1 = audio input arguments (a lavfi expression or a file), $2 = output file
  audio_input=$1
  output=$2
  # shellcheck disable=SC2086
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i "testsrc2=size=640x360:rate=5:duration=${DURATION}" \
    $audio_input \
    -map 0:v:0 -map 1:a:0 -shortest \
    -c:v libvpx-vp9 -b:v 0 -crf 50 -deadline good -cpu-used 4 -row-mt 0 -threads 1 -g 50 \
    -c:a libopus -b:a 32k -ac 1 -ar 48000 \
    -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact \
    "$output"
}

TONE="0.2*sin(2*PI*(220+15*sin(2*PI*0.5*t))*t)*lt(mod(t\,4)\,2.5)"
encode "-f lavfi -i aevalsrc=${TONE}:s=48000:d=${DURATION}" "$OUT_DIR/lesson.webm"
echo "Wrote $OUT_DIR/lesson.webm ($(wc -c <"$OUT_DIR/lesson.webm" | tr -d ' ') bytes)"

if [ "${1:-}" = "--local-narration" ]; then
  command -v say >/dev/null 2>&1 || {
    echo "--local-narration needs the macOS say command." >&2
    exit 1
  }
  NARRATION="Welcome to the controlled lesson for the accessibility suite. \
In this short lesson we look at how light travels. \
Light moves in straight lines until it meets a surface. \
Some surfaces reflect it, some absorb it, and some let it pass through. \
A mirror reflects almost all of the light that reaches it. \
Black cloth absorbs most of the light and turns it into heat. \
Clear glass lets most of the light pass through, but bends it slightly. \
That bending is called refraction. \
Refraction is why a straw in a glass of water looks broken at the surface. \
To review: light can be reflected, absorbed or refracted. \
Thank you for listening to this lesson."
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  say -v Samantha -o "$tmp/narration.aiff" "$NARRATION"
  encode "-i $tmp/narration.aiff" "$OUT_DIR/lesson-narrated.local.webm"
  echo "Wrote $OUT_DIR/lesson-narrated.local.webm (local testing only; do not commit or publish)"
fi
