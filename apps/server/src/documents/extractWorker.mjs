// Text extraction for one uploaded document, run in a worker thread by extract.ts. Untrusted files
// are parsed here (pdf.js, JSZip, mammoth, xmldom) so a pathological file can be stopped by time and
// memory limits without blocking the server's event loop. Plain JavaScript on purpose: worker threads
// do not get the TypeScript loader in every environment (tsx, Vitest).
//
// Input (workerData): { kind: 'pdf' | 'docx', bytes: Uint8Array, maxPages, wordsPerPage, maxXmlBytes }
// Protocol: posts { ready: true } once its libraries are loaded, waits for any message, then posts
// one result: { ok: true, text, pageCount, pageCountMethod }
//                     | { ok: false, reason: 'unreadable' | 'encrypted' | 'not_docx'
//                                          | 'too_many_pages' | 'too_large', pageCount? }
// Never logs or prints document content.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

const STANDARD_FONT_DATA_URL =
  join(
    dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')),
    'standard_fonts',
  ) + '/';

class Rejection extends Error {
  constructor(reason, pageCount) {
    super(reason);
    this.reason = reason;
    this.pageCount = pageCount;
  }
}

// --- PDF ---------------------------------------------------------------------------------------

/** Page furniture that is always a page number: "Page 7", "Page 7 of 12", "- 7 -". */
const EXPLICIT_PAGE_LINE =
  /^[-\u2013\u2014\s]*(?:page\s+\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?|[-\u2013\u2014]\s*\d{1,4}\s*[-\u2013\u2014])[-\u2013\u2014\s]*$/i;
/** A line that may be a page number: "7", "7 of 12", "7/12". */
const BARE_NUMBER_LINE = /^\s*(\d{1,4})(?:\s*(?:of|\/)\s*\d{1,4})?\s*$/i;

const isBlank = (line) => line.trim().length === 0;
const firstContent = (lines) => lines.findIndex((l) => !isBlank(l));
const lastContent = (lines) => lines.findLastIndex((l) => !isBlank(l));

/** Numbers in this range at page edges are more likely years than page numbers. */
const isYearLike = (n) => n >= 1900 && n <= 2100;

/**
 * Which bare edge numbers are page numbers: runs of pages (allowing one page without a number,
 * such as a full-page image) whose number counts up with the page. A run counts when it has at
 * least three pages and is not made of year-like values, or when it has two and starts the way
 * page numbering does (page 1 numbered 1 or 0, as after an unnumbered cover, or numbering that
 * restarts, as in an exhibit). Runs are judged separately, so an exhibit that restarts at 1 or a
 * stray number elsewhere does not stop the rest from being recognised.
 */
function pageNumberRuns(candidates) {
  const byOffset = new Map();
  for (const c of candidates) {
    const offset = c.value - c.page;
    if (!byOffset.has(offset)) byOffset.set(offset, []);
    byOffset.get(offset).push(c);
  }
  const strip = [];
  for (const [offset, group] of byOffset) {
    let run = [];
    const close = () => {
      const longEnough =
        (run.length >= 3 && !run.some((c) => isYearLike(c.value))) ||
        (run.length >= 2 && offset <= 1 && run[0].value >= 0);
      if (longEnough) strip.push(...run);
      run = [];
    };
    for (const c of group) {
      if (run.length && c.page - run.at(-1).page > 2) close();
      run.push(c);
    }
    close();
  }
  return strip;
}

/**
 * Drop page numbers at the top and bottom of PDF pages: they are page furniture, and a varying
 * "Page 2 of 10" line would otherwise read as a heading that cuts a section in two. Explicit forms
 * are always dropped. A bare number ("7", "7 of 12") is dropped only when it counts up with the
 * pages at the same edge (see pageNumberRuns). Edge numbers that do not count up with the pages,
 * such as amounts or a year repeated in a header, are kept. A clause number that happens to sit
 * alone at the same edge of consecutive pages, counting up with them, cannot be told apart from a
 * page number and is dropped.
 */
export function stripPageFurniture(pageTexts) {
  const pages = pageTexts.map((text) => text.split('\n'));
  for (const edge of [firstContent, lastContent]) {
    for (const lines of pages) {
      const i = edge(lines);
      if (i !== -1 && EXPLICIT_PAGE_LINE.test(lines[i])) lines.splice(i, 1);
    }
    const candidates = [];
    pages.forEach((lines, page) => {
      const i = edge(lines);
      const match = i === -1 ? null : BARE_NUMBER_LINE.exec(lines[i]);
      if (match) candidates.push({ page, i, value: Number(match[1]) });
    });
    for (const { page, i } of pageNumberRuns(candidates)) pages[page].splice(i, 1);
  }
  return pages.map((lines) => lines.join('\n').trimEnd());
}

