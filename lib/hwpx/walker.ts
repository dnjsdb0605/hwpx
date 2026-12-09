import type { InlineMarkerToken } from './types.ts';
import {
  getChildElements,
  getChildElementsByLocalName,
  getElementLocalName,
  hasChildElements,
} from './xmlDom.ts';

/**
 * Subtrees that must never be walked into:
 * - ctrl / fieldBegin / fieldEnd: markers stay completely untouched (fieldBegin/fieldEnd only update UI metadata stack)
 * - header / footer / footNote / endNote / comment / hiddenComment: excluded in v1
 * - secPr / colPr: section/column layout metadata
 */
const EXCLUDED_SUBTREE_NAMES = new Set([
  'ctrl',
  'header',
  'footer',
  'footNote',
  'endNote',
  'fieldBegin',
  'fieldEnd',
  'secPr',
  'colPr',
  'comment',
  'hiddenComment',
]);

export interface ActiveFieldMeta {
  fieldType: string;
  fieldName?: string;
}

export type WalkTarget =
  | {
      kind: 'simple-t';
      nodeId: string;
      tElement: Element;
      initialText: string;
      fieldType?: string;
      fieldName?: string;
    }
  | {
      kind: 'mixed-text-node';
      nodeId: string;
      tElement: Element;
      textNode: Text;
      initialText: string;
      fieldType?: string;
      fieldName?: string;
    }
  | {
      kind: 'empty-paragraph';
      nodeId: string;
      runElement: Element;
      initialText: '';
      fieldType?: string;
      fieldName?: string;
    }
  | {
      kind: 'empty-cell';
      nodeId: string;
      tcElement: Element;
      initialText: '';
      fieldType?: string;
      fieldName?: string;
    };

export interface WalkInlineGroup {
  groupId: string;
  hasMixedContent: boolean;
  items: Array<
    | { kind: 'target'; target: WalkTarget }
    | { kind: 'marker'; marker: InlineMarkerToken }
  >;
}

export interface WalkedParagraph {
  type: 'paragraph';
  id: string;
  paragraphIndex: number;
  groups: WalkInlineGroup[];
}

export interface WalkedTableCell {
  rowIndex: number;
  colIndex: number;
  colSpan: number;
  rowSpan: number;
  blocks: WalkedBlock[];
}

export interface WalkedTableRow {
  rowIndex: number;
  cells: WalkedTableCell[];
}

export interface WalkedTable {
  type: 'table';
  id: string;
  tableIndex: number;
  depth: number;
  rowCount: number;
  colCount: number;
  rows: WalkedTableRow[];
}

export type WalkedBlock = WalkedParagraph | WalkedTable;

export interface WalkSectionCallbacks {
  onTarget?: (target: WalkTarget) => void;
}

function getInlineMarkerInfo(el: Element): InlineMarkerToken {
  const tagName = getElementLocalName(el);
  switch (tagName) {
    case 'tab':
      return { kind: 'marker', tagName, symbol: '→', label: '탭 (원본 서식 유지)' };
    case 'lineBreak':
      return { kind: 'marker', tagName, symbol: '↵', label: '줄바꿈 (원본 서식 유지)' };
    case 'fwSpace':
      return { kind: 'marker', tagName, symbol: '␣', label: '전각 공백 (원본 서식 유지)' };
    case 'nbSpace':
      return { kind: 'marker', tagName, symbol: '⍽', label: '줄바꿈 방지 공백 (원본 서식 유지)' };
    case 'hyphen':
      return { kind: 'marker', tagName, symbol: '‐', label: '하이픈 (원본 서식 유지)' };
    default:
      return { kind: 'marker', tagName, symbol: '·', label: `${tagName} 요소 (원본 서식 유지)` };
  }
}

function extractFieldMeta(fieldBeginEl: Element): ActiveFieldMeta {
  const fieldType = fieldBeginEl.getAttribute('type') || 'FIELD';
  const rawName = fieldBeginEl.getAttribute('name')?.trim();
  return {
    fieldType,
    ...(rawName ? { fieldName: rawName } : {}),
  };
}

/**
 * Inspects `<hp:ctrl>`, `<hp:fieldBegin>`, or `<hp:fieldEnd>` solely to maintain
 * active field UI metadata (`fieldStack`). Never descends into header/footer/footnote/ctrl subtrees.
 */
