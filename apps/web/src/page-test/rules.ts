import {Effect} from "effect";

/** The server refused a value. `message` has the reason of the server. */
export class RuleBroken extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleBroken";
  }
}

/** Run one check of the server in the page. */
export function runRule<Value>(
  rule: Effect.Effect<Value, {readonly message: string}>,
): Value {
  return Effect.runSync(rule.pipe(
    Effect.match({
      onFailure: ({message}) => (): Value => {
        throw new RuleBroken(message);
      },
      onSuccess: (value) => () => value,
    }),
  ))();
}
