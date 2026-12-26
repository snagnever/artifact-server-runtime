import {PageRequestRefused} from "@/page-runtime/connection";
import type {MotionSample} from "@/page-runtime/protocol";

const minimumIntervalMilliseconds = 1_000 / 30;
const firstSampleMilliseconds = 2_000;

declare global {
  interface Window {
    /** Safari on iOS asks the person before it sends movement. */
    readonly DeviceMotionEvent: {
      readonly requestPermission?: () => Promise<"denied" | "granted">;
    };
  }
}

/** Send one movement to the page. Null ends the watch. */
export type SendMotion = (motion: MotionSample | null) => void;

/** Ask the browser for movement. Call this from a click. */
export async function requestMotionPermission(): Promise<boolean> {
  const request = window.DeviceMotionEvent.requestPermission;
  return request === undefined ||
    await request.call(window.DeviceMotionEvent) === "granted";
}

/** Send the movement of the device to one page until somebody stops it. */
export class PageMotion {
  #end: (() => void) | null = null;
  readonly #show: (active: boolean) => void;

  constructor(show: (active: boolean) => void) {
    this.#show = show;
  }

  get isActive(): boolean {
    return this.#end !== null;
  }

  /** Resolve after the first movement. A computer usually sends none. */
  async start(send: SendMotion): Promise<void> {
    const startedAt = performance.now();
    let lastAt = -Infinity;
    let orientation: MotionSample["orientation"] = null;
    const listening = new AbortController();
    this.#show(true);
    const started = await new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => resolve(false), firstSampleMilliseconds);
      this.#end = () => {
        window.clearTimeout(timeout);
        listening.abort();
        resolve(false);
        send(null);
      };
      const {signal} = listening;
      window.addEventListener("deviceorientation", ({alpha, beta, gamma}) => {
        orientation = {alpha, beta, gamma};
      }, {signal});
      window.addEventListener("devicemotion", (event) => {
        const now = performance.now();
        if (!hasMovement(event) || now - lastAt < minimumIntervalMilliseconds) return;
        window.clearTimeout(timeout);
        lastAt = now;
        resolve(true);
        send({
          acceleration: vector(event.acceleration),
          accelerationIncludingGravity: vector(event.accelerationIncludingGravity),
          orientation,
          rotationRate: event.rotationRate === null ? null : {
            alpha: event.rotationRate.alpha,
            beta: event.rotationRate.beta,
            gamma: event.rotationRate.gamma,
          },
          time: Math.round(now - startedAt),
        });
      }, {signal});
    });
    if (started) return;
    this.stop();
    throw new PageRequestRefused("unavailable");
  }

  /** End the watch, and tell the page. */
  stop(): void {
    const end = this.#end;
    if (end === null) return;
    this.#end = null;
    end();
    this.#show(false);
  }
}

function vector(
  value: DeviceMotionEventAcceleration | null,
): MotionSample["acceleration"] {
  return value === null ? null : {x: value.x, y: value.y, z: value.z};
}

/** A browser without a sensor can send one event with empty values. */
function hasMovement(
  {acceleration, accelerationIncludingGravity, rotationRate}: DeviceMotionEvent,
): boolean {
  return [acceleration?.x, accelerationIncludingGravity?.x, rotationRate?.alpha]
    .some((value) => value !== null && value !== undefined);
}
