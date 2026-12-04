# Demo content rights

## `public/media/lesson-narrated.webm` (committed)

- **Author of the audio:** the project owner (GitHub `dmrvcodes`), who recorded the lesson reading in their own voice on 2026-12-04. **Licence:** CC0 1.0 (public domain dedication), stated by the author for this file. The author confirmed the CC0 release in the project chat on 2026-12-04 before the file was published.
- **Author of the picture:** the Kiroween Accessibility Suite project (MIT). The picture is FFmpeg's generated `testsrc2` test pattern with a running time counter.
- **What it contains:** about 90 seconds of the pattern, at 640×360 and 5 frames per second, with a spoken English lesson about how light behaves (the script is the one used in `docs/verification/2026-12-03-deepgram-local.md`, mirrors, water, lenses and a prism, written by the project). Only the owner's voice is in the audio: no music, no third-party speech or clip.
- **How it was made:** `sh scripts/generate-media.sh --publish-narration <recording.m4a>` muxes the recording (mono AAC from a Mac, re-encoded to 32 kbps Opus) with the generated pattern. The recording itself is not in the repository.

## `public/media/lesson.webm` (committed)

- **Author:** the Kiroween Accessibility Suite project. Licence: MIT, the repository's [LICENSE](../../LICENSE).
- **How it was made:** `sh scripts/generate-media.sh` (FFmpeg 9.0.2, libvpx-vp9, libopus). FFmpeg synthesizes every frame and audio sample from its built-in `testsrc2` test pattern and an `aevalsrc` formula written in that script. FFmpeg's licence covers the FFmpeg program and not the media it generates.
- **What it contains:** 90 seconds of a 640×360 test pattern showing a running time counter, at 5 frames per second, and a mono 220 Hz tone that is on for 2.5 s and off for 1.5 s in every 4 s. It contains no speech, recording, voice, photograph, font rendering, music or third-party clip.
- **Determinism:** the script uses bit-exact flags and strips metadata. Two runs on the same FFmpeg build produced the same file (SHA-1 `8776e3a8e5d66e7bc22d998c61773ccc19f50894`, 1,041,612 bytes). Another FFmpeg version may produce different bytes from the same parameters.

## `public/media/lesson-narrated.local.webm` (local only, never committed)

`sh scripts/generate-media.sh --local-narration` also speaks a short narration, written by the project and included in the script, with the macOS `say` command (voice "Samantha"). The file is for testing a real speech provider on the computer that made it, and the demo page uses it only with `?narration=local`.

**Rights uncertainty:** as quoted in a [public discussion of the macOS software licence](https://apple.stackexchange.com/questions/375093/is-speech-synthesis-protected-by-copyright-or-patent-law-what-does-mac-os-licen), System Voices may be used for personal, non-commercial content, and publishing or redistributing them in a public-sharing context is not permitted. The project has not had this reviewed. To be safe, the narrated file is git-ignored and must not be committed, hosted, put in a Devpost video or submitted. The project has not verified that Apple's current licence text says exactly this.

**Open item resolved (2026-12-04):** the committed `lesson-narrated.webm` above replaces the macOS voice for the judged path. The tone-only `lesson.webm` stays available with `?media=tone` for the fake provider.

## User-recorded narration for local provider testing

`sh scripts/generate-media.sh --narration /path/to/recording` muxes a supplied recording into the test-pattern video as `lesson-narrated.local.webm`. The asset is git-ignored and intended for local speech-recognition checks. Use a recording you made yourself, or one whose license explicitly allows this use. For public hosting, obtain the speaker's consent and a written redistribution license, then add the licensed asset and update this file with its creator, source and license. Do not put private or third-party speech into the public demo.

## Page text: `index.html`, `src/index.ts` and `article.html`

- **Author:** the Kiroween Accessibility Suite project. Licence: MIT, the repository's [LICENSE](../../LICENSE).
- All prose, headings, list items, the quotation (attributed to the project team) and the mock advertisement and cookie-notice text were written for this project. No text was copied from another source.
- The article has no images, fonts or other media. Its external links point to W3C pages but include none of their content.
