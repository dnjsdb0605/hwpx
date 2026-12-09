// 테스트 전용 합성 문서, 한글에서는 열리지 않음
import JSZip from 'jszip';

const SAMPLE_HEADER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" version="1.4" secCnt="1">
  <hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>
  <hh:refList>
    <hh:fontfaces itemCnt="1">
      <hh:fontface lang="HANGUL" fontCnt="1">
        <hh:font id="0" face="함초롬바탕" type="TTF" isEmbedded="0"/>
      </hh:fontface>
    </hh:fontfaces>
    <hh:charProperties itemCnt="3">
      <hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none"/>
      <hh:charPr id="1" height="1600" textColor="#0F4C81" shadeColor="none">
        <hh:bold/>
      </hh:charPr>
      <hh:charPr id="2" height="1000" textColor="#0F172A" shadeColor="none">
        <hh:bold/>
      </hh:charPr>
    </hh:charProperties>
    <hh:paraProperties itemCnt="2">
      <hh:paraPr id="0">
        <hh:align horizontal="LEFT" vertical="BASELINE"/>
      </hh:paraPr>
      <hh:paraPr id="1">
        <hh:align horizontal="CENTER" vertical="BASELINE"/>
      </hh:paraPr>
    </hh:paraProperties>
  </hh:refList>
</hh:head>`;

const SAMPLE_CONTENT_HPF = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id="">
  <opf:metadata>
    <opf:title>2026 상반기 부서별 사업 추진 계획서</opf:title>
    <opf:language>ko</opf:language>
  </opf:metadata>
  <opf:manifest>
    <opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>
    <opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>
  </opf:manifest>
  <opf:spine>
    <opf:itemref idref="header" linear="yes"/>
    <opf:itemref idref="section0" linear="yes"/>
  </opf:spine>
</opf:package>`;

const SAMPLE_CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container">
  <ocf:rootfiles>
    <ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/>
  </ocf:rootfiles>
</ocf:container>`;

const SAMPLE_VERSION_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1"/>`;

