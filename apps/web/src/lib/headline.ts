/**
 * The landing headline's one bit of markup (§12.2): `*text*` marks words shown in the italic serif
 * accent face. Everything else is plain text; the result is rendered as text nodes, so no HTML
 * from the headline ever reaches the page.
 *
 * - `\*` is a literal asterisk and `\\` a literal backslash; any other backslash is kept as is
 * - a `*` with no closing `*` after it, or an empty `**`, is shown literally
 */
export interface HeadlineSegment {
  text: string;
  accent: boolean;
}

interface Char {
  ch: string;
  /** An unescaped `*`: a marker candidate. */
  marker: boolean;
}

function lex(source: string): Char[] {
  const out: Char[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === '\\' && (next === '*' || next === '\\')) {
      out.push({ ch: next, marker: false });
      i++;
    } else {
      out.push({ ch, marker: ch === '*' });
    }
  }
  return out;
}

export function parseHeadline(source: string): HeadlineSegment[] {
  const chars = lex(source);
  const segments: HeadlineSegment[] = [];
  const push = (text: string, accent: boolean) => {
    if (!text) return;
    const last = segments.at(-1);
    if (last && last.accent === accent) last.text += text;
    else segments.push({ text, accent });
  };
  let i = 0;
  while (i < chars.length) {
    const c = chars[i]!;
    if (c.marker) {
      const close = chars.findIndex((d, j) => j > i && d.marker);
      if (close > i + 1) {
        push(
          chars
            .slice(i + 1, close)
            .map((d) => d.ch)
            .join(''),
          true,
        );
        i = close + 1;
        continue;
      }
      if (close === i + 1) {
        // An empty `**`: both asterisks are literal.
        push('**', false);
        i = close + 1;
        continue;
      }
    }
    push(c.ch, false);
    i++;
  }
  return segments;
}
