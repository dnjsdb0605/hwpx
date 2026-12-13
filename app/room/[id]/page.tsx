import { LegalNotice } from '../../../components/LegalNotice.tsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import {
  Link2,
  Check,
  Download,
  WifiOff,
  Loader2,
  AlertCircle,
  ArrowLeft,
} from 'lucide-react';
import type { ParsedHwpxDocument } from '../../../lib/hwpx/types.ts';
import { parseHwpxBuffer } from '../../../lib/hwpx/parser.ts';
import {
  parsePreviewLayout,
  type ParsedPreviewLayout,
} from '../../../lib/hwpx/previewLayout.ts';
import { exportHwpxBuffer } from '../../../lib/hwpx/exporter.ts';
import { isRoomExpired, type RoomMeta } from '../../../lib/storage/types.ts';
import { getRoomStorage } from '../../../lib/storage/index.ts';
import { db, ensureAnonymousAuth } from '../../../lib/firebase/client.ts';
import {
  getOrCreateLocalUser,
  getTabClientId,
  saveLocalNickname,
  type ActivePeer,
} from '../../../lib/yjs/client.ts';
import {
  createFirebaseFirestoreTransport,
  FirestoreYjsProvider,
  type SyncConnectionStatus,
} from '../../../lib/yjs/firestoreProvider.ts';
import { CountdownTimer } from '../../../components/CountdownTimer.tsx';
import { PresenceBar } from '../../../components/PresenceBar.tsx';
import { DocumentEditor } from '../../../components/DocumentEditor.tsx';
import { DocumentPreview } from '../../../components/DocumentPreview.tsx';
import { ExpiredRoomView } from '../../../components/ExpiredRoomView.tsx';
import { buildRoomShareUrl, withBasePath } from '../../../lib/routing.ts';

interface RoomPageProps {
  roomId: string;
  onNavigate: (path: string) => void;
}

interface RoomPayload {
  meta: RoomMeta;
  document: ParsedHwpxDocument;
  previewLayout: ParsedPreviewLayout;
  uid: string;
}

function buildDownloadFilename(originalFileName: string): string {
  const withoutExt = originalFileName.replace(/\.hwpx$/i, '');
  return `${withoutExt}_edited.hwpx`;
}

function extractReadableError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message) as { error?: string };
    if (parsed?.error) return parsed.error;
  } catch {
    // Plain error message
  }
  return err.message || fallback;
}

const PREVIEW_PCT_MIN = 25;
const PREVIEW_PCT_MAX = 75;
const PREVIEW_PCT_DEFAULT = 50;