async function extractPdf(bytes, { maxPages }) {
  const task = getDocument({
    data: bytes,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    let pdf;
    try {
      pdf = await task.promise;
    } catch (err) {
      throw new Rejection(err?.name === 'PasswordException' ? 'encrypted' : 'unreadable');
    }
    const pageCount = pdf.numPages;
    if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw new Rejection('unreadable');
    if (pageCount > maxPages) throw new Rejection('too_many_pages', pageCount);
    const pages = [];
    for (let n = 1; n <= pageCount; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        text += item.str;
        if (item.hasEOL) text += '\n';
      }
      pages.push(text.trimEnd());
      page.cleanup();
    }
    return { text: stripPageFurniture(pages).join('\n\n'), pageCount, pageCountMethod: 'pdfjs' };
  } finally {
    await task.destroy();
  }
}

// --- DOCX: bounded reading of ZIP entries -----------------------------------------------------------

/**
 * Inflate one ZIP entry, failing with 'too_large' as soon as it would exceed `cap` bytes. JSZip
 * only checks an entry's declared size after inflating all of it, so a small file whose header
 * lies could otherwise expand to gigabytes. Uses JSZip's parsed entry data when available.
 */
async function readEntryCapped(file, cap) {
  const data = file._data;
  const content = data?.compressedContent;
  const magic = data?.compression?.magic;
  if (content instanceof Uint8Array && magic === '\x00\x00') {
    if (content.length > cap) throw new Rejection('too_large');
    return Buffer.from(content);
  }
  if (content instanceof Uint8Array && magic === '\x08\x00') {
    try {
      return inflateRawSync(content, { maxOutputLength: cap });
    } catch (err) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
        throw new Rejection('too_large');
      }
      throw new Rejection('unreadable');
    }
  }
  const bytes = await file.async('uint8array');
  if (bytes.length > cap) throw new Rejection('too_large');
  return Buffer.from(bytes);
}

const decodeXml = (buffer) => buffer.toString('utf8').replace(/^\uFEFF/, '');

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
/** Parts mammoth reads besides the main document, found through its relationships. */
const RELATED_PARTS = ['styles', 'numbering', 'footnotes', 'endnotes', 'comments'];

/** The targets of relationships of `type` in a .rels part, read the way mammoth reads them. */
function relationshipTargets(relsXml, type) {
  const doc = new DOMParser({ errorHandler: () => {} }).parseFromString(relsXml, 'text/xml');
  const out = [];
  for (let node = doc?.documentElement?.firstChild; node; node = node.nextSibling) {
    if (node.nodeType !== 1 || node.namespaceURI !== PACKAGE_REL) continue;
    if (node.localName !== 'Relationship' || node.getAttribute('Type') !== type) continue;
    out.push(node.getAttribute('Target'));
  }
  return out;
}

// Part paths joined as mammoth joins them, so both pick the same parts.
const splitPath = (path) => {
  const slash = path.lastIndexOf('/');
  return slash === -1
    ? { dirname: '', basename: path }
    : { dirname: path.slice(0, slash), basename: path.slice(slash + 1) };
};
const joinPath = (...paths) => {
  let relevant = [];
  for (const path of paths.filter(Boolean)) {
    if (path.startsWith('/')) relevant = [path];
    else relevant.push(path);
  }
  return relevant.join('/');
};
const relationshipsPath = (path) => {
  const { dirname, basename } = splitPath(path);
  return joinPath(dirname, '_rels', `${basename}.rels`);
};

/**
 * Read every part text extraction parses, inflating each with a cap so the total stays within
 * `maxXmlBytes`: all .xml/.rels parts, plus the main document and its styles, numbering, notes
 * and comments wherever the package relationships point. mammoth is then given only these parts
 * (see extractDocx), so nothing it reads was inflated without the cap. Returns the parts by name
 * and the paths mammoth will use for the main document and its related parts.
 */
