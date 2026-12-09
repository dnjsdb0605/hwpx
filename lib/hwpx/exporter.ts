import JSZip from 'jszip';
import { walkSectionDocument } from './walker.ts';
import {
  getChildElements,
  getChildElementsByLocalName,
  getElementLocalName,
  isSectionXmlPath,
  parseXmlDocument,
  resolveHpNamespace,
  serializeXmlDocument,
  sortSectionPaths,
} from './xmlDom.ts';
import { readZipCentralDirectory } from './zipMeta.ts';

function ensureParagraphAndRunForCell(doc: Document, tcEl: Element): Element {
  const hpNs = resolveHpNamespace(doc, tcEl);
  const targetContainer: Element = getChildElementsByLocalName(tcEl, 'subList')[0] ?? tcEl;
  let firstP = getChildElementsByLocalName(targetContainer, 'p')[0];

  if (!firstP) {
    firstP = doc.createElementNS(hpNs.uri, `${hpNs.prefix}:p`);
    targetContainer.appendChild(firstP);
  }

  let firstRun = getChildElementsByLocalName(firstP, 'run')[0];
  if (!firstRun) {
    firstRun = doc.createElementNS(hpNs.uri, `${hpNs.prefix}:run`);
    firstP.appendChild(firstRun);
  }

  return firstRun;
}

/**
 * Walks up from a modified node to find the nearest ancestor `<hp:p>` matching the `hp` namespace URI.
 */
function findNearestAncestorHpParagraph(startNode: Node | null, hpUri: string): Element | null {
  let cur: Node | null = startNode;
  while (cur) {
    if (cur.nodeType === 1) {
      const el = cur as Element;
      if (getElementLocalName(el) === 'p' && el.namespaceURI === hpUri) {
        return el;
      }
    }
    cur = cur.parentNode;
  }
  return null;
}

/**
 * Removes direct-child `<hp:linesegarray>` elements (matching the `hp` namespace URI)
 * from a modified `<hp:p>`. Hancom Office 2022 treats stale `<hp:linesegarray>` line-break caches
 * (whose `textpos` exceeds the new text length) as document tampering; removing it lets Hancom
 * cleanly recompute line layout on open while leaving unmodified paragraphs byte-identical.
 */
function removeDirectHpLinesegarray(pEl: Element, hpUri: string): void {
  const children = getChildElements(pEl);
  for (const child of children) {
    if (getElementLocalName(child) === 'linesegarray' && child.namespaceURI === hpUri) {
      pEl.removeChild(child);
    }
  }
}

/**
 * Updates only editable <hp:t> text content / mixed-content Text nodes inside a single section XML
 * using the unified lib/hwpx/walker.ts DOM walker and standard DOM APIs.
 * Never reconstructs styles, borders, attributes, XML declarations, or namespaces.
 * Only paragraphs whose text actually changed have their direct `<hp:linesegarray>` cache removed.
 */
export function applyUpdatesToSectionXml(
  xmlText: string,
  sectionIndex: number,
  updatedTexts: Record<string, string>
): { xml: string; modified: boolean } {
  const doc = parseXmlDocument(xmlText);
  if (!doc.documentElement) {
    return { xml: xmlText, modified: false };
  }

  let modified = false;
  const modifiedParagraphs = new Map<Element, string>();

  const recordModifiedParagraph = (anchorEl: Element): void => {
    const hpUri = resolveHpNamespace(doc, anchorEl).uri;
    const nearestP = findNearestAncestorHpParagraph(anchorEl, hpUri);
    if (nearestP) {
      modifiedParagraphs.set(nearestP, hpUri);
    }
  };

  walkSectionDocument(doc, sectionIndex, {
    onTarget: (target) => {
      if (!Object.prototype.hasOwnProperty.call(updatedTexts, target.nodeId)) {
        return;
      }

      const nextValue = updatedTexts[target.nodeId];

      if (target.kind === 'simple-t') {
        if ((target.tElement.textContent ?? '') !== nextValue) {
          target.tElement.textContent = nextValue;
          modified = true;
          recordModifiedParagraph(target.tElement);
        }
        return;
      }

      if (target.kind === 'mixed-text-node') {
        // Update ONLY this specific Text node so sibling <hp:tab/>, <hp:lineBreak/>, <hp:fwSpace/> stay intact
        if ((target.textNode.nodeValue ?? '') !== nextValue) {
          target.textNode.nodeValue = nextValue;
          modified = true;
          recordModifiedParagraph(target.tElement);
        }
        return;
      }

      if (target.kind === 'empty-cell') {
        if (nextValue.length > 0) {
          const runEl = ensureParagraphAndRunForCell(doc, target.tcElement);
          const hpNs = resolveHpNamespace(doc, runEl);
          const newTEl = doc.createElementNS(hpNs.uri, `${hpNs.prefix}:t`);
          newTEl.textContent = nextValue;
          runEl.appendChild(newTEl);
          modified = true;
          recordModifiedParagraph(newTEl);
        }
        return;
      }

      if (target.kind === 'empty-paragraph') {
        if (nextValue.length > 0) {
          const hpNs = resolveHpNamespace(doc, target.runElement);
          const newTEl = doc.createElementNS(hpNs.uri, `${hpNs.prefix}:t`);
          newTEl.textContent = nextValue;
          target.runElement.appendChild(newTEl);
          modified = true;
          recordModifiedParagraph(newTEl);
        }
      }
    },
  });

  if (!modified) {
    return { xml: xmlText, modified: false };
  }

  for (const [pEl, hpUri] of modifiedParagraphs.entries()) {
    removeDirectHpLinesegarray(pEl, hpUri);
  }

  return { xml: serializeXmlDocument(doc, xmlText), modified: true };
}

