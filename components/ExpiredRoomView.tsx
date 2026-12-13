import { LegalNotice } from './LegalNotice.tsx';
import { FolderX, ArrowLeft } from 'lucide-react';

interface ExpiredRoomViewProps {
  onCreateNew: () => void;
}

export function ExpiredRoomView({ onCreateNew }: ExpiredRoomViewProps) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="bg-white border-b border-[#E2E8F0]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={onCreateNew}
            className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            HWPX-Drop
          </button>
          <button
            type="button"
            onClick={onCreateNew}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            새 방 만들기
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-8 text-center">
          <div className="w-12 h-12 rounded-lg bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto mb-5">
            <FolderX className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight mb-2">
            만료되어 삭제된 폴더입니다
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed mb-7">
            보관 기간이 종료되었거나 존재하지 않는 공유 링크입니다. 보안 정책에 따라 원본 .hwpx 파일과 모든 공동편집 기록이 영구 삭제되었습니다.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center justify-center gap-2 w-full px-5 py-2.5 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>새 방 만들기</span>
          </button>
        </div>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-4 text-xs text-[#64748B]">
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
        <LegalNotice className="max-w-6xl mx-auto px-6 pb-5 -mt-1" />
      </footer>
    </div>
  );
}