function updateFieldStackFromControl(el: Element, fieldStack: ActiveFieldMeta[]): void {
  const local = getElementLocalName(el);
  if (local === 'fieldBegin') {
    fieldStack.push(extractFieldMeta(el));
    return;
  }
  if (local === 'fieldEnd') {
    if (fieldStack.length > 0) fieldStack.pop();
    return;
  }
  if (local !== 'ctrl') return;

  for (const child of getChildElements(el)) {
    const childLocal = getElementLocalName(child);
    if (childLocal === 'fieldBegin') {
      fieldStack.push(extractFieldMeta(child));
    } else if (childLocal === 'fieldEnd') {
      if (fieldStack.length > 0) fieldStack.pop();
    }
  }
}

function getCurrentField(fieldStack: ActiveFieldMeta[]): ActiveFieldMeta | undefined {
  return fieldStack.length > 0 ? fieldStack[fieldStack.length - 1] : undefined;
}

function parseCellSpan(tcEl: Element): { colSpan: number; rowSpan: number } {
  const cellSpanEl = getChildElementsByLocalName(tcEl, 'cellSpan')[0];
  const colSpan = Math.max(1, parseInt(cellSpanEl?.getAttribute('colSpan') || '1', 10) || 1);
  const rowSpan = Math.max(1, parseInt(cellSpanEl?.getAttribute('rowSpan') || '1', 10) || 1);
  return { colSpan, rowSpan };
}

function getCellParagraphs(tcEl: Element): Element[] {
  const subLists = getChildElementsByLocalName(tcEl, 'subList');
  if (subLists.length > 0) {
    const paragraphs: Element[] = [];
    for (const subList of subLists) {
      paragraphs.push(...getChildElementsByLocalName(subList, 'p'));
    }
    return paragraphs;
  }
  return getChildElementsByLocalName(tcEl, 'p');
}

/**
 * Visits a single <hp:t> element:
 * - If it has no child elements: emits a single `simple-t` target (nodeId = baseTId).
 * - If it has child elements (<hp:tab/>, <hp:lineBreak/>, <hp:fwSpace/>, etc.):
 *   preserves every inline element as a read-only marker and exposes each text node
 *   in document order as `${baseTId}_x0`, `${baseTId}_x1`, ...
 */
function visitTElement(
  tEl: Element,
  baseTId: string,
  activeField: ActiveFieldMeta | undefined,
  callbacks: WalkSectionCallbacks
): WalkInlineGroup {
  const fieldProps = activeField
    ? {
        fieldType: activeField.fieldType,
        ...(activeField.fieldName ? { fieldName: activeField.fieldName } : {}),
      }
    : {};

  if (!hasChildElements(tEl)) {
    const target: WalkTarget = {
      kind: 'simple-t',
      nodeId: baseTId,
      tElement: tEl,
      initialText: tEl.textContent ?? '',
      ...fieldProps,
    };
    callbacks.onTarget?.(target);
    return {
      groupId: baseTId,
      hasMixedContent: false,
      items: [{ kind: 'target', target }],
    };
  }

  const items: WalkInlineGroup['items'] = [];
  let segIdx = 0;
  const children = tEl.childNodes;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child) continue;

    if (child.nodeType === 3) {
      const textNode = child as Text;
      const segId = `${baseTId}_x${segIdx++}`;
      const target: WalkTarget = {
        kind: 'mixed-text-node',
        nodeId: segId,
        tElement: tEl,
        textNode,
        initialText: textNode.nodeValue ?? '',
        ...fieldProps,
      };
      callbacks.onTarget?.(target);
      items.push({ kind: 'target', target });
    } else if (child.nodeType === 1) {
      const marker = getInlineMarkerInfo(child as Element);
      items.push({ kind: 'marker', marker });
    }
  }

  return {
    groupId: baseTId,
    hasMixedContent: true,
    items,
  };
}

