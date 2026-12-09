import JSZip from 'jszip';
import {
  walkSectionDocument,
  type WalkedBlock,
  type WalkedTable,
  type WalkTarget,
} from './walker.ts';
import {
  getChildElements,
  getChildElementsByLocalName,
  getElementLocalName,
  isSectionXmlPath,
  parseXmlDocument,
  sortSectionPaths,
} from './xmlDom.ts';

export interface PreviewCharStyle {
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

export interface PreviewParaStyle {
  textAlign?: 'left' | 'center' | 'right' | 'justify';
}

export interface OriginalPreviewImage {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ParsedPreviewLayout {
  /** walker.ts nodeId -> character style resolved from Contents/header.xml hh:charPr */
  nodeCharStyles: Record<string, PreviewCharStyle>;
  /** walker.ts paragraph block id -> paragraph alignment resolved from Contents/header.xml hh:paraPr */
  paragraphStyles: Record<string, PreviewParaStyle>;
  /** walker.ts table block id -> normalized column width percentages summing to 100 */
  tableColumnWidthsPct: Record<string, number[]>;
  /** Original Hancom-generated preview image if present in ZIP (e.g. Preview/PrvImage.png) */
  originalPreviewImage: OriginalPreviewImage | null;
}

interface HeaderStyleMaps {
  charPr: Record<string, PreviewCharStyle>;
  paraPr: Record<string, PreviewParaStyle>;
}

function collectElementsByLocalName(root: Node, localName: string, out: Element[] = []): Element[] {
  const children = getChildElements(root);
  for (const child of children) {
    if (getElementLocalName(child) === localName) {
      out.push(child);
    }
    collectElementsByLocalName(child, localName, out);
  }
  return out;
}

function normalizeHexColor(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function mapHorizontalAlign(raw: string | null): PreviewParaStyle['textAlign'] | undefined {
  if (!raw) return undefined;
  switch (raw.trim().toUpperCase()) {
    case 'LEFT':
      return 'left';
    case 'CENTER':
      return 'center';
    case 'RIGHT':
      return 'right';
    case 'JUSTIFY':
    case 'DISTRIBUTE':
    case 'DISTRIBUTE_SPACE':
      return 'justify';
    default:
      return undefined;
  }
}

/**
 * Parses `Contents/header.xml` for `<hh:charPr>` (height in 1/100 pt, bold, italic, textColor)
 * and `<hh:paraPr>` (`<hh:align horizontal="..."/>`).
 * Unknown or missing attributes safely omit properties so the preview falls back to defaults.
 */
export function parseHeaderStyles(headerXml: string): HeaderStyleMaps {
  const charPr: Record<string, PreviewCharStyle> = {};
  const paraPr: Record<string, PreviewParaStyle> = {};

  if (!headerXml) return { charPr, paraPr };

  const doc = parseXmlDocument(headerXml);
  const root = doc.documentElement;
  if (!root) return { charPr, paraPr };

  const charPrElements = collectElementsByLocalName(root, 'charPr');
  for (const el of charPrElements) {
    const id = el.getAttribute('id')?.trim();
    if (!id) continue;

    const style: PreviewCharStyle = {};

    const rawHeight = parseInt(el.getAttribute('height') || '', 10);
    if (Number.isFinite(rawHeight) && rawHeight > 0) {
      // HWPX height is in 1/100 pt (e.g. 1000 = 10pt); clamp for readable web preview
      const pt = rawHeight / 100;
      style.fontSizePt = Math.min(36, Math.max(7, pt));
    }

    const boldChild = getChildElementsByLocalName(el, 'bold')[0];
    if (boldChild && boldChild.getAttribute('value') !== '0') {
      style.bold = true;
    }

    const italicChild = getChildElementsByLocalName(el, 'italic')[0];
    if (italicChild && italicChild.getAttribute('value') !== '0') {
      style.italic = true;
    }

    const color = normalizeHexColor(el.getAttribute('textColor'));
    if (color) {
      style.color = color;
    }

    charPr[id] = style;
  }

  const paraPrElements = collectElementsByLocalName(root, 'paraPr');
  for (const el of paraPrElements) {
    const id = el.getAttribute('id')?.trim();
    if (!id) continue;

    const alignChild = getChildElementsByLocalName(el, 'align')[0];
    const textAlign = mapHorizontalAlign(alignChild?.getAttribute('horizontal') ?? null);
    if (textAlign) {
      paraPr[id] = { textAlign };
    }
  }

  return { charPr, paraPr };
}

function findNearestAncestorByLocalName(startNode: Node | null, localName: string): Element | null {
  let cur: Node | null = startNode;
  while (cur) {
    if (cur.nodeType === 1 && getElementLocalName(cur) === localName) {
      return cur as Element;
    }
    cur = cur.parentNode;
  }
  return null;
}

function getTargetAnchorElement(target: WalkTarget): Element {
  switch (target.kind) {
    case 'simple-t':
    case 'mixed-text-node':
      return target.tElement;
    case 'empty-paragraph':
      return target.runElement;
    case 'empty-cell': {
      const subList = getChildElementsByLocalName(target.tcElement, 'subList')[0] ?? target.tcElement;
      const firstP = getChildElementsByLocalName(subList, 'p')[0];
      const firstRun = firstP ? getChildElementsByLocalName(firstP, 'run')[0] : undefined;
      return firstRun ?? firstP ?? target.tcElement;
    }
  }
}

/**
 * Computes approximate column width percentages from `<hp:cellSz width="..."/>`
 * across all rows of an `<hp:tbl>`, respecting `<hp:cellSpan>` and `<hp:cellAddr>`.
 */
function computeTableColumnWidthsPct(tblEl: Element, fallbackColCount: number): number[] {
  const trElements = getChildElementsByLocalName(tblEl, 'tr');
  const colCount = Math.max(
    1,
    parseInt(tblEl.getAttribute('colCnt') || '', 10) || fallbackColCount || 1
  );

  const singleColWidths: Array<number | null> = new Array(colCount).fill(null);
  const spanFallbackWidths: Array<number | null> = new Array(colCount).fill(null);
  const occupied: boolean[][] = [];

  trElements.forEach((trEl, rowIdx) => {
    if (!occupied[rowIdx]) occupied[rowIdx] = [];
    let cursorCol = 0;

    for (const tcEl of getChildElementsByLocalName(trEl, 'tc')) {
      const spanEl = getChildElementsByLocalName(tcEl, 'cellSpan')[0];
      const colSpan = Math.max(1, parseInt(spanEl?.getAttribute('colSpan') || '1', 10) || 1);
      const rowSpan = Math.max(1, parseInt(spanEl?.getAttribute('rowSpan') || '1', 10) || 1);

      const addrEl = getChildElementsByLocalName(tcEl, 'cellAddr')[0];
      const parsedAddrCol = parseInt(addrEl?.getAttribute('colAddr') || '', 10);

      let startCol: number;
      if (Number.isFinite(parsedAddrCol) && parsedAddrCol >= 0 && parsedAddrCol < colCount) {
        startCol = parsedAddrCol;
      } else {
        while (occupied[rowIdx][cursorCol]) {
          cursorCol++;
        }
        startCol = cursorCol;
      }

      for (let dr = 0; dr < rowSpan; dr++) {
        if (!occupied[rowIdx + dr]) occupied[rowIdx + dr] = [];
        for (let dc = 0; dc < colSpan; dc++) {
          occupied[rowIdx + dr][startCol + dc] = true;
        }
      }
      cursorCol = Math.max(cursorCol, startCol + colSpan);

      const szEl = getChildElementsByLocalName(tcEl, 'cellSz')[0];
      const width = parseInt(szEl?.getAttribute('width') || '', 10);
      if (Number.isFinite(width) && width > 0) {
        if (colSpan === 1 && startCol < colCount && singleColWidths[startCol] === null) {
          singleColWidths[startCol] = width;
        } else if (colSpan > 1) {
          const perCol = width / colSpan;
          for (let dc = 0; dc < colSpan && startCol + dc < colCount; dc++) {
            if (spanFallbackWidths[startCol + dc] === null) {
              spanFallbackWidths[startCol + dc] = perCol;
            }
          }
        }
      }
    }
  });

  const mergedWidths = singleColWidths.map((w, idx) => w ?? spanFallbackWidths[idx]);
  const knownWidths = mergedWidths.filter((w): w is number => w !== null && w > 0);

  if (knownWidths.length === 0) {
    const equal = 100 / colCount;
    return new Array(colCount).fill(equal);
  }

  const avgKnown = knownWidths.reduce((sum, w) => sum + w, 0) / knownWidths.length;
  const filled = mergedWidths.map((w) => (w !== null && w > 0 ? w : avgKnown));
  const total = filled.reduce((sum, w) => sum + w, 0);

  return filled.map((w) => Number(((w / total) * 100).toFixed(2)));
}

/**
 * Finds the `<hp:tbl>` DOM element corresponding to a `WalkedTable` by climbing from its
 * first descendant target element by exact nesting difference.
 */
function findTableElementForWalkedTable(walkedTable: WalkedTable): Element | null {
  function findFirstTargetWithExtraDepth(
    blocks: WalkedBlock[],
    extraTableDepth: number
  ): { target: WalkTarget; extraDepth: number } | null {
    for (const block of blocks) {
      if (block.type === 'paragraph') {
        for (const group of block.groups) {
          for (const item of group.items) {
            if (item.kind === 'target') {
              return { target: item.target, extraDepth: extraTableDepth };
            }
          }
        }
      } else {
        for (const row of block.rows) {
          for (const cell of row.cells) {
            const nested = findFirstTargetWithExtraDepth(cell.blocks, extraTableDepth + 1);
            if (nested) return nested;
          }
        }
      }
    }
    return null;
  }

  for (const row of walkedTable.rows) {
    for (const cell of row.cells) {
      const found = findFirstTargetWithExtraDepth(cell.blocks, 0);
      if (found) {
        let tblEl = findNearestAncestorByLocalName(getTargetAnchorElement(found.target), 'tbl');
        for (let up = 0; up < found.extraDepth && tblEl; up++) {
          tblEl = findNearestAncestorByLocalName(tblEl.parentNode, 'tbl');
        }
        return tblEl;
      }
    }
  }
  return null;
}

function extractLayoutFromWalkedBlocks(
  blocks: WalkedBlock[],
  headerStyles: HeaderStyleMaps,
  nodeCharStyles: Record<string, PreviewCharStyle>,
  paragraphStyles: Record<string, PreviewParaStyle>,
  tableColumnWidthsPct: Record<string, number[]>
): void {
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      let paraStyleCaptured = false;

      for (const group of block.groups) {
        for (const item of group.items) {
          if (item.kind !== 'target') continue;
          const anchor = getTargetAnchorElement(item.target);

          const runEl = findNearestAncestorByLocalName(anchor, 'run');
          const charPrId = runEl?.getAttribute('charPrIDRef')?.trim();
          if (charPrId && headerStyles.charPr[charPrId]) {
            nodeCharStyles[item.target.nodeId] = headerStyles.charPr[charPrId];
          }

          if (!paraStyleCaptured) {
            const pEl = findNearestAncestorByLocalName(anchor, 'p');
            const paraPrId = pEl?.getAttribute('paraPrIDRef')?.trim();
            if (paraPrId && headerStyles.paraPr[paraPrId]) {
              paragraphStyles[block.id] = headerStyles.paraPr[paraPrId];
            }
            paraStyleCaptured = true;
          }
        }
      }
      continue;
    }

    const tblEl = findTableElementForWalkedTable(block);
    if (tblEl) {
      tableColumnWidthsPct[block.id] = computeTableColumnWidthsPct(tblEl, block.colCount);
    }

    for (const row of block.rows) {
      for (const cell of row.cells) {
        extractLayoutFromWalkedBlocks(
          cell.blocks,
          headerStyles,
          nodeCharStyles,
          paragraphStyles,
          tableColumnWidthsPct
        );
      }
    }
  }
}

/**
 * Extracts read-only preview styling (`Contents/header.xml` charPr/paraPr),
 * table column width ratios (`<hp:cellSz>`), and optional `Preview/PrvImage.png`
 * keyed by the exact IDs produced by `lib/hwpx/walker.ts`.
 */
export async function parsePreviewLayout(
  buffer: Uint8Array | ArrayBuffer | Buffer
): Promise<ParsedPreviewLayout> {
  const zip = await JSZip.loadAsync(buffer, { createFolders: false });
  const allFiles = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

  // 1. Parse Contents/header.xml styles if present
  const headerPath = allFiles.find((f) => /^Contents\/header\.xml$/i.test(f));
  const headerXml = headerPath ? await zip.files[headerPath].async('string') : '';
  const headerStyles = parseHeaderStyles(headerXml);

  // 2. Walk every section using unified walker.ts so every ID aligns 1:1 with DocumentEditor
  const sectionPaths = sortSectionPaths(allFiles.filter(isSectionXmlPath));
  const nodeCharStyles: Record<string, PreviewCharStyle> = {};
  const paragraphStyles: Record<string, PreviewParaStyle> = {};
  const tableColumnWidthsPct: Record<string, number[]> = {};

  for (let sIdx = 0; sIdx < sectionPaths.length; sIdx++) {
    const xmlText = await zip.files[sectionPaths[sIdx]].async('string');
    const doc = parseXmlDocument(xmlText);
    const walkedBlocks = walkSectionDocument(doc, sIdx);
    extractLayoutFromWalkedBlocks(
      walkedBlocks,
      headerStyles,
      nodeCharStyles,
      paragraphStyles,
      tableColumnWidthsPct
    );
  }

  // 3. Extract Preview/PrvImage.png (if bundled by Hancom Office)
  const previewPath =
    allFiles.find((f) => /^Preview\/PrvImage\.png$/i.test(f)) ??
    allFiles.find((f) => /^Preview\/PrvImage\.(png|jpe?g|gif|bmp)$/i.test(f));

  let originalPreviewImage: OriginalPreviewImage | null = null;
  if (previewPath) {
    const bytes = await zip.files[previewPath].async('uint8array');
    if (bytes.byteLength > 0) {
      const ext = previewPath.split('.').pop()?.toLowerCase();
      const mimeType =
        ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'gif'
            ? 'image/gif'
            : ext === 'bmp'
              ? 'image/bmp'
              : 'image/png';
      originalPreviewImage = {
        path: previewPath,
        mimeType,
        bytes,
      };
    }
  }

  return {
    nodeCharStyles,
    paragraphStyles,
    tableColumnWidthsPct,
    originalPreviewImage,
  };
}
