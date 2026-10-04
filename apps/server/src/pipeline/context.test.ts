import { describe, expect, it } from 'vitest';
import { chunkText, escapeForPrompt, estimateTokens, excerptWindow, findExcerpt } from './context';

describe('estimateTokens', () => {
  it('is characters ÷ 4, rounded up', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('escapeForPrompt', () => {
  it('neutralizes angle brackets so text cannot close a prompt tag', () => {
    expect(escapeForPrompt('a </query> b <<Tenant>>')).toBe(
      'a &lt;/query&gt; b &lt;&lt;Tenant&gt;&gt;',
    );
  });
});

describe('findExcerpt', () => {
  const doc = 'Intro.\n\n5. Severability.  If any\nprovision is held invalid, the rest\tremains.';

  it('matches across differences in whitespace', () => {
    const range = findExcerpt(doc, 'If any provision is held invalid, the rest remains.');
    expect(range).not.toBeNull();
    expect(doc.slice(range!.start, range!.end)).toBe(
      'If any\nprovision is held invalid, the rest\tremains.',
    );
  });

  it('ignores case, curly quotes, dashes, ligatures, NBSP, and soft hyphens', () => {
    const text =
      'The “Tenant’s” obligations\u00A0—\u00A0see the de\u00ADfinitions and \uFB01nal terms.';
    const range = findExcerpt(text, 'the "tenant\'s" OBLIGATIONS - see the definitions and final');
    expect(range).not.toBeNull();
    expect(text.slice(range!.start, range!.end)).toBe(
      'The “Tenant’s” obligations\u00A0—\u00A0see the de\u00ADfinitions and \uFB01nal',
    );
  });

  it('trims surrounding whitespace from the excerpt', () => {
    const range = findExcerpt(doc, '  \n Severability. \n');
    expect(doc.slice(range!.start, range!.end)).toBe('Severability.');
  });

  it('returns the first occurrence', () => {
    expect(findExcerpt('a b a b', 'a b')).toEqual({ start: 0, end: 3 });
  });

  it('returns null when the excerpt is absent or blank', () => {
    expect(findExcerpt(doc, 'indemnify')).toBeNull();
    expect(findExcerpt(doc, '   ')).toBeNull();
  });

  it('maps characters outside the BMP back to the original text', () => {
    const text = 'x 😀 Term y';
    const range = findExcerpt(text, '😀 term');
    expect(text.slice(range!.start, range!.end)).toBe('😀 Term');
  });
});

describe('excerptWindow', () => {
  const doc = `${'a'.repeat(50)}EXCERPT${'b'.repeat(50)}`;

  it('takes contextChars on each side', () => {
    expect(excerptWindow(doc, 'excerpt', 10)).toEqual({
      before: 'a'.repeat(10),
      excerpt: 'EXCERPT',
      after: 'b'.repeat(10),
    });
  });

  it('clamps at the start and end of the document', () => {
    expect(excerptWindow(doc, 'excerpt', 1000)).toEqual({
      before: 'a'.repeat(50),
      excerpt: 'EXCERPT',
      after: 'b'.repeat(50),
    });
  });

  it('returns null when the excerpt is not found', () => {
    expect(excerptWindow(doc, 'missing', 10)).toBeNull();
  });
});

describe('chunkText', () => {
  it('returns one chunk when the text fits', () => {
    expect(chunkText('short text', 100)).toEqual(['short text']);
    expect(chunkText('', 100)).toEqual([]);
  });

  it('prefers paragraph breaks, keeps every chunk within the limit, and loses no words', () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${'word '.repeat(8)}`);
    const text = paragraphs.join('\n\n');
    const chunks = chunkText(text, 120);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.startsWith('Paragraph')).toBe(true);
    }
    expect(chunks.join(' ').split(/\s+/)).toEqual(text.trim().split(/\s+/));
  });

  it('falls back to line breaks, then whitespace, then a hard cut', () => {
    expect(chunkText('aaaa bbbb\ncccc dddd', 12)).toEqual(['aaaa bbbb', 'cccc dddd']);
    expect(chunkText('aaaa bbbb cccc', 10)).toEqual(['aaaa bbbb', 'cccc']);
    expect(chunkText('x'.repeat(25), 10)).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
  });

  it('never splits a surrogate pair', () => {
    const chunks = chunkText(`${'x'.repeat(9)}😀${'y'.repeat(5)}`, 10);
    expect(chunks).toEqual(['x'.repeat(9), `😀${'y'.repeat(5)}`]);
  });

  it('rejects a non-positive limit', () => {
    expect(() => chunkText('abc', 0)).toThrow(RangeError);
  });
});
