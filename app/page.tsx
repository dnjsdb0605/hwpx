import { LegalNotice } from '../components/LegalNotice.tsx';
import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { UploadDropzone } from '../components/UploadDropzone.tsx';
import { ensureAnonymousAuth } from '../lib/firebase/client.ts';
import { parseHwpxBuffer } from '../lib/hwpx/parser.ts';
import { getRoomStorage } from '../lib/storage/index.ts';
import { isZipSignature } from '../lib/storage/types.ts';
import { withBasePath } from '../lib/routing.ts';

interface HomePageProps {
  onNavigate: (path: string) => void;
}

export default function HomePage({ onNavigate }: HomePageProps) {
  const [quickDemoLoading, setQuickDemoLoading] = useState(false);
  const [quickDemoError, setQuickDemoError] = useState<string | null>(null);

  const handleQuickDemo = async () => {
    if (quickDemoLoading) return;
    setQuickDemoLoading(true);
    setQuickDemoError(null);
    try {
      let response: Response;
      try {
        response = await fetch(`${import.meta.env.BASE_URL}sample.hwpx`);
      } catch {
        throw new Error('샘플 .hwpx 파일을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.');
      }
      if (!response.ok) {
        throw new Error('샘플 .hwpx 파일을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      const sampleBytes = new Uint8Array(await response.arrayBuffer());
      if (!isZipSignature(sampleBytes)) {
        throw new Error('샘플 .hwpx 파일을 불러오지 못했습니다. 올바른 HWPX 파일이 아닙니다.');
      }
      const parsed = await parseHwpxBuffer(sampleBytes);
      const user = await ensureAnonymousAuth();
      const meta = await getRoomStorage().createRoom({
        fileName: '2026_상반기_사업추진계획서_샘플.hwpx',
        originalHwpx: sampleBytes,
        expiry: '24h',
        initialTexts: parsed.initialTexts,
        ownerUid: user.uid,
      });
      onNavigate(`/room/${meta.id}`);
    } catch (err) {
      setQuickDemoError(
        err instanceof Error ? err.message : '샘플 폴더를 생성하지 못했습니다.'
      );
    } finally {
      setQuickDemoLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="bg-white border-b border-[#E2E8F0]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href={withBasePath('/')}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            HWPX-Drop
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]">
            <a
              href="#how-it-works"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              사용 방법
            </a>
            <a
              href="#lossless"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              무손실 원리
            </a>
            <a
              href="#retention"
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              만료 정책
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleQuickDemo}
              disabled={quickDemoLoading}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {quickDemoLoading ? '샘플 여는 중...' : '샘플 문서 열기'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {quickDemoError && (
          <div className="max-w-6xl mx-auto px-6 pt-5">
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{quickDemoError}</span>
            </div>
          </div>
        )}

        {/* Hero Split */}
        <section className="max-w-6xl mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-1">
              <div>
                <p className="text-xs font-medium text-[#0F4C81] mb-3">
                  로그인 없는 임시 폴더형 한글(.hwpx) 공동편집
                </p>
                <h1
                  className="text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-[#0F172A] leading-[1.2] max-w-xl"
                  style={{ textWrap: 'balance' }}
                >
                  서식이 깨지지 않는
                  <br />
                  한글 문서 실시간 공동편집
                </h1>
                <p className="mt-5 text-[15px] text-[#475569] leading-[1.7] max-w-lg">
                  공문서나 취합용 표가 담긴{' '}
                  <span className="font-mono text-sm text-[#0F172A]">.hwpx</span> 파일을 올려 링크만 공유하세요. 여러 명이 브라우저에서 표와 누름틀, 문단을 동시에 채우고, 원본 여백·테두리·폰트가 100% 유지된 한글 파일로 내려받을 수 있습니다.
                </p>
              </div>

              <div className="mt-10 pt-8 border-t border-[#E2E8F0] grid grid-cols-3 gap-6">
                <div>
                  <p className="text-xs text-[#64748B]">원본 서식 보존</p>
                  <p className="mt-1 text-lg font-bold text-[#0F172A] tabular-nums">100%</p>
                  <p className="mt-0.5 text-xs text-[#64748B]">텍스트 노드만 치환</p>
                </div>
                <div>
                  <p className="text-xs text-[#64748B]">실시간 동기화</p>
                  <p className="mt-1 text-lg font-bold text-[#0F172A] tabular-nums">Yjs + Cloud</p>
                  <p className="mt-0.5 text-xs text-[#64748B]">Firestore CRDT 동기화</p>
                </div>
                <div>
                  <p className="text-xs text-[#64748B]">임시 보관 기간</p>
                  <p className="mt-1 text-lg font-bold text-[#0F172A] tabular-nums">1h – 7d</p>
                  <p className="mt-0.5 text-xs text-[#64748B]">만료 차단 · TTL 파기</p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <UploadDropzone onRoomCreated={(roomId) => onNavigate(`/room/${roomId}`)} />
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="bg-white border-y border-[#E2E8F0]">
          <div className="max-w-6xl mx-auto px-6 py-16">
            <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
              세 단계로 끝나는 취합 업무
            </h2>
            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-8">
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">01. .hwpx 업로드 및 만료 설정</p>
                <p className="mt-2 text-sm text-[#475569] leading-relaxed">
                  별도 가입 없이 최대 10MB 이하의 .hwpx 파일을 브라우저에서 즉시 분석해 클라우드에 분할 저장하고 1시간~7일 만료 기간을 지정합니다.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">02. 공유 링크로 동시 작성</p>
                <p className="mt-2 text-sm text-[#475569] leading-relaxed">
                  생성된 비밀 링크를 팀원에게 전달하면 각자 표의 빈 셀, 중첩 표, 누름틀과 문단을 실시간으로 입력합니다. 누가 어느 칸을 편집 중인지 색상 테두리로 바로 확인됩니다.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">03. 무손실 .hwpx 내려받기</p>
                <p className="mt-2 text-sm text-[#475569] leading-relaxed">
                  편집이 끝나면 브라우저에서 원본 바이너리에 최신 편집 내용만 주입해{' '}
                  <span className="font-mono text-xs text-[#0F172A]">[원본명]_edited.hwpx</span> 파일을 즉시 내려받습니다.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Lossless Guarantee & Retention */}
        <section className="max-w-6xl mx-auto px-6 py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            <div id="lossless" className="pr-0 md:pr-6">
              <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
                무손실 XML 주입 구조
              </h2>
              <p className="mt-3 text-sm text-[#475569] leading-relaxed">
                HWPX-Drop은 문서를 HTML이나 새 XML로 다시 만들지 않습니다. 원본 ZIP 아카이브의{' '}
                <span className="font-mono text-xs text-[#0F172A]">Contents/header.xml</span>, 스타일 정의, 표 테두리, 이미지, 네임스페이스를 한 바이트도 건드리지 않고, 오직{' '}
                <span className="font-mono text-xs text-[#0F172A]">Contents/section*.xml</span> 내부의{' '}
                <span className="font-mono text-xs text-[#0F172A]">&lt;hp:t&gt;</span> 텍스트만 DOM API로 안전하게 갱신합니다. 재압축 시에는 한컴오피스 규격에 맞춰{' '}
                <span className="font-mono text-xs text-[#0F172A]">mimetype</span>을 비압축(STORE) 첫 번째 엔트리로 패키징하고 원본 엔트리 순서와 압축 방식을 그대로 유지합니다.
              </p>
            </div>

            <div id="retention" className="md:border-l md:border-[#E2E8F0] md:pl-10">
              <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
                임시 폴더 자동 만료 정책
              </h2>
              <p className="mt-3 text-sm text-[#475569] leading-relaxed">
                공유 폴더는 설정한 만료 시각에 도달하는 즉시 Firestore 보안 규칙과 클라이언트에서 접근이 차단되며, TTL 정책에 따라 원본 청크와 공동편집 데이터가 자동 삭제됩니다.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#64748B]">
          <span>HWPX-Drop · 오픈소스 한글 무손실 공동편집 웹앱</span>
          <a
            href="https://1you.kr"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#0F4C81] transition-colors"
          >
            만든 사람 1you · 1you.kr
          </a>
        </div>
        <LegalNotice className="max-w-6xl mx-auto px-6 pb-6 -mt-2" />
      </footer>
    </div>
  );
}
