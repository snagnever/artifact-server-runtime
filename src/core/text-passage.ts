/** The first position of a passage and the number of its occurrences. */
export interface PassageMatches {
  readonly count: number;
  /** The position of the first occurrence, or -1. */
  readonly first: number;
}

/**
 * Find each occurrence of a passage in linear time (Knuth-Morris-Pratt).
 * `indexOf` can need seconds for a long passage with a repeated part, and a
 * caller controls both texts. Occurrences that overlap count separately,
 * because each one is a possible target.
 */
export function findPassage(text: string, passage: string): PassageMatches {
  if (passage === "") return {count: 0, first: -1};
  const borders = passageBorders(passage);
  let count = 0;
  let first = -1;
  let matched = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    while (matched > 0 && unit !== passage.charCodeAt(matched)) {
      matched = borders[matched - 1] ?? 0;
    }
    if (unit === passage.charCodeAt(matched)) matched += 1;
    if (matched === passage.length) {
      if (count === 0) first = index + 1 - passage.length;
      count += 1;
      matched = borders[matched - 1] ?? 0;
    }
  }
  return {count, first};
}

/** For each prefix, the length of its longest proper prefix that also ends it. */
function passageBorders(passage: string): Uint32Array {
  const borders = new Uint32Array(passage.length);
  let matched = 0;
  for (let index = 1; index < passage.length; index += 1) {
    const unit = passage.charCodeAt(index);
    while (matched > 0 && unit !== passage.charCodeAt(matched)) {
      matched = borders[matched - 1] ?? 0;
    }
    if (unit === passage.charCodeAt(matched)) matched += 1;
    borders[index] = matched;
  }
  return borders;
}