async function readParsedParts(zip, maxXmlBytes) {
  const parts = new Map();
  let total = 0;
  const read = async (file) => {
    if (parts.has(file.name)) return;
    const declared = file._data?.uncompressedSize;
    if (typeof declared === 'number' && total + declared > maxXmlBytes) {
      throw new Rejection('too_large');
    }
    const bytes = await readEntryCapped(file, maxXmlBytes - total);
    total += bytes.length;
    parts.set(file.name, bytes);
  };
  for (const file of Object.values(zip.files)) {
    if (!file.dir && /\.(?:xml|rels)$/i.test(file.name)) await read(file);
  }
  /** mammoth's choice: the first relationship target that exists, else the fallback path. */
  const findPart = async (relsPath, dir, type, fallback) => {
    const rels = parts.has(relsPath) ? decodeXml(parts.get(relsPath)) : null;
    for (const target of rels ? relationshipTargets(rels, `${REL}${type}`) : []) {
      const path = joinPath(dir, target).replace(/^\//, '');
      const file = zip.file(path);
      if (file) {
        await read(file);
        return path;
      }
    }
    return fallback;
  };
  const mainPath = await findPart('_rels/.rels', '', 'officeDocument', 'word/document.xml');
  const related = {};
  for (const name of RELATED_PARTS) {
    related[name] = await findPart(
      relationshipsPath(mainPath),
      splitPath(mainPath).dirname,
      name,
      `word/${name}.xml`,
    );
  }
  return { parts, mainPath, related };
}

/** `<Pages>` from docProps/app.xml, or null when absent, zero, or not a plain integer. */
function declaredPages(appXml) {
  const match = appXml?.match(/<(?:\w+:)?Pages>\s*(\d+)\s*<\/(?:\w+:)?Pages>/);
  if (!match) return null;
  const pages = Number(match[1]);
  if (!Number.isFinite(pages) || pages === 0) return null;
  return Math.min(pages, Number.MAX_SAFE_INTEGER);
}

// --- DOCX: Word's automatic numbering ----------------------------------------------------------------

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function wChildren(el, localName) {
  const out = [];
  for (let node = el?.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.namespaceURI === W && node.localName === localName) {
      out.push(node);
    }
  }
  return out;
}
const wChild = (el, localName) => wChildren(el, localName)[0] ?? null;
const wVal = (el, attr = 'val') => (el ? el.getAttributeNS(W, attr) || null : null);

const ROMAN = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

function roman(n) {
  let out = '';
  for (const [value, numeral] of ROMAN) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}

