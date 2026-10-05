/**
 * Port of pdf.js's TextLayerBuilder selection fix (pdfjs-dist/web/pdf_viewer.mjs), which react-pdf
 * does not include. In Safari and Chromium before 148, dragging a selection past the end of a line
 * extends it to the end of the page, because the text layer's `.endOfContent` element sits after
 * all the text. While a selection is made, this moves that element next to where the selection
 * ends, and puts it back when the pointer is released. Firefox and newer Chromium select
 * correctly on their own, so it does nothing there.
 */

function needsFix(sample: Element): boolean {
  if (getComputedStyle(sample).getPropertyValue('-moz-user-select') === 'none') return false;
  const ua = navigator.userAgent;
  const chromium = /\bChrome\/(\d+)\b/.exec(ua)?.[1];
  return !chromium || Number(chromium) < 148;
}

/** Install the fix for the text layers inside `container`. Returns a function that removes it. */
export function installTextLayerSelectionFix(container: HTMLElement): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const layers = () => [...container.querySelectorAll<HTMLElement>('.textLayer')];
  const endOf = (layer: Element) => layer.querySelector<HTMLElement>(':scope .endOfContent');

  const reset = () => {
    for (const layer of layers()) {
      const end = endOf(layer);
      if (end) {
        // Always back to the end of the layer, as upstream does: the selection handler can also
        // have moved it between the layer's own children.
        layer.append(end);
        end.style.width = '';
        end.style.height = '';
        end.style.userSelect = '';
      }
      layer.classList.remove('selecting');
    }
  };

  let pointerDown = false;
  let applies: boolean | undefined;
  let previous: Range | null = null;
  document.addEventListener('pointerdown', () => (pointerDown = true), { signal });
  document.addEventListener(
    'pointerup',
    () => {
      pointerDown = false;
      reset();
    },
    { signal },
  );
  window.addEventListener('blur', () => ((pointerDown = false), reset()), { signal });
  document.addEventListener('keyup', () => !pointerDown && reset(), { signal });
  document.addEventListener(
    'selectionchange',
    () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) {
        reset();
        return;
      }
      const range = selection.getRangeAt(0);
      const all = layers();
      if (all.length === 0 || !all.some((layer) => range.intersectsNode(layer))) return;
      applies ??= needsFix(all[0]!);
      if (!applies) return;

      const modifyStart =
        previous !== null &&
        (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
      if (!modifyStart && range.endOffset === 0 && anchor) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
          anchor = anchor?.previousSibling ?? null;
        } while (anchor && anchor.childNodes.length === 0);
      }
      const element = anchor instanceof Element ? anchor : null;
      const layer = element?.parentElement?.closest<HTMLElement>('.textLayer');
      const end = layer ? endOf(layer) : null;
      if (layer && end && element?.parentElement && container.contains(layer)) {
        end.style.width = layer.style.width;
        end.style.height = layer.style.height;
        end.style.userSelect = 'text';
        element.parentElement.insertBefore(end, modifyStart ? element : element.nextSibling);
      }
      previous = range.cloneRange();
    },
    { signal },
  );
  return () => {
    controller.abort();
    reset();
  };
}
