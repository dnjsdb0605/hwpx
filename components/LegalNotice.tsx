/** 하단 고지: 오픈소스 라이선스 링크 + 한글과컴퓨터 상표·무관 고지 */
export function LegalNotice({ className = '' }: { className?: string }) {
  return (
    <p className={`text-[11px] leading-relaxed text-[#94A3B8] ${className}`}>
      “한글”, “HWPX”는 (주)한글과컴퓨터의 상표입니다. HWPX-Drop은 한글과컴퓨터와 관련 없는 독립
      프로젝트로, 공개된 HWPX(OWPML) 문서 형식을 참고해 만들었습니다. ·{' '}
      <a
        href="https://github.com/dnjsdb0605/hwpx/blob/main/LICENSE"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-[#0F4C81]"
      >
        MIT 라이선스
      </a>{' '}
      ·{' '}
      <a
        href={`${import.meta.env.BASE_URL}licenses.txt`}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-[#0F4C81]"
      >
        오픈소스 라이선스
      </a>
    </p>
  );
}
