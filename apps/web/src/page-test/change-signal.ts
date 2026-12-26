import {PageRequestRefused} from "../page-runtime/connection.ts";

/** Wakes the open request of the page after each change of a test. */
export class ChangeSignal {
  readonly #waiting = new Set<() => void>();

  notify(): void {
    for (const wake of this.#waiting) wake();
  }

  /** Resolve after the next change. */
  next(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const wake = (): void => {
        this.#waiting.delete(wake);
        resolve();
      };
      this.#waiting.add(wake);
      signal.addEventListener("abort", () => {
        this.#waiting.delete(wake);
        reject(new PageRequestRefused("failed"));
      }, {once: true});
    });
  }
}