export default function RoomPage({ roomId, onNavigate }: RoomPageProps) {
  const [roomData, setRoomData] = useState<RoomPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isExpired, setIsExpired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [texts, setTexts] = useState<Record<string, string>>({});
  const [peers, setPeers] = useState<ActivePeer[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<SyncConnectionStatus>('connecting');
  const [hasEverConnected, setHasEverConnected] = useState(false);

  const [localUser, setLocalUser] = useState(() => getOrCreateLocalUser());
  const [localFocusedNodeId, setLocalFocusedNodeId] = useState<string | null>(null);
  const [scrollToNodeRequest, setScrollToNodeRequest] = useState<{
    nodeId: string;
    seq: number;
  } | null>(null);
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  // 데스크톱 분할 화면: 미리보기 폭(%)을 가운데 경계선을 끌어서 조절, 브라우저에 기억
  const [previewPct, setPreviewPct] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem('hwpxdrop.previewPct'));
      return v >= PREVIEW_PCT_MIN && v <= PREVIEW_PCT_MAX ? v : PREVIEW_PCT_DEFAULT;
    } catch {
      return PREVIEW_PCT_DEFAULT;
    }
  });
  const [isResizing, setIsResizing] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('hwpxdrop.previewPct', String(Math.round(previewPct)));
    } catch {
      /* 저장 불가 환경은 무시 */
    }
  }, [previewPct]);

  const handleResizePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setIsResizing(true);
    const rect = container.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const pct = ((rect.right - ev.clientX) / rect.width) * 100;
      setPreviewPct(Math.min(PREVIEW_PCT_MAX, Math.max(PREVIEW_PCT_MIN, pct)));
    };
    const onUp = (ev: PointerEvent) => {
      target.releasePointerCapture(ev.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      setIsResizing(false);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }, []);

  const handleResizeKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPreviewPct((p) => Math.min(PREVIEW_PCT_MAX, p + step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPreviewPct((p) => Math.max(PREVIEW_PCT_MIN, p - step));
    } else if (e.key === 'Home' || e.key === 'Enter') {
      e.preventDefault();
      setPreviewPct(PREVIEW_PCT_DEFAULT);
    }
  }, []);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const originalBytesRef = useRef<Uint8Array | null>(null);
  const yMapRef = useRef<Y.Map<string> | null>(null);
  const providerRef = useRef<FirestoreYjsProvider | null>(null);
  const localUserRef = useRef(localUser);
  localUserRef.current = localUser;

  // 1. Authenticate anonymously, fetch room meta + verified binary chunks, and parse in browser
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setIsExpired(false);
    setLoadError(null);
    originalBytesRef.current = null;

    const loadRoom = async () => {
      try {
        const user = await ensureAnonymousAuth();
        if (cancelled) return;

        const storage = getRoomStorage();
        const meta = await storage.getRoomMeta(roomId);
        if (cancelled) return;

        if (!meta || isRoomExpired(meta)) {
          setIsExpired(true);
          setIsLoading(false);
          return;
        }

        const originalBytes = await storage.getOriginalFile(roomId, meta);
        if (cancelled) return;

        if (!originalBytes) {
          setIsExpired(true);
          setIsLoading(false);
          return;
        }

        const [parsedDoc, previewLayout] = await Promise.all([
          parseHwpxBuffer(originalBytes),
          parsePreviewLayout(originalBytes),
        ]);
        if (cancelled) return;

        originalBytesRef.current = originalBytes;
        setRoomData({ meta, document: parsedDoc, previewLayout, uid: user.uid });
        setTexts(parsedDoc.initialTexts);
        setIsLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoadError(extractReadableError(err, '폴더 정보를 불러오지 못했습니다.'));
          setIsLoading(false);
        }
      }
    };

    void loadRoom();
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  // 2. Connect Yjs Y.Map('texts') + Presence via FirestoreYjsProvider
  useEffect(() => {
    if (!roomData || isExpired) return;

    const ydoc = new Y.Doc();
    const yTexts = ydoc.getMap<string>('texts');
    yMapRef.current = yTexts;

    const syncMapToReact = () => {
      const next: Record<string, string> = { ...roomData.document.initialTexts };
      yTexts.forEach((value, key) => {
        if (typeof value === 'string') {
          next[key] = value;
        }
      });
      setTexts(next);
    };

    yTexts.observe(syncMapToReact);

    const clientId = getTabClientId(roomData.uid);
    const transport = createFirebaseFirestoreTransport({
      db,
      roomId,
      uid: roomData.uid,
      expiresAt: roomData.meta.expiresAt,
    });

    const provider = new FirestoreYjsProvider(ydoc, {
      clientId,
      user: localUserRef.current,
      transport,
      onStatusChange: (status) => {
        setConnectionStatus(status);
        if (status === 'connected') {
          setHasEverConnected(true);
        }
      },
      onPeersChange: (activePeers) => {
        setPeers(activePeers);
      },
      onExpired: () => {
        setIsExpired(true);
      },
    });
    providerRef.current = provider;

    void provider.start();

    return () => {
      yTexts.unobserve(syncMapToReact);
      provider.destroy();
      ydoc.destroy();
      yMapRef.current = null;
      providerRef.current = null;
    };
  }, [roomData, roomId, isExpired]);

  const handleChangeText = useCallback((nodeId: string, value: string) => {
    setTexts((prev) => (prev[nodeId] === value ? prev : { ...prev, [nodeId]: value }));
    const yTexts = yMapRef.current;
    if (yTexts && yTexts.get(nodeId) !== value) {
      yTexts.set(nodeId, value);
    }
  }, []);

  const handleFocusNode = useCallback((nodeId: string | null) => {
    setLocalFocusedNodeId(nodeId);
    providerRef.current?.setFocusedNodeId(nodeId);
  }, []);

  const handleSelectPreviewNode = useCallback((nodeId: string) => {
    setMobileTab('edit');
    setLocalFocusedNodeId(nodeId);
    providerRef.current?.setFocusedNodeId(nodeId);
    setScrollToNodeRequest((prev) => ({ nodeId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const handleChangeNickname = useCallback((nextName: string) => {
    saveLocalNickname(nextName);
    setLocalUser((prev) => {
      const updated = { ...prev, name: nextName };
      providerRef.current?.setUser(updated);
      return updated;
    });
  }, []);

  const handleCopyUrl = useCallback(async () => {
    const shareUrl = buildRoomShareUrl(roomId);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      const textarea = window.document.createElement('textarea');
      textarea.value = shareUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      window.document.body.appendChild(textarea);
      textarea.select();
      window.document.execCommand('copy');
      window.document.body.removeChild(textarea);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    }
  }, [roomId]);

  const handleDownload = useCallback(async () => {
    if (!roomData || isDownloading) return;
    if (isRoomExpired(roomData.meta)) {
      setIsExpired(true);
      return;
    }

    setIsDownloading(true);
    setActionError(null);

    try {
      // Flush any debounced local edits first so state is fully committed
      await providerRef.current?.flushPendingUpdates();

      let origBytes = originalBytesRef.current;
      if (!origBytes) {
        origBytes = await getRoomStorage().getOriginalFile(roomId, roomData.meta);
        if (!origBytes) {
          setIsExpired(true);
          return;
        }
        originalBytesRef.current = origBytes;
      }

      const latestTexts: Record<string, string> = { ...roomData.document.initialTexts };
      const yTexts = yMapRef.current;
      if (yTexts) {
        yTexts.forEach((value, key) => {
          if (typeof value === 'string') {
            latestTexts[key] = value;
          }
        });
      }

      const exportedBytes = await exportHwpxBuffer(origBytes, latestTexts);
      const copy = new Uint8Array(exportedBytes.byteLength);
      copy.set(exportedBytes);
      const blob = new Blob([copy.buffer], { type: 'application/hwp+zip' });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = window.document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = buildDownloadFilename(roomData.meta.fileName);
      window.document.body.appendChild(anchor);
      anchor.click();
      window.document.body.removeChild(anchor);
      URL.revokeObjectURL(downloadUrl);
    } catch (err) {
      setActionError(extractReadableError(err, 'HWPX 파일을 생성하지 못했습니다.'));
    } finally {
      setIsDownloading(false);
    }
  }, [roomData, roomId, isDownloading]);

  const handleRoomExpired = useCallback(() => {
    setIsExpired(true);
  }, []);

  if (isExpired) {
    return <ExpiredRoomView onCreateNew={() => onNavigate('/')} />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <header className="bg-white border-b border-[#E2E8F0] h-16 px-6 flex items-center justify-between">
          <div className="h-5 w-48 bg-[#E2E8F0] rounded animate-pulse" />
          <div className="flex items-center gap-3">
            <div className="h-9 w-24 bg-[#E2E8F0] rounded-lg animate-pulse" />
            <div className="h-9 w-36 bg-[#CBD5E1] rounded-lg animate-pulse" />
          </div>
        </header>
        <main className="max-w-5xl w-full mx-auto px-6 py-8 space-y-4">
          <div className="h-12 bg-white border border-[#E2E8F0] rounded-lg animate-pulse" />
          <div className="h-32 bg-white border border-[#E2E8F0] rounded-lg animate-pulse" />
          <div className="h-64 bg-white border border-[#E2E8F0] rounded-lg animate-pulse" />
        </main>
      </div>
    );
  }

  if (loadError || !roomData) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-xl p-8 text-center">
          <AlertCircle className="w-8 h-8 text-[#DC2626] mx-auto mb-3" aria-hidden="true" />
          <h1 className="text-lg font-bold text-[#0F172A]">폴더를 열 수 없습니다</h1>
          <p className="mt-2 text-sm text-[#475569] leading-relaxed">
            {loadError || '알 수 없는 오류가 발생했습니다.'}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>홈으로 돌아가기</span>
          </button>
        </div>
      </div>
    );
  }

  const showReconnectingBanner =
    connectionStatus === 'disconnected' || (hasEverConnected && connectionStatus === 'connecting');

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Workspace Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E2E8F0]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Left: Breadcrumb + Countdown */}
          <div className="flex items-center gap-3 min-w-0">
            <a
              href={withBasePath('/')}
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
              className="text-base font-bold tracking-tight text-[#0F172A] hover:text-[#0F4C81] transition-colors whitespace-nowrap shrink-0"
            >
              HWPX-Drop
            </a>
            <span className="text-[#CBD5E1] shrink-0" aria-hidden="true">
              /
            </span>
            <h1
              className="text-sm font-semibold text-[#0F172A] truncate max-w-[160px] sm:max-w-[280px] md:max-w-[360px]"
              title={roomData.meta.fileName}
            >
              {roomData.meta.fileName}
            </h1>
            <span className="hidden md:inline text-[#CBD5E1] shrink-0" aria-hidden="true">
              ·
            </span>
            <div className="hidden md:block">
              <CountdownTimer expiresAt={roomData.meta.expiresAt} onExpire={handleRoomExpired} />
            </div>
          </div>

          {/* Right: Copy URL + Lossless HWPX Download */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                  <span className="text-[#15803D]">URL 복사됨</span>
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                  <span>URL 복사</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={isDownloading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>생성 중...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>한글(.hwpx) 다운로드</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Reconnecting Banner (Firestore fromCache / offline detection) */}
        {showReconnectingBanner && (
          <div
            role="status"
            className="bg-[#FFFBEB] border-t border-[#FDE68A] px-4 py-2 text-xs font-medium text-[#92400E] flex items-center justify-center gap-2"
          >
            <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>연결이 끊어졌습니다. 재연결 중... (복구 시 편집 내용이 자동으로 병합됩니다)</span>
          </div>
        )}
      </header>

      {/* Main Collaborative Document Canvas */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Mobile countdown + Presence & Nickname bar */}
        <div className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 space-y-2.5">
          <div className="md:hidden pb-2 border-b border-[#F1F5F9]">
            <CountdownTimer expiresAt={roomData.meta.expiresAt} onExpire={handleRoomExpired} />
          </div>
          <PresenceBar
            peers={peers}
            localName={localUser.name}
            localColor={localUser.color}
            onChangeNickname={handleChangeNickname}
          />
        </div>

        {/* Mobile (< 1024px) Edit / Preview Tab Switcher */}
        <div className="lg:hidden flex items-center gap-1 p-1 bg-[#E2E8F0]/70 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileTab('edit')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              mobileTab === 'edit'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            편집
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('preview')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              mobileTab === 'preview'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            미리보기
          </button>
        </div>

        {actionError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Desktop (>= 1024px) Split Editor + Live A4 Preview; Mobile Tabbed */}
        <div
          ref={splitContainerRef}
          className={`flex flex-col lg:flex-row items-start gap-6 lg:gap-0 ${isResizing ? 'select-none cursor-col-resize' : ''}`}
          style={{ ['--preview-pct' as string]: `${previewPct}%` }}
        >
          <div
            className={`w-full min-w-0 lg:flex-1 ${mobileTab === 'preview' ? 'hidden lg:block' : ''}`}
          >
            <DocumentEditor
              document={roomData.document}
              texts={texts}
              peers={peers}
              scrollToNodeRequest={scrollToNodeRequest}
              onChangeText={handleChangeText}
              onFocusNode={handleFocusNode}
            />
          </div>

          {/* 가운데 경계선: 끌어서 편집/미리보기 폭 조절 (더블클릭 = 반반) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="편집 창과 미리보기 창 크기 조절"
            aria-valuemin={PREVIEW_PCT_MIN}
            aria-valuemax={PREVIEW_PCT_MAX}
            aria-valuenow={Math.round(previewPct)}
            tabIndex={0}
            title="끌어서 미리보기 크기 조절 · 더블클릭하면 반반으로"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={() => setPreviewPct(PREVIEW_PCT_DEFAULT)}
            onKeyDown={handleResizeKeyDown}
            className="hidden lg:flex group self-stretch w-6 shrink-0 cursor-col-resize justify-center touch-none outline-none"
          >
            <div className="sticky top-20 h-[calc(100vh-11rem)] flex items-center">
              <div
                className={`w-1.5 h-16 rounded-full transition-colors ${
                  isResizing
                    ? 'bg-[#2563EB]'
                    : 'bg-[#CBD5E1] group-hover:bg-[#2563EB] group-focus-visible:bg-[#2563EB]'
                }`}
              />
            </div>
          </div>

          <div
            className={`w-full lg:w-[var(--preview-pct)] lg:shrink-0 lg:sticky lg:top-20 min-w-0 ${
              mobileTab === 'edit' ? 'hidden lg:block' : ''
            }`}
          >
            <DocumentPreview
              document={roomData.document}
              previewLayout={roomData.previewLayout}
              texts={texts}
              focusedNodeId={localFocusedNodeId}
              onSelectNode={handleSelectPreviewNode}
            />
          </div>
        </div>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-white mt-8">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4 text-xs text-[#64748B]">
          <span>HWPX-Drop · 무손실 한글 공동편집</span>
          <a
            href="https://1you.kr"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#0F4C81] transition-colors"
          >
            만든 사람 1you · 1you.kr
          </a>
        </div>
        <LegalNotice className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-4 -mt-1" />
      </footer>
    </div>
  );
}