function walkTableElement(
  tblEl: Element,
  parentPrefix: string,
  tableIndex: number,
  depth: number,
  callbacks: WalkSectionCallbacks
): WalkedTable {
  const tablePrefix = `${parentPrefix}_tbl${tableIndex}`;
  const trElements = getChildElementsByLocalName(tblEl, 'tr');
  const rows: WalkedTableRow[] = [];
  let maxCols = 0;

  trElements.forEach((trEl, rowIndex) => {
    const tcElements = getChildElementsByLocalName(trEl, 'tc');
    const cells: WalkedTableCell[] = [];
    let rowCols = 0;

    tcElements.forEach((tcEl, colIndex) => {
      const { colSpan, rowSpan } = parseCellSpan(tcEl);
      rowCols += colSpan;

      const cellPrefix = `${tablePrefix}_r${rowIndex}_c${colIndex}`;
      const cellParagraphs = getCellParagraphs(tcEl);
      const cellBlocks: WalkedBlock[] = [];
      let nestedTableIndex = 0;
      let hasAnyTargetOrNestedTable = false;
      const cellFieldStack: ActiveFieldMeta[] = [];

      cellParagraphs.forEach((cellP, cellPIdx) => {
        const groups: WalkInlineGroup[] = [];
        const nestedTables: Element[] = [];
        let tDomOrderCounter = 0;

        for (const pChild of getChildElements(cellP)) {
          const pChildLocal = getElementLocalName(pChild);

          if (pChildLocal === 'fieldBegin' || pChildLocal === 'fieldEnd' || pChildLocal === 'ctrl') {
            updateFieldStackFromControl(pChild, cellFieldStack);
            continue;
          }

          if (EXCLUDED_SUBTREE_NAMES.has(pChildLocal)) {
            continue;
          }

          if (pChildLocal === 'tbl') {
            nestedTables.push(pChild);
            continue;
          }

          if (pChildLocal === 'run') {
            for (const runChild of getChildElements(pChild)) {
              const runChildLocal = getElementLocalName(runChild);

              if (
                runChildLocal === 'ctrl' ||
                runChildLocal === 'fieldBegin' ||
                runChildLocal === 'fieldEnd'
              ) {
                updateFieldStackFromControl(runChild, cellFieldStack);
                continue;
              }

              if (EXCLUDED_SUBTREE_NAMES.has(runChildLocal)) {
                continue;
              }

              if (runChildLocal === 't') {
                // Strictly anchored to DOM order of <hp:t> inside this cell paragraph
                const baseTId = `${cellPrefix}_p${cellPIdx}_t${tDomOrderCounter++}`;
                const group = visitTElement(
                  runChild,
                  baseTId,
                  getCurrentField(cellFieldStack),
                  callbacks
                );
                if (group.items.length > 0) {
                  groups.push(group);
                  hasAnyTargetOrNestedTable = true;
                }
              } else if (runChildLocal === 'tbl') {
                nestedTables.push(runChild);
              }
            }
          }
        }

        if (groups.length > 0) {
          cellBlocks.push({
            type: 'paragraph',
            id: `${cellPrefix}_p${cellPIdx}`,
            paragraphIndex: cellPIdx,
            groups,
          });
        }

        for (const nestedTbl of nestedTables) {
          hasAnyTargetOrNestedTable = true;
          const walkedNested = walkTableElement(
            nestedTbl,
            cellPrefix,
            nestedTableIndex++,
            depth + 1,
            callbacks
          );
          cellBlocks.push(walkedNested);
        }
      });

      // Empty cell with neither text nor nested table: expose an editable slot
      if (!hasAnyTargetOrNestedTable) {
        const emptyNodeId = `${cellPrefix}_p0_t0`;
        const target: WalkTarget = {
          kind: 'empty-cell',
          nodeId: emptyNodeId,
          tcElement: tcEl,
          initialText: '',
        };
        callbacks.onTarget?.(target);
        cellBlocks.push({
          type: 'paragraph',
          id: `${cellPrefix}_p0`,
          paragraphIndex: 0,
          groups: [
            {
              groupId: emptyNodeId,
              hasMixedContent: false,
              items: [{ kind: 'target', target }],
            },
          ],
        });
      }

      cells.push({
        rowIndex,
        colIndex,
        colSpan,
        rowSpan,
        blocks: cellBlocks,
      });
    });

    if (rowCols > maxCols) {
      maxCols = rowCols;
    }

    rows.push({ rowIndex, cells });
  });

  return {
    type: 'table',
    id: tablePrefix,
    tableIndex,
    depth,
    rowCount: rows.length,
    colCount: maxCols,
    rows,
  };
}

/**
 * Single source of truth for walking a section XML DOM (`Contents/section*.xml`).
 * Both parser.ts and exporter.ts MUST use this walker so every path ID matches 1:1.
 *
 * ID Stability Rules:
 * - `pIdx` is always the original DOM index of `<hp:p>` under `<hs:sec>`.
 * - `runDomIndex` is always the original DOM index of `<hp:run>` under `<hp:p>`.
 * - `tDomIndex` is always the original DOM index of `<hp:t>` under its `<hp:run>` (or cell `<hp:p>`).
 * - Control markers (`<hp:ctrl>`, `<hp:fieldBegin>`, `<hp:fieldEnd>`) are never descended into,
 *   while text runs between `fieldBegin` and `fieldEnd` (e.g. `CLICK_HERE`, `HYPERLINK`) ARE walked
 *   with `fieldType`/`fieldName` metadata attached.
 */
