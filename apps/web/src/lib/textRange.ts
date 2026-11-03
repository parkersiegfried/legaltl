/**
 * Finding a passage in rendered text (the tutorial's sample clause, §12.3). The text is split over
 * many text nodes (one per run of formatting), so positions are worked out on their concatenation,
 * comparing with whitespace collapsed, then mapped back to a node and an offset in it.
 */

const SPACE = /\s/;

export interface PassageOffsets {
  /** Offset in the concatenated text where the passage starts. */
  start: number;
  /** Offset just after each word of the passage, in order; the last is the passage's end. */
  wordEnds: number[];
}

/**
 * Where `passage` first occurs in `texts` joined, ignoring differences in whitespace, or null.
 * Offsets are in the joined, unmodified text.
 */
export function locatePassage(texts: readonly string[], passage: string): PassageOffsets | null {
  const raw = texts.join('');
  // The text with each whitespace run collapsed to one space, and each character's raw offset.
  let collapsed = '';
  const rawAt: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const space = SPACE.test(raw[i]!);
    if (space && (collapsed === '' || collapsed.endsWith(' '))) continue;
    collapsed += space ? ' ' : raw[i];
    rawAt.push(i);
  }
  const needle = passage.trim().replace(/\s+/g, ' ');
  if (!needle) return null;
  const found = collapsed.indexOf(needle);
  if (found < 0) return null;

  const wordEnds: number[] = [];
  for (let i = 0; i < needle.length; i++) {
    const endOfWord = needle[i] !== ' ' && (i === needle.length - 1 || needle[i + 1] === ' ');
    if (endOfWord) wordEnds.push(rawAt[found + i]! + 1);
  }
  return { start: rawAt[found]!, wordEnds };
}

/**
 * The node index and offset within it for an offset into the joined node texts. An offset on the
 * boundary between two nodes is the start of the next node, or with `bias: 'end'` (for the end of
 * a range) the end of the previous one, so the range does not reach into the next node.
 */
export function nodeOffset(
  lengths: readonly number[],
  offset: number,
  { bias = 'start' }: { bias?: 'start' | 'end' } = {},
): { node: number; offset: number } {
  let remaining = offset;
  for (let node = 0; node < lengths.length; node++) {
    const length = lengths[node]!;
    const atEnd = remaining === length && (bias === 'end' || node === lengths.length - 1);
    if (remaining < length || atEnd) {
      return { node, offset: remaining };
    }
    remaining -= length;
  }
  return { node: Math.max(0, lengths.length - 1), offset: lengths.at(-1) ?? 0 };
}
