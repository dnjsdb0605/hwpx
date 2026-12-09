import { useRef, useState, type DragEvent, type ChangeEvent } from 'react';
import { Upload, FileText, AlertCircle, X, ArrowRight, Loader2 } from 'lucide-react';
import {
  EXPIRY_LABELS,
  MAX_HWPX_SIZE_BYTES,
  isZipSignature,
  type ExpiryOption,
} from '../lib/storage/types.ts';
import { getRoomStorage } from '../lib/storage/index.ts';
import { ensureAnonymousAuth } from '../lib/firebase/client.ts';
import { parseHwpxBuffer } from '../lib/hwpx/parser.ts';

const HWPX_ONLY_ERROR =
  "현재는 .hwpx 형식만 지원합니다. 한글 프로그램에서 '다른 이름으로 저장 -> HWPX'로 변환 후 올려주세요.";
const EXPIRY_OPTIONS: ExpiryOption[] = ['1h', '24h', '3d', '7d'];

interface UploadDropzoneProps {
  onRoomCreated: (roomId: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

export function UploadDropzone({ onRoomCreated }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState<ExpiryOption>('24h');
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCreatingSample, setIsCreatingSample] = useState(false);

  const validateAndSelectFile = (file: File | undefined | null) => {
    if (!file) return;
    setErrorMessage(null);

    if (!file.name.toLowerCase().endsWith('.hwpx')) {
      setSelectedFile(null);
      setErrorMessage(HWPX_ONLY_ERROR);
      return;
    }

    if (file.size > MAX_HWPX_SIZE_BYTES) {
      setSelectedFile(null);
      setErrorMessage(
        `파일 크기가 10MB를 초과했습니다 (${formatFileSize(file.size)}). 10MB 이하의 .hwpx 파일만 업로드할 수 있습니다.`
      );
      return;
    }

    setSelectedFile(file);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    validateAndSelectFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    validateAndSelectFile(file);
    e.target.value = '';
  };

  const handleCreateRoom = async () => {
    if (!selectedFile || isSubmitting) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      if (!isZipSignature(bytes)) {
        setErrorMessage(
          '올바른 HWPX(ZIP) 파일 형식이 아닙니다. 한글에서 HWPX로 다시 저장해 주세요.'
        );
        return;
      }

      const parsed = await parseHwpxBuffer(bytes);
      const user = await ensureAnonymousAuth();
      const storage = getRoomStorage();
      const meta = await storage.createRoom({
        fileName: selectedFile.name,
        originalHwpx: bytes,
        expiry,
        initialTexts: parsed.initialTexts,
        ownerUid: user.uid,
      });

      onRoomCreated(meta.id);
    } catch (err) {
      setErrorMessage(extractReadableError(err, '공유 폴더 생성에 실패했습니다.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateSampleRoom = async () => {
    if (isCreatingSample || isSubmitting) return;
    setIsCreatingSample(true);
    setErrorMessage(null);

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
      const storage = getRoomStorage();
      const meta = await storage.createRoom({
        fileName: '2026_상반기_사업추진계획서_샘플.hwpx',
        originalHwpx: sampleBytes,
        expiry,
        initialTexts: parsed.initialTexts,
        ownerUid: user.uid,
      });

      onRoomCreated(meta.id);
    } catch (err) {
      setErrorMessage(extractReadableError(err, '샘플 폴더를 생성하지 못했습니다.'));
    } finally {
      setIsCreatingSample(false);
    }
  };

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-7 flex flex-col justify-between h-full">
      <div>
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <h2 className="text-base font-semibold text-[#0F172A]">새 공유 폴더 만들기</h2>
          <span className="text-xs text-[#64748B] tabular-nums">.hwpx 전용 · 최대 10MB</span>
        </div>

        {/* Dropzone */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`relative border border-dashed rounded-lg p-7 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F4C81] ${
            isDragging
              ? 'border-[#0F4C81] bg-[#F0F7FF]'
              : selectedFile
                ? 'border-[#0F4C81]/40 bg-[#F8FAFC]'
                : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8] hover:bg-[#F1F5F9]/60'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".hwpx,.hwp"
            onChange={handleFileChange}
            className="hidden"
            aria-label="HWPX 파일 선택"
          />

          {selectedFile ? (
            <div className="flex items-center justify-between gap-3 text-left">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-[#0F4C81]/10 text-[#0F4C81] flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0F172A] truncate">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-[#64748B] tabular-nums mt-0.5">
                    {formatFileSize(selectedFile.size)} · 업로드 준비 완료
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedFile(null);
                  setErrorMessage(null);
                }}
                className="p-2 text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 rounded-md transition-colors shrink-0"
                aria-label="선택한 파일 취소"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="py-3">
              <div className="w-11 h-11 rounded-lg bg-white border border-[#E2E8F0] text-[#0F4C81] flex items-center justify-center mx-auto mb-3">
                <Upload className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-[#0F172A]">
                .hwpx 파일을 이곳에 끌어다 놓거나 클릭하여 선택하세요
              </p>
              <p className="text-xs text-[#64748B] mt-1.5">
                구버전 .hwp 파일은 한글에서 HWPX로 저장한 뒤 업로드해 주세요
              </p>
            </div>
          )}
        </div>

        {/* Validation / Firebase Error */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs leading-relaxed"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Expiry Selector */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-medium text-[#334155]">폴더 자동 삭제 기간</label>
            <span className="text-xs text-[#64748B]">만료 후 접근 차단 및 TTL 파기</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 p-1 bg-[#F1F5F9] rounded-lg">
            {EXPIRY_OPTIONS.map((option) => {
              const active = expiry === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setExpiry(option)}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {EXPIRY_LABELS[option]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="mt-6 pt-5 border-t border-[#E2E8F0] space-y-2.5">
        <button
          type="button"
          onClick={handleCreateRoom}
          disabled={!selectedFile || isSubmitting}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:bg-[#CBD5E1] disabled:text-[#64748B] disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>문서 분석 및 클라우드 저장 중...</span>
            </>
          ) : (
            <>
              <span>공유 폴더 만들기</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleCreateSampleRoom}
          disabled={isCreatingSample || isSubmitting}
          className="w-full py-2 px-4 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
        >
          {isCreatingSample ? '샘플 폴더 생성 중...' : '파일이 없나요? 샘플 .hwpx 문서로 바로 체험하기'}
        </button>
      </div>
    </div>
  );
}
