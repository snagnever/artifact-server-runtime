/** The part of the Web Speech API that Review uses. TypeScript has no type for it. */
export interface SpeechRecognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  addEventListener(type: "end", listener: () => void): void;
  addEventListener(
    type: "error",
    listener: (event: {readonly error: string}) => void,
  ): void;
  addEventListener(
    type: "result",
    listener: (event: {
      readonly results: Iterable<ArrayLike<{readonly transcript: string}>>;
    }) => void,
  ): void;
  readonly abort: () => void;
  readonly start: () => void;
  readonly stop: () => void;
}

type SpeechRecognizerConstructor = new () => SpeechRecognizer;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognizerConstructor;
    webkitSpeechRecognition?: SpeechRecognizerConstructor;
  }
}

/** The speech recognition of this browser, or null. */
export function speechRecognition(): SpeechRecognizerConstructor | null {
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}