export const SAMPLE_SECTION0_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app">
  <hp:p id="1001" paraPrIDRef="1" styleIDRef="0">
    <hp:run charPrIDRef="1">
      <hp:ctrl>
        <hp:header id="h1" applyPageType="BOTH">
          <hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>머리말-대외비</hp:t></hp:run></hp:p></hp:subList>
        </hp:header>
      </hp:ctrl>
      <hp:ctrl>
        <hp:footer id="f1" applyPageType="BOTH">
          <hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>꼬리말-1페이지</hp:t></hp:run></hp:p></hp:subList>
        </hp:footer>
      </hp:ctrl>
      <hp:t>2026 상반기 부서별 사업 추진 계획서</hp:t>
    </hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1600" textheight="1600" baseline="1360" spacing="960" horzpos="0" horzsize="42520" flags="393216"/>
      <hp:lineseg textpos="12" vertpos="2560" vertsize="1600" textheight="1600" baseline="1360" spacing="960" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
  <hp:p id="1002" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0"><hp:t>작성자</hp:t></hp:run>
    <hp:run charPrIDRef="0"><hp:ctrl><hp:fieldBegin id="fld_click1" type="CLICK_HERE" name="작성자 성명" editable="1"/></hp:ctrl></hp:run>
    <hp:run charPrIDRef="0"><hp:t>성명을 입력하세요</hp:t></hp:run>
    <hp:run charPrIDRef="0"><hp:ctrl><hp:fieldEnd beginIDRef="fld_click1" fieldid="fld_click1"/></hp:ctrl></hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
  <hp:p id="1003" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0"><hp:t>문서번호<hp:tab width="1600" leader="0"/>기획-2026-001</hp:t></hp:run>
    <hp:run charPrIDRef="0"><hp:ctrl><hp:fieldBegin id="fld_link1" type="HYPERLINK" name="참고 포털"/></hp:ctrl></hp:run>
    <hp:run charPrIDRef="0"><hp:t>행정포털 안내 바로가기</hp:t></hp:run>
    <hp:run charPrIDRef="0"><hp:ctrl><hp:fieldEnd beginIDRef="fld_link1" fieldid="fld_link1"/></hp:ctrl></hp:run>
    <hp:run charPrIDRef="0">
      <hp:ctrl>
        <hp:footNote number="1">
          <hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>각주-원본보존</hp:t></hp:run></hp:p></hp:subList>
        </hp:footNote>
      </hp:ctrl>
    </hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
  <hp:p id="1004" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0">
      <hp:tbl id="2001" rowCnt="4" colCnt="4" borderFillIDRef="3">
        <hp:tr>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>추진 과제</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="11200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>담당 부서</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>완료 목표</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="14520" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>진행 메모</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="13720" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
        </hp:tr>
        <hp:tr>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>민원 서식 디지털화</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="11200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>행정혁신팀</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>2026-04-30</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="14520" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"/><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="13720" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
        </hp:tr>
        <hp:tr>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="4800"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>보안 점검 및 교육</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="11200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="4800"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>정보보안팀</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="4800"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>2026-05-15</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3">
            <hp:cellSpan colSpan="1" rowSpan="1"/>
            <hp:cellSz width="14520" height="4800"/>
            <hp:subList>
              <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>세부 점검 내역</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="13720" flags="393216"/></hp:linesegarray></hp:p>
              <hp:p paraPrIDRef="0">
                <hp:run charPrIDRef="0">
                  <hp:tbl id="2002" rowCnt="2" colCnt="2" borderFillIDRef="4">
                    <hp:tr>
                      <hp:tc borderFillIDRef="4"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="7000" height="1800"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>항목</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="6400" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
                      <hp:tc borderFillIDRef="4"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="1800"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="2"><hp:t>상태</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="5400" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
                    </hp:tr>
                    <hp:tr>
                      <hp:tc borderFillIDRef="4"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="7000" height="1800"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>방화벽 점검</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="6400" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
                      <hp:tc borderFillIDRef="4"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="1800"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"/><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="5400" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
                    </hp:tr>
                  </hp:tbl>
                </hp:run>
              </hp:p>
            </hp:subList>
          </hp:tc>
        </hp:tr>
        <hp:tr>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>상반기 성과 보고서 취합</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="11200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"/><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="8000" height="2400"/><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>2026-06-20</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7200" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
          <hp:tc borderFillIDRef="3"><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="14520" height="2400"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"/><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="13720" flags="393216"/></hp:linesegarray></hp:p></hp:subList></hp:tc>
        </hp:tr>
      </hp:tbl>
    </hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
  <hp:p id="1005" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0"><hp:t>특이사항 및 협조 요청: 작성 완료 후 상단 [한글(.hwpx) 다운로드] 버튼으로 최종본을 저장하세요.</hp:t></hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
</hs:sec>`;

export const SAMPLE_SECTION1_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<!-- unmodified section whitespace & comment preservation check -->
<hs:sec   xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"   xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="3001" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0"><hp:t>별첨 구역 (미수정 원본 바이트 유지 검증용)</hp:t></hp:run>
    <hp:linesegarray>
      <hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/>
    </hp:linesegarray>
  </hp:p>
</hs:sec>`;

// Minimal valid 1x1 PNG binary (typical HWPX Preview/PrvImage.png stored uncompressed)
const SAMPLE_PREVIEW_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

export async function createSampleHwpxBuffer(
  sectionXml: string = SAMPLE_SECTION0_XML,
  extraSections: string[] = []
): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/hwp+zip', { compression: 'STORE', createFolders: false });
  zip.file('version.xml', SAMPLE_VERSION_XML, { compression: 'DEFLATE', createFolders: false });
  zip.file('META-INF/container.xml', SAMPLE_CONTAINER_XML, {
    compression: 'DEFLATE',
    createFolders: false,
  });
  zip.file('Contents/header.xml', SAMPLE_HEADER_XML, {
    compression: 'DEFLATE',
    createFolders: false,
  });
  zip.file('Contents/content.hpf', SAMPLE_CONTENT_HPF, {
    compression: 'DEFLATE',
    createFolders: false,
  });
  zip.file('Contents/section0.xml', sectionXml, { compression: 'DEFLATE', createFolders: false });

  extraSections.forEach((xml, idx) => {
    zip.file(`Contents/section${idx + 1}.xml`, xml, {
      compression: 'DEFLATE',
      createFolders: false,
    });
  });

  zip.file('Preview/PrvImage.png', SAMPLE_PREVIEW_PNG, {
    compression: 'STORE',
    createFolders: false,
  });

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
