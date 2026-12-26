import type {MotionSample, PageMotionEvent} from "../page-runtime/protocol.ts";

const photoWidth = 640;
const photoHeight = 480;
const recordingRate = 8_000;
const wavHeaderBytes = 44;
const sampleIntervalMilliseconds = 100;

/** A picture that a person can recognize as a test photo. */
export async function testPhoto(): Promise<Blob> {
  const canvas = new OffscreenCanvas(photoWidth, photoHeight);
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("The browser cannot draw the test photo.");
  context.fillStyle = "#3b6ea5";
  context.fillRect(0, 0, photoWidth, photoHeight);
  context.fillStyle = "#ffffff";
  context.font = "48px sans-serif";
  context.textAlign = "center";
  context.fillText("Test photo", photoWidth / 2, photoHeight / 2);
  return canvas.convertToBlob({type: "image/jpeg"});
}

/** One second of silence. */
export function testRecording(): Blob {
  const view = new DataView(new ArrayBuffer(wavHeaderBytes + recordingRate));
  const writeText = (offset: number, text: string): void => {
    for (const [index, character] of Array.from(text).entries()) {
      view.setUint8(offset + index, character.charCodeAt(0));
    }
  };
  writeText(0, "RIFF");
  view.setUint32(4, wavHeaderBytes - 8 + recordingRate, true);
  writeText(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, recordingRate, true);
  view.setUint32(28, recordingRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeText(36, "data");
  view.setUint32(40, recordingRate, true);
  // The middle of the range of 8-bit audio is silence.
  for (let index = 0; index < recordingRate; index += 1) {
    view.setUint8(wavHeaderBytes + index, 128);
  }
  return new Blob([view.buffer], {type: "audio/wav"});
}

/** A device that turns slowly on a table, until the page stops the watch. */
export class TestMotion {
  readonly #send: (event: PageMotionEvent) => void;
  #timer: number | null = null;

  constructor(send: (event: PageMotionEvent) => void) {
    this.#send = send;
  }

  get isActive(): boolean {
    return this.#timer !== null;
  }

  start(): void {
    const startedAt = performance.now();
    this.#timer = window.setInterval(() => {
      this.#send({motion: sampleAt(Math.round(performance.now() - startedAt))});
    }, sampleIntervalMilliseconds);
  }

  stop(): void {
    if (this.#timer === null) return;
    window.clearInterval(this.#timer);
    this.#timer = null;
    this.#send({motion: null});
  }
}

function sampleAt(time: number): MotionSample {
  return {
    acceleration: {x: 0, y: 0, z: 0},
    accelerationIncludingGravity: {x: 0, y: 0, z: 9.81},
    orientation: {alpha: (time / 100) % 360, beta: 0, gamma: 0},
    rotationRate: {alpha: 10, beta: 0, gamma: 0},
    time,
  };
}
