import {Effect} from "effect";

import {type ArtifactPicture, readIcon} from "../core/drawn-icon.js";
import {InvalidArtifactIcon} from "../core/errors.js";

/** Read the icon that a caller chose. Null or no value is no choice. */
export const parseChosenIcon = Effect.fnUntraced(function*(
  input: string | null | undefined,
): Effect.fn.Return<ArtifactPicture | null, InvalidArtifactIcon> {
  if (input === null || input === undefined) return null;
  const reading = readIcon(input);
  return reading.kind === "icon"
    ? reading.icon
    : yield* new InvalidArtifactIcon({message: reading.problem});
});
