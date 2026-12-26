# 0042: The browser provides speech, and the server does not

**Status:** Accepted
**Date:** December 26, 2026

Clarifies SCP-002. Recorded as RTM-024. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#speech-in-the-browser).

## Decision

A page gets text from speech through `device.listen`, and it reads text aloud
with `window.speechSynthesis`. The server receives no audio and calls no speech
provider.

Vitor made this choice on December 26, 2026.

## Why

RTM-016 already gives dictation. The page frame of Chromium 159 has
`speechSynthesis`, also with the opaque origin of Review.

A provider gives the same quality in each browser. It needs a key and a limit,
it has a cost for each minute, and the audio leaves the installation. The offers
of providers also change now. OpenAI ends `tts-1`, `tts-1-hd`, and
`gpt-4o-mini-tts` on January 6, 2027, and `whisper-1` and `gpt-4o-transcribe` on
February 26, 2027. Its replacement for reading aloud uses another interface. An
adapter for the present interface would soon need a replacement.

A provider is a future suggestion. A new decision would add a capability. The
page calls of this decision stay valid.

We did not adopt a local service with the audio interface of OpenAI. It has no
cost for each minute, but the operator must run one more program.

## Limits

- Some browsers have no speech recognition. The page must accept typed text.
- A browser can send speech or text to a service of its vendor.
- The page cannot save the audio that it reads aloud.
- Chromium continues to read after Review removes the frame of the page. Review
  then cancels the reading. This also ends a reading of another page in the same
  Review window, such as the second page of a comparison.
- The automatic tests use a speech output of the test. The sound has only a manual
  check, with a local voice on Linux.