export function walkSectionDocument(
  doc: Document,
  sectionIndex: number,
  callbacks: WalkSectionCallbacks = {}
): WalkedBlock[] {
  const root = doc.documentElement;
  const blocks: WalkedBlock[] = [];
  if (!root) return blocks;

  const sectionPrefix = `s${sectionIndex}`;
  const topParagraphs = getChildElementsByLocalName(root, 'p');
  const sectionFieldStack: ActiveFieldMeta[] = [];
  let tableIndex = 0;

  topParagraphs.forEach((pEl, pIdx) => {
    const groups: WalkInlineGroup[] = [];
    const tables: Element[] = [];
    const usableRuns: Array<{ el: Element; runDomIndex: number }> = [];
    let runDomIndex = 0;

    for (const pChild of getChildElements(pEl)) {
      const pChildLocal = getElementLocalName(pChild);

      if (pChildLocal === 'fieldBegin' || pChildLocal === 'fieldEnd' || pChildLocal === 'ctrl') {
        updateFieldStackFromControl(pChild, sectionFieldStack);
        continue;
      }

      if (EXCLUDED_SUBTREE_NAMES.has(pChildLocal)) {
        continue;
      }

      if (pChildLocal === 'tbl') {
        tables.push(pChild);
        continue;
      }

      if (pChildLocal === 'run') {
        // Strictly anchored to DOM order of <hp:run> inside <hp:p>
        const currentRunDomIdx = runDomIndex++;
        let tDomIndex = 0;
        let runHasOnlyExcludedChildren = true;

        for (const runChild of getChildElements(pChild)) {
          const runChildLocal = getElementLocalName(runChild);

          if (
            runChildLocal === 'ctrl' ||
            runChildLocal === 'fieldBegin' ||
            runChildLocal === 'fieldEnd'
          ) {
            updateFieldStackFromControl(runChild, sectionFieldStack);
            continue;
          }

          if (EXCLUDED_SUBTREE_NAMES.has(runChildLocal)) {
            continue;
          }

          if (runChildLocal === 't') {
            runHasOnlyExcludedChildren = false;
            // Strictly anchored to DOM order of <hp:t> inside this <hp:run>
            const baseTId = `${sectionPrefix}_p${pIdx}_r${currentRunDomIdx}_t${tDomIndex++}`;
            const group = visitTElement(
              runChild,
              baseTId,
              getCurrentField(sectionFieldStack),
              callbacks
            );
            if (group.items.length > 0) {
              groups.push(group);
            }
          } else if (runChildLocal === 'tbl') {
            runHasOnlyExcludedChildren = false;
            tables.push(runChild);
          }
        }

        if (!runHasOnlyExcludedChildren || getChildElements(pChild).length === 0) {
          usableRuns.push({ el: pChild, runDomIndex: currentRunDomIdx });
        }
      }
    }

    if (groups.length > 0) {
      blocks.push({
        type: 'paragraph',
        id: `${sectionPrefix}_p${pIdx}`,
        paragraphIndex: pIdx,
        groups,
      });
    } else if (tables.length === 0 && usableRuns.length > 0) {
      // Standalone empty paragraph without <hp:t> and without tables
      const firstUsable = usableRuns[0];
      const emptyNodeId = `${sectionPrefix}_p${pIdx}_r${firstUsable.runDomIndex}_t0`;
      const activeField = getCurrentField(sectionFieldStack);
      const target: WalkTarget = {
        kind: 'empty-paragraph',
        nodeId: emptyNodeId,
        runElement: firstUsable.el,
        initialText: '',
        ...(activeField
          ? {
              fieldType: activeField.fieldType,
              ...(activeField.fieldName ? { fieldName: activeField.fieldName } : {}),
            }
          : {}),
      };
      callbacks.onTarget?.(target);
      blocks.push({
        type: 'paragraph',
        id: `${sectionPrefix}_p${pIdx}`,
        paragraphIndex: pIdx,
        groups: [
          {
            groupId: emptyNodeId,
            hasMixedContent: false,
            items: [{ kind: 'target', target }],
          },
        ],
      });
    }

    for (const tblEl of tables) {
      const walkedTbl = walkTableElement(tblEl, sectionPrefix, tableIndex++, 0, callbacks);
      blocks.push(walkedTbl);
    }
  });

  return blocks;
}