function toUint8Array(input: Uint8Array | ArrayBuffer | Buffer): Uint8Array {
  if (input instanceof Uint8Array) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}

/**
 * Lossless HWPX exporter:
 * 1. Reads original ZIP Central Directory entries & compression methods without synthesizing folder entries.
 * 2. Replaces only <hp:t> textContent (or mixed-content Text nodes, or injects <hp:t> for empty cells)
 *    via unified walker.ts + DOM API, and removes stale direct `<hp:linesegarray>` ONLY from edited `<hp:p>`.
 * 3. Writes `mimetype` FIRST with compression: "STORE" (uncompressed).
 * 4. Preserves exact original ZIP entries, order, and per-entry compression methods (STORE / DEFLATE)
 *    without injecting synthetic directory entries.
 */
export async function exportHwpxBuffer(
  originalBuffer: Uint8Array | ArrayBuffer | Buffer,
  updatedTexts: Record<string, string>
): Promise<Uint8Array> {
  const origBytes = toUint8Array(originalBuffer);
  const origCentralEntries = readZipCentralDirectory(origBytes);
  const origZip = await JSZip.loadAsync(origBytes, { createFolders: false });

  const sectionPaths = sortSectionPaths(
    origCentralEntries
      .filter((entry) => !entry.isDirectory && isSectionXmlPath(entry.name))
      .map((entry) => entry.name)
  );
  const sectionIndexByPath = new Map<string, number>();
  sectionPaths.forEach((p, idx) => sectionIndexByPath.set(p, idx));

  const outZip = new JSZip();

  // 1. Write `mimetype` FIRST with STORE (uncompressed) and createFolders: false
  const origMimetypeEntry = origZip.files['mimetype'];
  const mimetypeContent = origMimetypeEntry
    ? await origMimetypeEntry.async('uint8array')
    : new TextEncoder().encode('application/hwp+zip');

  outZip.file('mimetype', mimetypeContent, {
    compression: 'STORE',
    createFolders: false,
    date: origMimetypeEntry?.date,
  });

  // 2. Write remaining entries in exact original Central Directory order & compression method
  for (const cdEntry of origCentralEntries) {
    const entryName = cdEntry.name;
    if (entryName === 'mimetype') continue;

    const zipEntry = origZip.files[entryName];
    const origCompression: 'STORE' | 'DEFLATE' = cdEntry.compressionMethod === 0 ? 'STORE' : 'DEFLATE';
    const compressionOpts =
      origCompression === 'DEFLATE' ? { compressionOptions: { level: 6 } } : {};

    if (cdEntry.isDirectory) {
      // Only emit a directory entry if it actually existed in the original ZIP
      outZip.file(entryName, new Uint8Array(0), {
        dir: true,
        compression: 'STORE',
        createFolders: false,
        date: zipEntry?.date,
      });
      continue;
    }

    if (!zipEntry) continue;

    const sectionIdx = sectionIndexByPath.get(entryName);
    if (sectionIdx !== undefined) {
      const origXml = await zipEntry.async('string');
      const { xml, modified } = applyUpdatesToSectionXml(origXml, sectionIdx, updatedTexts);

      if (modified) {
        outZip.file(entryName, new TextEncoder().encode(xml), {
          compression: origCompression,
          ...compressionOpts,
          createFolders: false,
          date: zipEntry.date,
        });
      } else {
        // Unmodified section: copy raw bytes verbatim with original compression method
        const rawBytes = await zipEntry.async('uint8array');
        outZip.file(entryName, rawBytes, {
          compression: origCompression,
          ...compressionOpts,
          createFolders: false,
          date: zipEntry.date,
        });
      }
    } else {
      // Verbatim binary copy preserving original compression method (e.g. STORE for PNGs, DEFLATE for XML)
      const rawBytes = await zipEntry.async('uint8array');
      outZip.file(entryName, rawBytes, {
        compression: origCompression,
        ...compressionOpts,
        createFolders: false,
        date: zipEntry.date,
      });
    }
  }

  return outZip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
