import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { parseHwpxBuffer } from '../lib/hwpx/parser.ts';
import { parsePreviewLayout } from '../lib/hwpx/previewLayout.ts';
import { exportHwpxBuffer } from '../lib/hwpx/exporter.ts';
import {
  createSampleHwpxBuffer,
  SAMPLE_SECTION0_XML,
  SAMPLE_SECTION1_XML,
} from '../lib/hwpx/sample.ts';
import {
  parseXmlDocument,
  DEFAULT_HP_NS,
  getChildElementsByLocalName,
  serializeXmlDocument,
} from '../lib/hwpx/xmlDom.ts';
import { readZipLocalHeaders } from '../lib/hwpx/zipMeta.ts';

describe('HWPX Parser & Lossless Exporter (Unified Walker)', () => {
  it('assigns deterministic DOM-order path IDs for paragraphs, tables, nested tables, and exposes empty cells', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const parsed = await parseHwpxBuffer(sampleBuf);

    expect(parsed.stats.sectionCount).toBe(1);
    expect(parsed.stats.tableCount).toBe(1);
    expect(parsed.initialTexts['s0_p0_r0_t0']).toBe('2026 상반기 부서별 사업 추진 계획서');
    // p1 has r0="작성자", r1=<hp:ctrl><hp:fieldBegin/></hp:ctrl>, r2="성명을 입력하세요" -> DOM run indices preserved!
    expect(parsed.initialTexts['s0_p1_r0_t0']).toBe('작성자');
    expect(parsed.initialTexts['s0_p1_r2_t0']).toBe('성명을 입력하세요');

    expect(parsed.initialTexts['s0_tbl0_r0_c0_p0_t0']).toBe('추진 과제');
    expect(parsed.initialTexts['s0_tbl0_r1_c0_p0_t0']).toBe('민원 서식 디지털화');

    // Empty cell (row 1, col 3)
    expect(parsed.initialTexts['s0_tbl0_r1_c3_p0_t0']).toBe('');
    const tableBlock = parsed.sections[0].blocks.find((b) => b.type === 'table');
    expect(tableBlock).toBeDefined();
    if (tableBlock && tableBlock.type === 'table') {
      const emptyCell = tableBlock.rows[1].cells[3];
      expect(emptyCell.blocks).toHaveLength(1);
      const firstBlock = emptyCell.blocks[0];
      expect(firstBlock.type).toBe('paragraph');
      if (firstBlock.type === 'paragraph') {
        expect(firstBlock.nodes[0].id).toBe('s0_tbl0_r1_c3_p0_t0');
        expect(firstBlock.nodes[0].isEmptyNode).toBe(true);
      }
    }
  });

  it('exposes CLICK_HERE and HYPERLINK field text with metadata, and preserves fieldBegin/fieldEnd ctrl verbatim on export', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const parsed = await parseHwpxBuffer(sampleBuf);

    // Paragraph 1: CLICK_HERE field
    const p1Block = parsed.sections[0].blocks[1];
    expect(p1Block.type).toBe('paragraph');
    if (p1Block.type === 'paragraph') {
      const clickNode = p1Block.nodes.find((n) => n.id === 's0_p1_r2_t0');
      expect(clickNode).toBeDefined();
      expect(clickNode?.initialText).toBe('성명을 입력하세요');
      expect(clickNode?.fieldType).toBe('CLICK_HERE');
      expect(clickNode?.fieldName).toBe('작성자 성명');
    }

    // Paragraph 2: HYPERLINK field (r0=tab mixed, r1=fieldBegin, r2=link text, r3=fieldEnd)
    const p2Block = parsed.sections[0].blocks[2];
    expect(p2Block.type).toBe('paragraph');
    if (p2Block.type === 'paragraph') {
      const linkNode = p2Block.nodes.find((n) => n.id === 's0_p2_r2_t0');
      expect(linkNode).toBeDefined();
      expect(linkNode?.initialText).toBe('행정포털 안내 바로가기');
      expect(linkNode?.fieldType).toBe('HYPERLINK');
      expect(linkNode?.fieldName).toBe('참고 포털');
    }

    // Edit CLICK_HERE & HYPERLINK text and export
    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_p1_r2_t0: '홍길동 주무관',
      s0_p2_r2_t0: '2026 행정포털 공지사항',
    });

    const exportedZip = await JSZip.loadAsync(exportedBuf);
    const sectionXml = await exportedZip.files['Contents/section0.xml'].async('string');

    // Exact fieldBegin / fieldEnd ctrl elements must remain verbatim (byte-identical markup)
    const expectedFieldBegin =
      '<hp:ctrl><hp:fieldBegin id="fld_click1" type="CLICK_HERE" name="작성자 성명" editable="1"/></hp:ctrl>';
    const expectedFieldEnd =
      '<hp:ctrl><hp:fieldEnd beginIDRef="fld_click1" fieldid="fld_click1"/></hp:ctrl>';
    expect(sectionXml).toContain(expectedFieldBegin);
    expect(sectionXml).toContain(expectedFieldEnd);
    expect(sectionXml).toContain(
      '<hp:ctrl><hp:fieldBegin id="fld_link1" type="HYPERLINK" name="참고 포털"/></hp:ctrl>'
    );
    expect(sectionXml).toContain(
      '<hp:ctrl><hp:fieldEnd beginIDRef="fld_link1" fieldid="fld_link1"/></hp:ctrl>'
    );

    // Round-trip reparse verifies ONLY the inner text changed while metadata remains intact
    const reparsed = await parseHwpxBuffer(exportedBuf);
    expect(reparsed.initialTexts['s0_p1_r2_t0']).toBe('홍길동 주무관');
    expect(reparsed.initialTexts['s0_p2_r2_t0']).toBe('2026 행정포털 공지사항');
    const reparsedP1 = reparsed.sections[0].blocks[1];
    if (reparsedP1.type === 'paragraph') {
      const node = reparsedP1.nodes.find((n) => n.id === 's0_p1_r2_t0');
      expect(node?.fieldType).toBe('CLICK_HERE');
      expect(node?.fieldName).toBe('작성자 성명');
    }
  });

  it('excludes header, footer, and footNote text from parser while keeping them intact on export', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const parsed = await parseHwpxBuffer(sampleBuf);

    const allValues = Object.values(parsed.initialTexts);
    expect(allValues).not.toContain('머리말-대외비');
    expect(allValues).not.toContain('꼬리말-1페이지');
    expect(allValues).not.toContain('각주-원본보존');

    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_p0_r0_t0: '제목 변경',
    });
    const exportedZip = await JSZip.loadAsync(exportedBuf);
    const sectionXml = await exportedZip.files['Contents/section0.xml'].async('string');
    expect(sectionXml).toContain('머리말-대외비');
    expect(sectionXml).toContain('꼬리말-1페이지');
    expect(sectionXml).toContain('각주-원본보존');
  });

  it('safely escapes XML special characters (<, >, &, ", \') using DOM textContent', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const trickyText = `예산 <100만원> & "승인" '완료' (A > B && C < D)`;

    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_p0_r0_t0: trickyText,
      s0_tbl0_r1_c0_p0_t0: `<tag attr="1">A & B 'test'</tag>`,
    });

    const exportedZip = await JSZip.loadAsync(exportedBuf);
    const sectionXml = await exportedZip.files['Contents/section0.xml'].async('string');

    expect(sectionXml).toContain('&lt;100만원&gt;');
    expect(sectionXml).toContain('&amp;');
    expect(sectionXml).not.toContain('<tag attr="1">');

    const reparsed = await parseHwpxBuffer(exportedBuf);
    expect(reparsed.initialTexts['s0_p0_r0_t0']).toBe(trickyText);
    expect(reparsed.initialTexts['s0_tbl0_r1_c0_p0_t0']).toBe(`<tag attr="1">A & B 'test'</tag>`);
  });

  it('injects <hp:t> under existing <hp:run> with original namespace URI when editing an empty cell', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_tbl0_r1_c3_p0_t0: '4월 1차 검토 예정',
      s0_tbl0_r3_c1_p0_t0: '기획조정실',
    });

    const reparsed = await parseHwpxBuffer(exportedBuf);
    expect(reparsed.initialTexts['s0_tbl0_r1_c3_p0_t0']).toBe('4월 1차 검토 예정');
    expect(reparsed.initialTexts['s0_tbl0_r3_c1_p0_t0']).toBe('기획조정실');

    const exportedZip = await JSZip.loadAsync(exportedBuf);
    const sectionXml = await exportedZip.files['Contents/section0.xml'].async('string');
    const doc = parseXmlDocument(sectionXml);
    const tNodes = doc.getElementsByTagNameNS(DEFAULT_HP_NS, 't');

    let foundInserted = false;
    for (let i = 0; i < tNodes.length; i++) {
      const node = tNodes[i];
      if (node.textContent === '4월 1차 검토 예정') {
        foundInserted = true;
        expect(node.namespaceURI).toBe(DEFAULT_HP_NS);
        expect(node.nodeName).toBe('hp:t');
        const parentRun = node.parentNode as Element;
        expect(parentRun.nodeName).toBe('hp:run');
        expect(parentRun.getAttribute('charPrIDRef')).toBe('0');
      }
    }
    expect(foundInserted).toBe(true);
  });

  it('supports nested table cell editing round-trip and sibling paragraph inside the same cell', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const parsed = await parseHwpxBuffer(sampleBuf);

    expect(parsed.initialTexts['s0_tbl0_r2_c3_p0_t0']).toBe('세부 점검 내역');
    expect(parsed.initialTexts['s0_tbl0_r2_c3_tbl0_r0_c0_p0_t0']).toBe('항목');
    expect(parsed.initialTexts['s0_tbl0_r2_c3_tbl0_r0_c1_p0_t0']).toBe('상태');
    expect(parsed.initialTexts['s0_tbl0_r2_c3_tbl0_r1_c0_p0_t0']).toBe('방화벽 점검');
    expect(parsed.initialTexts['s0_tbl0_r2_c3_tbl0_r1_c1_p0_t0']).toBe('');

    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_tbl0_r2_c3_p0_t0: '세부 보안 점검 내역 (수정)',
      s0_tbl0_r2_c3_tbl0_r0_c1_p0_t0: '점검 상태',
      s0_tbl0_r2_c3_tbl0_r1_c0_p0_t0: '방화벽 & IPS 점검',
      s0_tbl0_r2_c3_tbl0_r1_c1_p0_t0: '완료 <정상>',
    });

    const reparsed = await parseHwpxBuffer(exportedBuf);
    expect(reparsed.initialTexts['s0_tbl0_r2_c3_p0_t0']).toBe('세부 보안 점검 내역 (수정)');
    expect(reparsed.initialTexts['s0_tbl0_r2_c3_tbl0_r0_c1_p0_t0']).toBe('점검 상태');
    expect(reparsed.initialTexts['s0_tbl0_r2_c3_tbl0_r1_c0_p0_t0']).toBe('방화벽 & IPS 점검');
    expect(reparsed.initialTexts['s0_tbl0_r2_c3_tbl0_r1_c1_p0_t0']).toBe('완료 <정상>');
  });

  it('preserves <hp:tab/> inside mixed-content <hp:t> when editing surrounding text segments', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const parsed = await parseHwpxBuffer(sampleBuf);

    // Paragraph 2 (index 2) has: <hp:t>문서번호<hp:tab width="1600" leader="0"/>기획-2026-001</hp:t>
    expect(parsed.initialTexts['s0_p2_r0_t0_x0']).toBe('문서번호');
    expect(parsed.initialTexts['s0_p2_r0_t0_x1']).toBe('기획-2026-001');

    const p2Block = parsed.sections[0].blocks[2];
    expect(p2Block.type).toBe('paragraph');
    if (p2Block.type === 'paragraph') {
      const group = p2Block.groups[0];
      expect(group.hasMixedContent).toBe(true);
      expect(group.tokens).toHaveLength(3);
      expect(group.tokens[1]).toMatchObject({ kind: 'marker', tagName: 'tab', symbol: '→' });
    }

    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_p2_r0_t0_x0: '관리번호',
      s0_p2_r0_t0_x1: '기획-2026-999 <최종>',
    });

    const exportedZip = await JSZip.loadAsync(exportedBuf);
    const sectionXml = await exportedZip.files['Contents/section0.xml'].async('string');
    const doc = parseXmlDocument(sectionXml);

    const tabElements = doc.getElementsByTagNameNS(DEFAULT_HP_NS, 'tab');
    expect(tabElements.length).toBe(1);
    expect(tabElements[0].getAttribute('width')).toBe('1600');
    expect(tabElements[0].getAttribute('leader')).toBe('0');

    const reparsed = await parseHwpxBuffer(exportedBuf);
    expect(reparsed.initialTexts['s0_p2_r0_t0_x0']).toBe('관리번호');
    expect(reparsed.initialTexts['s0_p2_r0_t0_x1']).toBe('기획-2026-999 <최종>');
  });

  it('keeps unmodified section XML byte-for-byte identical and preserves XML declaration + all root xmlns on modified section', async () => {
    const multiSectionBuf = await createSampleHwpxBuffer(SAMPLE_SECTION0_XML, [SAMPLE_SECTION1_XML]);
    const origZip = await JSZip.loadAsync(multiSectionBuf);
    const origSection1Bytes = await origZip.files['Contents/section1.xml'].async('uint8array');

    const exportedBuf = await exportHwpxBuffer(multiSectionBuf, {
      s0_p0_r0_t0: '수정된 1구역 제목',
    });

    const outZip = await JSZip.loadAsync(exportedBuf);
    const outSection0Xml = await outZip.files['Contents/section0.xml'].async('string');
    const outSection1Bytes = await outZip.files['Contents/section1.xml'].async('uint8array');

    expect(Buffer.compare(Buffer.from(outSection1Bytes), Buffer.from(origSection1Bytes))).toBe(0);
    expect(outSection0Xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>')).toBe(
      true
    );

    const expectedNamespaces = [
      'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"',
      'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"',
      'xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"',
      'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"',
      'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app"',
    ];
    for (const nsDecl of expectedNamespaces) {
      expect(outSection0Xml).toContain(nsDecl);
    }
  });

  it('stores mimetype FIRST as STORE (0), emits ZERO synthetic directory entries, matches raw ZIP local header order 1:1, preserves per-entry compression methods (STORE PNG / DEFLATE XML), and keeps header.xml untouched', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const origLocalHeaders = readZipLocalHeaders(sampleBuf);
    const origZip = await JSZip.loadAsync(sampleBuf, { createFolders: false });
    const origHeaderBytes = await origZip.files['Contents/header.xml'].async('uint8array');
    const origPreviewBytes = await origZip.files['Preview/PrvImage.png'].async('uint8array');

    // Original sample must have zero synthetic directory entries (like real Hancom HWPX)
    expect(origLocalHeaders.some((h) => h.isDirectory)).toBe(false);

    const exportedBuf = await exportHwpxBuffer(sampleBuf, {
      s0_p0_r0_t0: '수정된 제목',
    });

    const outLocalHeaders = readZipLocalHeaders(exportedBuf);

    // 1. Output ZIP must have zero synthetic directory entries ("META-INF/", "Contents/", etc.)
    expect(outLocalHeaders.some((h) => h.isDirectory)).toBe(false);

    // 2. Raw ZIP local header (0x04034b50) entry name list must match original 1:1 in exact order
    expect(outLocalHeaders.map((h) => h.name)).toEqual(origLocalHeaders.map((h) => h.name));

    // 3. First local header must be "mimetype" with STORE (method 0) and exact payload
    expect(outLocalHeaders[0].name).toBe('mimetype');
    expect(outLocalHeaders[0].compressionMethod).toBe(0);

    const fileNameLen = exportedBuf[26] | (exportedBuf[27] << 8);
    const extraFieldLen = exportedBuf[28] | (exportedBuf[29] << 8);
    const dataOffset = 30 + fileNameLen + extraFieldLen;
    const compressedSize =
      exportedBuf[18] |
      (exportedBuf[19] << 8) |
      (exportedBuf[20] << 16) |
      (exportedBuf[21] << 24);
    const mimetypePayload = new TextDecoder().decode(
      exportedBuf.slice(dataOffset, dataOffset + compressedSize)
    );
    expect(mimetypePayload).toBe('application/hwp+zip');

    // 4. Per-entry compression methods must match original:
    //    - Preview/PrvImage.png stays STORE (0)
    //    - Contents/header.xml stays DEFLATE (8)
    //    - Every single entry keeps its original compressionMethod
    expect(outLocalHeaders.map((h) => ({ name: h.name, method: h.compressionMethod }))).toEqual(
      origLocalHeaders.map((h) => ({ name: h.name, method: h.compressionMethod }))
    );

    const outPreviewHeader = outLocalHeaders.find((h) => h.name === 'Preview/PrvImage.png');
    expect(outPreviewHeader?.compressionMethod).toBe(0);
    const outHeaderMeta = outLocalHeaders.find((h) => h.name === 'Contents/header.xml');
    expect(outHeaderMeta?.compressionMethod).toBe(8);

    // 5. Contents/header.xml and Preview/PrvImage.png bytes are byte-for-byte identical
    const outZip = await JSZip.loadAsync(exportedBuf, { createFolders: false });
    const outHeaderBytes = await outZip.files['Contents/header.xml'].async('uint8array');
    const outPreviewBytes = await outZip.files['Preview/PrvImage.png'].async('uint8array');
    expect(Buffer.compare(Buffer.from(outHeaderBytes), Buffer.from(origHeaderBytes))).toBe(0);
    expect(Buffer.compare(Buffer.from(outPreviewBytes), Buffer.from(origPreviewBytes))).toBe(0);
  });

  it('removes direct <hp:linesegarray> ONLY from edited paragraphs (a) shortened paragraph, (b) preserves untouched paragraphs & table cells verbatim, and (c) removes only the edited cell paragraph linesegarray', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const origZip = await JSZip.loadAsync(sampleBuf, { createFolders: false });
    const origSectionXml = await origZip.files['Contents/section0.xml'].async('string');

    // (a) Shorten paragraph 0 ("2026 상반기 부서별 사업 추진 계획서" -> "요약", 2 chars)
    //     while passing an unchanged value for p1 ("작성자") so p1 must remain untouched.
    const exportedBufA = await exportHwpxBuffer(sampleBuf, {
      s0_p0_r0_t0: '요약',
      s0_p1_r0_t0: '작성자', // identical to original -> must NOT strip linesegarray
    });

    const outZipA = await JSZip.loadAsync(exportedBufA, { createFolders: false });
    const outSectionXmlA = await outZipA.files['Contents/section0.xml'].async('string');
    const outDocA = parseXmlDocument(outSectionXmlA);
    const topParagraphsA = getChildElementsByLocalName(outDocA.documentElement!, 'p');

    // Edited p0 has NO direct <hp:linesegarray>
    expect(getChildElementsByLocalName(topParagraphsA[0], 'linesegarray')).toHaveLength(0);

    // (b) Untouched p1, p2, p4 and table cell paragraphs keep their exact original <hp:linesegarray> bytes
    const untouchedTopLineSeg =
      '<hp:linesegarray>\n      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>\n    </hp:linesegarray>';
    expect(origSectionXml).toContain(untouchedTopLineSeg);
    expect(outSectionXmlA).toContain(untouchedTopLineSeg);
    expect(getChildElementsByLocalName(topParagraphsA[1], 'linesegarray')).toHaveLength(1);
    expect(getChildElementsByLocalName(topParagraphsA[2], 'linesegarray')).toHaveLength(1);
    expect(getChildElementsByLocalName(topParagraphsA[4], 'linesegarray')).toHaveLength(1);

    const untouchedCellLineSeg =
      '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="11200" flags="393216"/></hp:linesegarray>';
    expect(origSectionXml).toContain(untouchedCellLineSeg);
    expect(outSectionXmlA).toContain(untouchedCellLineSeg);

    // (c) Edit a table cell paragraph AND an empty table cell: ONLY those cell paragraphs lose linesegarray;
    //     neighboring cells AND the outer table-holding paragraph p3 keep their linesegarray intact.
    const exportedBufC = await exportHwpxBuffer(sampleBuf, {
      s0_tbl0_r1_c0_p0_t0: '변경', // existing cell text shortened
      s0_tbl0_r1_c3_p0_t0: '신규', // empty cell filled
    });

    const outZipC = await JSZip.loadAsync(exportedBufC, { createFolders: false });
    const outSectionXmlC = await outZipC.files['Contents/section0.xml'].async('string');
    const outDocC = parseXmlDocument(outSectionXmlC);
    const topParagraphsC = getChildElementsByLocalName(outDocC.documentElement!, 'p');

    // Top-level p0 & outer table-holding p3 were NOT edited -> still keep their linesegarray
    expect(getChildElementsByLocalName(topParagraphsC[0], 'linesegarray')).toHaveLength(1);
    expect(getChildElementsByLocalName(topParagraphsC[3], 'linesegarray')).toHaveLength(1);

    const tbl = outDocC.getElementsByTagNameNS(DEFAULT_HP_NS, 'tbl')[0];
    const trs = getChildElementsByLocalName(tbl, 'tr');
    const row1Cells = getChildElementsByLocalName(trs[1], 'tc');

    const getCellFirstP = (tc: Element) =>
      getChildElementsByLocalName(getChildElementsByLocalName(tc, 'subList')[0], 'p')[0];

    // Edited cells r1_c0 and r1_c3 have NO linesegarray
    expect(getChildElementsByLocalName(getCellFirstP(row1Cells[0]), 'linesegarray')).toHaveLength(0);
    expect(getChildElementsByLocalName(getCellFirstP(row1Cells[3]), 'linesegarray')).toHaveLength(0);
    // Sibling untouched cells r1_c1 and r1_c2 STILL keep their exact linesegarray
    expect(getChildElementsByLocalName(getCellFirstP(row1Cells[1]), 'linesegarray')).toHaveLength(1);
    expect(getChildElementsByLocalName(getCellFirstP(row1Cells[2]), 'linesegarray')).toHaveLength(1);
    expect(serializeXmlDocument(outDocC, origSectionXml)).toContain(
      '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray>'
    );
  });

  it('extracts preview styles (charPr, paraPr), table column width ratios (including cellSpan), and Preview/PrvImage.png aligned with walker IDs', async () => {
    const sampleBuf = await createSampleHwpxBuffer();
    const layout = await parsePreviewLayout(sampleBuf);

    // Header charPr styles aligned to walker node IDs
    expect(layout.nodeCharStyles['s0_p0_r0_t0']).toEqual({
      fontSizePt: 16,
      bold: true,
      color: '#0F4C81',
    });
    expect(layout.nodeCharStyles['s0_tbl0_r0_c0_p0_t0']).toEqual({
      fontSizePt: 10,
      bold: true,
      color: '#0F172A',
    });

    // Header paraPr horizontal alignments aligned to paragraph block IDs
    expect(layout.paragraphStyles['s0_p0']).toEqual({ textAlign: 'center' });
    expect(layout.paragraphStyles['s0_p1']).toEqual({ textAlign: 'left' });
    expect(layout.paragraphStyles['s0_tbl0_r0_c0_p0']).toEqual({ textAlign: 'center' });

    // Outer table column width ratios (12000 : 8000 : 8000 : 14520) sum to ~100%
    const outerCols = layout.tableColumnWidthsPct['s0_tbl0'];
    expect(outerCols).toHaveLength(4);
    expect(outerCols[0]).toBeGreaterThan(outerCols[1]);
    expect(outerCols[3]).toBeGreaterThan(outerCols[0]);
    expect(outerCols.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0);

    // Nested table column widths (7000 : 6000)
    const nestedCols = layout.tableColumnWidthsPct['s0_tbl0_r2_c3_tbl0'];
    expect(nestedCols).toHaveLength(2);
    expect(nestedCols[0]).toBeGreaterThan(nestedCols[1]);

    // Original Preview/PrvImage.png extracted
    expect(layout.originalPreviewImage).not.toBeNull();
    expect(layout.originalPreviewImage?.path).toBe('Preview/PrvImage.png');
    expect(layout.originalPreviewImage?.mimeType).toBe('image/png');
    expect(layout.originalPreviewImage?.bytes.byteLength).toBeGreaterThan(0);
  });
});
