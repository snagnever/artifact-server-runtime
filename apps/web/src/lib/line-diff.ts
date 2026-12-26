/** Lines that follow each other and have the same change. */
export interface DiffBlock {
  readonly kind: "added" | "removed" | "same";
  readonly lines: readonly string[];
}

/** The largest table of the comparison. Above it, the changed part is one block. */
const maximumTableCells = 1_000_000;

/** Compare two texts line by line, in the order of the new text. */
export function diffLines(before: string, after: string): readonly DiffBlock[] {
  const old = splitLines(before);
  const next = splitLines(after);
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < old.length - start && end < next.length - start &&
    old.at(-1 - end) === next.at(-1 - end)
  ) end += 1;
  return joinBlocks([
    {kind: "same", lines: old.slice(0, start)},
    ...diffMiddle(old.slice(start, old.length - end), next.slice(start, next.length - end)),
    {kind: "same", lines: old.slice(old.length - end)},
  ]);
}

function splitLines(text: string): readonly string[] {
  return text === "" ? [] : text.split("\n");
}

function diffMiddle(old: readonly string[], next: readonly string[]): readonly DiffBlock[] {
  const width = next.length + 1;
  if ((old.length + 1) * width > maximumTableCells) {
    return [{kind: "removed", lines: old}, {kind: "added", lines: next}];
  }
  // Each cell has the number of common lines that remain from its position.
  const common = new Uint32Array((old.length + 1) * width);
  const at = (row: number, column: number): number => common[row * width + column] ?? 0;
  for (let row = old.length - 1; row >= 0; row -= 1) {
    for (let column = next.length - 1; column >= 0; column -= 1) {
      common[row * width + column] = old[row] === next[column]
        ? at(row + 1, column + 1) + 1
        : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const blocks: DiffBlock[] = [];
  let row = 0;
  let column = 0;
  while (row < old.length || column < next.length) {
    if (row < old.length && column < next.length && old[row] === next[column]) {
      blocks.push({kind: "same", lines: old.slice(row, row + 1)});
      row += 1;
      column += 1;
    } else if (row < old.length && at(row + 1, column) >= at(row, column + 1)) {
      blocks.push({kind: "removed", lines: old.slice(row, row + 1)});
      row += 1;
    } else {
      blocks.push({kind: "added", lines: next.slice(column, column + 1)});
      column += 1;
    }
  }
  return blocks;
}

function joinBlocks(blocks: readonly DiffBlock[]): readonly DiffBlock[] {
  const joined: {kind: DiffBlock["kind"]; lines: string[]}[] = [];
  for (const {kind, lines} of blocks) {
    if (lines.length === 0) continue;
    const last = joined.at(-1);
    if (last?.kind === kind) last.lines.push(...lines);
    else joined.push({kind, lines: [...lines]});
  }
  return joined;
}
