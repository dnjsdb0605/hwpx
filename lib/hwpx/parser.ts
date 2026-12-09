import JSZip from 'jszip';
import type {
  EditableTextNode,
  InlineToken,
  ParsedBlock,
  ParsedHwpxDocument,
  ParsedParagraphBlock,
  ParsedSection,
  ParsedTableBlock,
  ParsedTextRunGroup,
} from './types.ts';
import {
  walkSectionDocument,
  type WalkedBlock,
  type WalkInlineGroup,
} from './walker.ts';
import { isSectionXmlPath, parseXmlDocument, sortSectionPaths } from './xmlDom.ts';

function convertInlineGroups(
  walkGroups: WalkInlineGroup[],
  sectionIndex: number,
  sectionPath: string,
  initialTexts: Record<string, string>
): { groups: ParsedTextRunGroup[]; nodes: EditableTextNode[] } {
  const groups: ParsedTextRunGroup[] = [];
  const nodes: EditableTextNode[] = [];

  for (const wg of walkGroups) {
    const tokens: InlineToken[] = [];
    for (const item of wg.items) {
      if (item.kind === 'marker') {
        tokens.push(item.marker);
      } else {
        const t = item.target;
        const node: EditableTextNode = {
          id: t.nodeId,
          sectionIndex,
          sectionPath,
          initialText: t.initialText,
          isEmptyNode: t.kind === 'empty-cell' || t.kind === 'empty-paragraph',
          isMixedSegment: t.kind === 'mixed-text-node',
          ...(t.fieldType ? { fieldType: t.fieldType } : {}),
          ...(t.fieldName ? { fieldName: t.fieldName } : {}),
        };
        initialTexts[node.id] = node.initialText;
        nodes.push(node);
        tokens.push({ kind: 'text', node });
      }
    }

    groups.push({
      id: wg.groupId,
      hasMixedContent: wg.hasMixedContent,
      tokens,
    });
  }

  return { groups, nodes };
}

function convertWalkedBlock(
  block: WalkedBlock,
  sectionIndex: number,
  sectionPath: string,
  initialTexts: Record<string, string>
): ParsedBlock {
  if (block.type === 'paragraph') {
    const { groups, nodes } = convertInlineGroups(
      block.groups,
      sectionIndex,
      sectionPath,
      initialTexts
    );
    const pBlock: ParsedParagraphBlock = {
      type: 'paragraph',
      id: block.id,
      sectionIndex,
      paragraphIndex: block.paragraphIndex,
      nodes,
      groups,
    };
    return pBlock;
  }

  const tblBlock: ParsedTableBlock = {
    type: 'table',
    id: block.id,
    sectionIndex,
    tableIndex: block.tableIndex,
    depth: block.depth,
    rowCount: block.rowCount,
    colCount: block.colCount,
    rows: block.rows.map((row) => ({
      rowIndex: row.rowIndex,
      cells: row.cells.map((cell) => ({
        rowIndex: cell.rowIndex,
        colIndex: cell.colIndex,
        colSpan: cell.colSpan,
        rowSpan: cell.rowSpan,
        blocks: cell.blocks.map((child) =>
          convertWalkedBlock(child, sectionIndex, sectionPath, initialTexts)
        ),
      })),
    })),
  };
  return tblBlock;
}

/**
 * Parses a single section XML string into ordered paragraph and table blocks
 * using the unified lib/hwpx/walker.ts DOM walker.
 */
export function parseSectionXml(
  xmlText: string,
  sectionIndex: number,
  sectionPath: string,
  initialTexts: Record<string, string>
): ParsedSection {
  const doc = parseXmlDocument(xmlText);
  const walkedBlocks = walkSectionDocument(doc, sectionIndex);
  const blocks = walkedBlocks.map((b) =>
    convertWalkedBlock(b, sectionIndex, sectionPath, initialTexts)
  );

  return {
    sectionIndex,
    sectionPath,
    blocks,
  };
}

/**
 * Loads an HWPX ZIP buffer and parses all Contents/section*.xml files in order.
 */
export async function parseHwpxBuffer(
  buffer: Uint8Array | ArrayBuffer | Buffer
): Promise<ParsedHwpxDocument> {
  const zip = await JSZip.loadAsync(buffer, { createFolders: false });
  const allFiles = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  const sectionPaths = sortSectionPaths(allFiles.filter(isSectionXmlPath));

  if (sectionPaths.length === 0) {
    throw new Error('유효한 HWPX 문서가 아닙니다. Contents/section*.xml 파일을 찾을 수 없습니다.');
  }

  const sections: ParsedSection[] = [];
  const initialTexts: Record<string, string> = {};
  let paragraphCount = 0;
  let tableCount = 0;

  for (let sIdx = 0; sIdx < sectionPaths.length; sIdx++) {
    const sectionPath = sectionPaths[sIdx];
    const xmlText = await zip.files[sectionPath].async('string');
    const parsedSection = parseSectionXml(xmlText, sIdx, sectionPath, initialTexts);

    for (const block of parsedSection.blocks) {
      if (block.type === 'paragraph') paragraphCount++;
      if (block.type === 'table') tableCount++;
    }

    sections.push(parsedSection);
  }

  return {
    sections,
    initialTexts,
    stats: {
      sectionCount: sections.length,
      paragraphCount,
      tableCount,
      editableNodeCount: Object.keys(initialTexts).length,
    },
  };
}