/** Word's letter numbering: a..z, then aa..zz, aaa... */
function letters(n) {
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

function formatNumber(n, numFmt) {
  if (n < 1 && numFmt !== 'decimal' && numFmt !== 'decimalZero') return String(n);
  switch (numFmt) {
    case 'decimalZero':
      return String(n).padStart(2, '0');
    case 'lowerRoman':
      return roman(n);
    case 'upperRoman':
      return roman(n).toUpperCase();
    case 'lowerLetter':
      return letters(n);
    case 'upperLetter':
      return letters(n).toUpperCase();
    default:
      return String(n);
  }
}

function readLevel(lvl) {
  return {
    start: Number(wVal(wChild(lvl, 'start')) ?? 1),
    numFmt: wVal(wChild(lvl, 'numFmt')) ?? 'decimal',
    lvlText: wVal(wChild(lvl, 'lvlText')),
    isLgl: wChild(lvl, 'isLgl') !== null && wVal(wChild(lvl, 'isLgl')) !== '0',
    pStyle: wVal(wChild(lvl, 'pStyle')),
    suff: wVal(wChild(lvl, 'suff')) ?? 'tab',
  };
}

function readNumbering(numberingDoc) {
  const abstractNums = new Map();
  const nums = new Map();
  const root = numberingDoc.documentElement;
  for (const abs of wChildren(root, 'abstractNum')) {
    const levels = new Map();
    for (const lvl of wChildren(abs, 'lvl'))
      levels.set(Number(wVal(lvl, 'ilvl') ?? 0), readLevel(lvl));
    abstractNums.set(wVal(abs, 'abstractNumId'), {
      levels,
      numStyleLink: wVal(wChild(abs, 'numStyleLink')),
    });
  }
  for (const num of wChildren(root, 'num')) {
    const overrides = new Map();
    for (const override of wChildren(num, 'lvlOverride')) {
      const start = wVal(wChild(override, 'startOverride'));
      const lvl = wChild(override, 'lvl');
      overrides.set(Number(wVal(override, 'ilvl') ?? 0), {
        startOverride: start === null ? null : Number(start),
        level: lvl ? readLevel(lvl) : null,
      });
    }
    nums.set(wVal(num, 'numId'), {
      abstractNumId: wVal(wChild(num, 'abstractNumId')),
      overrides,
    });
  }
  return { abstractNums, nums };
}

function readStyles(stylesDoc) {
  const styles = new Map();
  if (!stylesDoc) return styles;
  for (const style of wChildren(stylesDoc.documentElement, 'style')) {
    const numPr = wChild(wChild(style, 'pPr'), 'numPr');
    styles.set(wVal(style, 'styleId'), {
      basedOn: wVal(wChild(style, 'basedOn')),
      numId: wVal(wChild(numPr, 'numId')),
      ilvl: wVal(wChild(numPr, 'ilvl')),
    });
  }
  return styles;
}

/**
 * Insert Word's automatic paragraph numbers ("2.", "4.1", "Article IV") as literal text, because
 * mammoth's raw text leaves them out and contract questions refer to them ("section 2"). Covers
 * the common cases: numbering set on the paragraph or inherited from its style, level formats
 * (decimal, letters, roman), level text templates ("%1.%2"), start values, start overrides, and
 * legal-style numbering. Bullets get no label. Returns the XML unchanged if it cannot be parsed.
 */
export function labelNumberedParagraphs(documentXml, numberingXml, stylesXml) {
  const parse = (xml) => new DOMParser({ errorHandler: () => {} }).parseFromString(xml, 'text/xml');
  let doc;
  let numbering;
  let styles;
  try {
    doc = parse(documentXml);
    numbering = readNumbering(parse(numberingXml));
    styles = readStyles(stylesXml ? parse(stylesXml) : null);
  } catch {
    return documentXml;
  }
  if (!doc?.documentElement) return documentXml;

  const { abstractNums, nums } = numbering;

  /** Follow numStyleLink (numbering defined through a numbering style) to the real definition. */
  function abstractFor(numId) {
    let abstractId = nums.get(numId)?.abstractNumId ?? null;
    for (let depth = 0; depth < 3 && abstractId !== null; depth++) {
      const abs = abstractNums.get(abstractId);
      if (!abs?.numStyleLink) return abstractId;
      const linkedNum = styles.get(abs.numStyleLink)?.numId;
      abstractId = linkedNum ? (nums.get(linkedNum)?.abstractNumId ?? null) : null;
    }
    return abstractId;
  }

  /** The (numId, ilvl) a paragraph is numbered with, from its own properties or its style chain. */
  function numberingFor(p) {
    const pPr = wChild(p, 'pPr');
    const numPr = wChild(pPr, 'numPr');
    const styleId = wVal(wChild(pPr, 'pStyle'));
    let numId = wVal(wChild(numPr, 'numId'));
    let ilvl = wVal(wChild(numPr, 'ilvl'));
    let styleIlvl = null;
    for (let id = styleId, depth = 0; id && depth < 10; depth++) {
      const style = styles.get(id);
      if (!style) break;
      if (style.numId !== null || style.ilvl !== null) {
        numId ??= style.numId;
        styleIlvl ??= style.ilvl;
        if (numId !== null) break;
      }
      id = style.basedOn;
    }
    if (numId === null || numId === '0') return null;
    const abstractId = abstractFor(numId);
    const abs = abstractNums.get(abstractId);
    if (!abs) return null;
    if (ilvl === null && styleIlvl !== null) ilvl = styleIlvl;
    if (ilvl === null && styleId) {
      for (const [index, level] of abs.levels) if (level.pStyle === styleId) ilvl = String(index);
    }
    return { numId, abstractId, abs, ilvl: Math.min(Math.max(Number(ilvl ?? 0), 0), 8) };
  }

  const counters = new Map();
  const startedNums = new Set();
  let changed = false;

  // A static copy: xmldom's live list is rebuilt from the whole tree after every insertion, which
  // made long numbered contracts take minutes.
  const paragraphs = Array.from(doc.getElementsByTagNameNS(W, 'p'));
  for (const p of paragraphs) {
    const found = numberingFor(p);
    if (!found) continue;
    const { numId, abstractId, abs, ilvl } = found;
    const overrides = nums.get(numId)?.overrides ?? new Map();
    const levelAt = (k) => overrides.get(k)?.level ?? abs.levels.get(k) ?? null;
    const level = levelAt(ilvl);
    if (!level) continue;

    let values = counters.get(abstractId);
    if (!values) counters.set(abstractId, (values = []));
    if (!startedNums.has(numId)) {
      startedNums.add(numId);
      for (const [k, override] of overrides) {
        if (override.startOverride !== null) values[k] = override.startOverride - 1;
      }
    }
    values[ilvl] = values[ilvl] === undefined ? level.start : values[ilvl] + 1;
    for (let k = ilvl + 1; k < 9; k++) values[k] = undefined;

    if (level.numFmt === 'bullet' || level.numFmt === 'none' || !level.lvlText) continue;
    const label = level.lvlText
      .replace(/%([1-9])/g, (_, digit) => {
        const k = Number(digit) - 1;
        const kLevel = levelAt(k);
        const value = values[k] ?? kLevel?.start ?? 1;
        return formatNumber(value, level.isLgl ? 'decimal' : (kLevel?.numFmt ?? 'decimal'));
      })
      .trim();
    if (!label) continue;

    const run = doc.createElementNS(W, 'w:r');
    const t = doc.createElementNS(W, 'w:t');
    t.setAttribute('xml:space', 'preserve');
    t.appendChild(doc.createTextNode(level.suff === 'nothing' ? label : `${label} `));
    run.appendChild(t);
    const pPr = wChild(p, 'pPr');
    p.insertBefore(run, pPr ? pPr.nextSibling : p.firstChild);
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(doc) : documentXml;
}

// --- DOCX --------------------------------------------------------------------------------------

async function extractDocx(bytes, { maxPages, wordsPerPage, maxXmlBytes }) {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Rejection('not_docx');
  }
  const { parts, mainPath, related } = await readParsedParts(zip, maxXmlBytes);
  if (!parts.has(mainPath)) throw new Rejection('not_docx');
  const text = (name) => (parts.has(name) ? decodeXml(parts.get(name)) : null);

  // Reject on the declared page count before parsing the body.
  const pages = declaredPages(text('docProps/app.xml'));
  if (pages !== null && pages > maxPages) throw new Rejection('too_many_pages', pages);

  const numberingXml = text(related.numbering);
  if (numberingXml) {
    const documentXml = text(mainPath);
    const labeled = labelNumberedParagraphs(documentXml, numberingXml, text(related.styles));
    if (labeled !== documentXml) parts.set(mainPath, Buffer.from(labeled, 'utf8'));
  }

  // mammoth gets a package of only the parts read above, so it never inflates anything else
  // (images, or a part reached in a way the reading above missed) without the cap.
  const capped = new JSZip();
  for (const [name, content] of parts) capped.file(name, content);
  const input = await capped.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  parts.clear();

  let raw;
  try {
    raw = (await mammoth.extractRawText({ buffer: input })).value;
  } catch {
    throw new Rejection('unreadable');
  }
  if (pages !== null) return { text: raw, pageCount: pages, pageCountMethod: 'app_xml' };
  const words = raw.split(/\s+/).filter(Boolean).length;
  const pageCount = Math.max(1, Math.ceil(words / wordsPerPage));
  if (pageCount > maxPages) throw new Rejection('too_many_pages', pageCount);
  return { text: raw, pageCount, pageCountMethod: 'word_count' };
}

// --- Entry point -------------------------------------------------------------------------------

async function run({ kind, bytes, maxPages, wordsPerPage, maxXmlBytes }) {
  try {
    const result =
      kind === 'pdf'
        ? await extractPdf(bytes, { maxPages })
        : await extractDocx(bytes, { maxPages, wordsPerPage, maxXmlBytes });
    return { ok: true, ...result };
  } catch (err) {
    if (err instanceof Rejection) {
      return { ok: false, reason: err.reason, pageCount: err.pageCount };
    }
    // Anything else is a file the parsers could not handle (including stack overflows on deeply
    // nested objects). Only the error name leaves the worker: messages can quote content.
    return { ok: false, reason: 'unreadable', errorName: err?.name ?? typeof err };
  }
}

if (parentPort && workerData) {
  // Libraries are loaded: say so and wait for the go-ahead, so the memory watchdog in
  // extractProcess.mjs counts only what the document itself costs.
  const port = parentPort;
  await new Promise((resolve) => {
    port.once('message', resolve);
    port.postMessage({ ready: true });
  });
  port.postMessage(await run(workerData));
}
