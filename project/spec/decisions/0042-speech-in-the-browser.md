# 0042: The browser provides speech, and the server does not

**Status:** Proposed. The operator must confirm that no speech provider is
necessary now.
**Date:** December 26, 2026

Clarifies SCP-002. Recorded as RTM-024. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#speech-in-the-browser).

## Decision

A page gets text from speech through `device.listen`, and it reads text aloud
with `window.speechSynthesis`. The server receives no audio and calls no speech
provider.

## Choices of the operator

| Option | What it needs | Effect |
| --- | --- | --- |
| The browser (recommended) | Nothing | The voice and the languages depend on the browser and the device |
| A paid provider | A key, a limit, and a decision that audio can leave the installation | The same quality in each browser, and a cost for each minute |
| A local service with the audio interface of OpenAI | A program that runs near the server | No cost for each minute, and more operation |

## Why

RTM-016 already gives dictation. The page frame of Chromium 159 has
`speechSynthesis`, also with the opaque origin of Review.

The offers of providers change now. OpenAI ends `tts-1`, `tts-1-hd`, and
`gpt-4o-mini-tts` on January 6, 2027, and `whisper-1` and `gpt-4o-transcribe` on
February 26, 2027. Its replacement for reading aloud uses another interface. An
adapter for the present interface would soon need a replacement.

If the operator selects a provider later, a new decision adds a capability. The
page calls of this decision stay valid.

## Limits

- Some browsers have no speech recognition. The page must accept typed text.
- A browser can send speech or text to a service of its vendor.
- The page cannot save the audio that it reads aloud.
- The test machine has no voice, so the sound has no automatic proof.
