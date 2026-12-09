import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, FileImage, X } from 'lucide-react';
import type {
  EditableTextNode,
  ParsedBlock,
  ParsedHwpxDocument,
  ParsedParagraphBlock,
  ParsedTableBlock,
  ParsedTableCell,
} from '../lib/hwpx/types.ts';
import type { ParsedPreviewLayout, PreviewCharStyle } from '../lib/hwpx/previewLayout.ts';

interface DocumentPreviewProps {
  document: ParsedHwpxDocument;
  previewLayout: ParsedPreviewLayout | null;
  texts: Record<string, string>;
  focusedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

function getFirstDirectNodeId(blocks: ParsedBlock[]): string | null {
  for (const block of blocks) {
    if (block.type === 'paragraph' && block.nodes.length > 0) {
      return block.nodes[0].id;
    }
  }
  for (const block of blocks) {
    if (block.type === 'table') {
      for (const row of block.rows) {
        for (const cell of row.cells) {
          const found = getFirstDirectNodeId(cell.blocks);
          if (found) return found;
        }
      }
    }
  }
  return null;
}

function getDirectParagraphNodes(blocks: ParsedBlock[]): EditableTextNode[] {
  const result: EditableTextNode[] = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      result.push(...block.nodes);
    }
  }
  return result;
}

function buildCharCss(style: PreviewCharStyle | undefined): React.CSSProperties | undefined {
  if (!style) return undefined;
  const css: React.CSSProperties = {};
  if (style.fontSizePt) {
    css.fontSize = `${style.fontSizePt}pt`;
  }
  if (style.bold) {
    css.fontWeight = 700;
  }
  if (style.italic) {
    css.fontStyle = 'italic';
  }
  if (style.color) {
    css.color = style.color;
  }
  return css;
}

function PreviewParagraph({
  block,
  previewLayout,
  texts,
  initialTexts,
  focusedNodeId,
  inTableCell = false,
  onSelectNode,
}: {
  block: ParsedParagraphBlock;
  previewLayout: ParsedPreviewLayout | null;
  texts: Record<string, string>;
  initialTexts: Record<string, string>;
  focusedNodeId: string | null;
  inTableCell?: boolean;
  onSelectNode: (nodeId: string) => void;
}) {
  const paraAlign = previewLayout?.paragraphStyles[block.id]?.textAlign ?? 'left';
  const hasFocusedChild = block.nodes.some((n) => n.id === focusedNodeId);
  const firstNodeId = block.nodes[0]?.id ?? null;

  return (
    <p
      style={{ textAlign: paraAlign }}
      onClick={(e) => {
        if (!firstNodeId) return;
        e.stopPropagation();
        onSelectNode(firstNodeId);
      }}
      className={`leading-[1.65] break-words whitespace-pre-wrap transition-colors ${
        inTableCell ? 'text-[10pt] my-0.5' : 'text-[10.5pt] my-2 px-1 py-0.5 rounded'
      } ${
        !inTableCell && hasFocusedChild
          ? 'ring-2 ring-[#2563EB] bg-[#EFF6FF]/60'
          : !inTableCell
            ? 'hover:bg-[#F8FAFC]'
            : ''
      } ${firstNodeId ? 'cursor-pointer' : ''}`}
    >
      {block.groups.map((group) => (
        <span key={group.id}>
          {group.tokens.map((token, idx) => {
            if (token.kind === 'marker') {
              if (token.tagName === 'lineBreak') {
                return <br key={`${group.id}-m-${idx}`} />;
              }
              if (token.tagName === 'tab') {
                return (
                  <span
                    key={`${group.id}-m-${idx}`}
                    className="inline-block w-8 select-none"
                    aria-hidden="true"
                  >
                    {'\u00A0'}
                  </span>
                );
              }
              if (token.tagName === 'fwSpace') {
                return <span key={`${group.id}-m-${idx}`}>{'\u3000'}</span>;
              }
              if (token.tagName === 'nbSpace') {
                return <span key={`${group.id}-m-${idx}`}>{'\u00A0'}</span>;
              }
              if (token.tagName === 'hyphen') {
                return <span key={`${group.id}-m-${idx}`}>-</span>;
              }
              return null;
            }

            const node = token.node;
            const currentVal = texts[node.id] ?? node.initialText;
            const origVal = initialTexts[node.id] ?? '';
            const isModified = currentVal !== origVal;
            const isFocused = focusedNodeId === node.id;
            const isClickHere = node.fieldType === 'CLICK_HERE';
            const isHyperlink = node.fieldType === 'HYPERLINK';
            const charStyle = previewLayout?.nodeCharStyles[node.id];

            return (
              <span
                key={node.id}
                role="button"
                tabIndex={0}
                data-preview-node-id={node.id}
                title={
                  node.fieldName
                    ? `${node.fieldName} (클릭하여 편집 칸으로 이동)`
                    : '클릭하여 편집 칸으로 이동'
                }
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(node.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectNode(node.id);
                  }
                }}
                style={buildCharCss(charStyle)}
                className={`cursor-pointer rounded-[2px] px-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                  isFocused
                    ? 'ring-2 ring-[#2563EB] bg-[#DBEAFE]/70'
                    : isModified
                      ? 'bg-[#FEF9C3]'
                      : isClickHere
                        ? 'border-b border-dashed border-[#D97706] bg-[#FFFBEB]/60'
                        : 'hover:bg-[#EFF6FF]/70'
                } ${isHyperlink ? 'text-[#0F4C81] underline underline-offset-2' : ''}`}
              >
                {currentVal.length > 0 ? (
                  currentVal
                ) : (
                  <span className="inline-block min-w-[1.5em] text-[#CBD5E1] select-none">
                    {'\u00A0'}
                  </span>
                )}
              </span>
            );
          })}
        </span>
      ))}
    </p>
  );
}

function PreviewTableCell({
  cell,
  previewLayout,
  texts,
  initialTexts,
  focusedNodeId,
  onSelectNode,
}: {
  cell: ParsedTableCell;
  previewLayout: ParsedPreviewLayout | null;
  texts: Record<string, string>;
  initialTexts: Record<string, string>;
  focusedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}) {
  const directNodes = getDirectParagraphNodes(cell.blocks);
  const firstNodeId = getFirstDirectNodeId(cell.blocks);
  const isCellFocused = directNodes.some((n) => n.id === focusedNodeId);
  const isCellModified = directNodes.some(
    (n) => (texts[n.id] ?? n.initialText) !== (initialTexts[n.id] ?? '')
  );

  return (
    <td
      colSpan={cell.colSpan}
      rowSpan={cell.rowSpan}
      onClick={(e) => {
        if (!firstNodeId) return;
        e.stopPropagation();
        onSelectNode(firstNodeId);
      }}
      className={`border border-[#64748B] px-2 py-1.5 align-middle transition-colors ${
        firstNodeId ? 'cursor-pointer' : ''
      } ${
        isCellFocused
          ? 'ring-2 ring-inset ring-[#2563EB] bg-[#EFF6FF]/60'
          : isCellModified
            ? 'bg-[#FEF9C3]/80'
            : 'bg-white hover:bg-[#F8FAFC]'
      }`}
    >
      {cell.blocks.map((childBlock) => {
        if (childBlock.type === 'table') {
          return (
            <div key={childBlock.id} className="my-1">
              <PreviewTable
                block={childBlock}
                previewLayout={previewLayout}
                texts={texts}
                initialTexts={initialTexts}
                focusedNodeId={focusedNodeId}
                onSelectNode={onSelectNode}
              />
            </div>
          );
        }

        return (
          <PreviewParagraph
            key={childBlock.id}
            block={childBlock}
            previewLayout={previewLayout}
            texts={texts}
            initialTexts={initialTexts}
            focusedNodeId={focusedNodeId}
            inTableCell
            onSelectNode={onSelectNode}
          />
        );
      })}
    </td>
  );
}

function PreviewTable({
  block,
  previewLayout,
  texts,
  initialTexts,
  focusedNodeId,
  onSelectNode,
}: {
  block: ParsedTableBlock;
  previewLayout: ParsedPreviewLayout | null;
  texts: Record<string, string>;
  initialTexts: Record<string, string>;
  focusedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}) {
  const colWidths = previewLayout?.tableColumnWidthsPct[block.id];

  return (
    <div className={block.depth === 0 ? 'my-3 overflow-x-auto' : 'overflow-x-auto'}>
      <table className="w-full border-collapse table-fixed text-[#0F172A]">
        {colWidths && colWidths.length > 0 && (
          <colgroup>
            {colWidths.map((pct, idx) => (
              <col key={idx} style={{ width: `${pct}%` }} />
            ))}
          </colgroup>
        )}
        <tbody>
          {block.rows.map((row) => (
            <tr key={row.rowIndex}>
              {row.cells.map((cell) => (
                <PreviewTableCell
                  key={`${row.rowIndex}-${cell.colIndex}`}
                  cell={cell}
                  previewLayout={previewLayout}
                  texts={texts}
                  initialTexts={initialTexts}
                  focusedNodeId={focusedNodeId}
                  onSelectNode={onSelectNode}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DocumentPreview({
  document,
  previewLayout,
  texts,
  focusedNodeId,
  onSelectNode,
}: DocumentPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [showOriginalImage, setShowOriginalImage] = useState(false);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);

  const originalImage = previewLayout?.originalPreviewImage ?? null;

  const originalImageUrl = useMemo(() => {
    if (!originalImage || typeof URL === 'undefined' || typeof Blob === 'undefined') {
      return null;
    }
    const copy = new Uint8Array(originalImage.bytes.byteLength);
    copy.set(originalImage.bytes);
    return URL.createObjectURL(new Blob([copy.buffer], { type: originalImage.mimeType }));
  }, [originalImage]);

  useEffect(() => {
    setImageLoadFailed(false);
    return () => {
      if (originalImageUrl) {
        URL.revokeObjectURL(originalImageUrl);
      }
    };
  }, [originalImageUrl]);

  // Gently keep the currently focused editor node visible inside the preview pane
  useEffect(() => {
    if (!focusedNodeId || showOriginalImage) return;
    const container = containerRef.current;
    if (!container) return;

    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(focusedNodeId)
        : focusedNodeId.replace(/["\\]/g, '\\$&');
    const targetEl = container.querySelector<HTMLElement>(`[data-preview-node-id="${escaped}"]`);
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [focusedNodeId, showOriginalImage]);

  return (
    <section
      aria-label="문서 미리보기"
      className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex flex-col"
    >
      {/* Preview Toolbar */}
      <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-4 h-4 text-[#0F4C81] shrink-0" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-[#0F172A] whitespace-nowrap">문서 미리보기</h2>
          <span className="text-xs text-[#64748B] hidden sm:inline truncate">
            · 수정됨 노란색 · 항목 클릭 시 편집 이동
          </span>
        </div>

        {originalImageUrl && (
          <button
            type="button"
            onClick={() => setShowOriginalImage((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showOriginalImage
                ? 'bg-[#0F4C81] text-white border-[#0F4C81]'
                : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
            }`}
          >
            {showOriginalImage ? (
              <>
                <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>실시간 미리보기로 돌아가기</span>
              </>
            ) : (
              <>
                <FileImage className="w-3.5 h-3.5 shrink-0 text-[#0F4C81]" aria-hidden="true" />
                <span>원본 첫 페이지(한글이 만든 그림, 편집 내용은 반영 안 됨)</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Preview Body */}
      <div
        ref={containerRef}
        className="bg-[#EEF2F6] p-4 sm:p-6 lg:max-h-[calc(100vh-11rem)] lg:overflow-y-auto"
      >
        {showOriginalImage && originalImageUrl ? (
          <div className="bg-white border border-[#CBD5E1] rounded-sm shadow-sm p-5 sm:p-6 mx-auto max-w-[794px] space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
              <div>
                <p className="text-xs font-semibold text-[#0F172A]">
                  원본 첫 페이지 이미지 ({originalImage?.path})
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  한글 프로그램이 저장 시 생성한 정적 그림이며, 현재 웹에서 편집한 내용은 반영되지 않습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOriginalImage(false)}
                className="px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] border border-[#CBD5E1] rounded-md whitespace-nowrap shrink-0"
              >
                닫기
              </button>
            </div>

            {imageLoadFailed ? (
              <div className="py-12 text-center text-xs text-[#64748B] bg-[#F8FAFC] rounded border border-[#E2E8F0]">
                원본 미리보기 이미지를 표시할 수 없습니다.
              </div>
            ) : (
              <div className="flex justify-center bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3">
                <img
                  src={originalImageUrl}
                  alt="원본 한글 문서 첫 페이지 미리보기"
                  referrerPolicy="no-referrer"
                  onError={() => setImageLoadFailed(true)}
                  className="max-w-full h-auto border border-[#CBD5E1] bg-white"
                />
              </div>
            )}
          </div>
        ) : (
          <article className="bg-white border border-[#CBD5E1] shadow-sm mx-auto max-w-[794px] min-h-[680px] px-6 py-8 sm:px-10 sm:py-12 text-[#0F172A]">
            {document.sections.map((section) => (
              <div key={section.sectionPath}>
                {document.sections.length > 1 && section.sectionIndex > 0 && (
                  <div className="my-6 flex items-center gap-3">
                    <div className="h-px flex-1 border-t border-dashed border-[#CBD5E1]" />
                    <span className="text-[11px] font-mono text-[#94A3B8] whitespace-nowrap">
                      구역 {section.sectionIndex + 1}
                    </span>
                    <div className="h-px flex-1 border-t border-dashed border-[#CBD5E1]" />
                  </div>
                )}

                {section.blocks.map((block) => {
                  if (block.type === 'table') {
                    return (
                      <PreviewTable
                        key={block.id}
                        block={block}
                        previewLayout={previewLayout}
                        texts={texts}
                        initialTexts={document.initialTexts}
                        focusedNodeId={focusedNodeId}
                        onSelectNode={onSelectNode}
                      />
                    );
                  }

                  return (
                    <PreviewParagraph
                      key={block.id}
                      block={block}
                      previewLayout={previewLayout}
                      texts={texts}
                      initialTexts={document.initialTexts}
                      focusedNodeId={focusedNodeId}
                      onSelectNode={onSelectNode}
                    />
                  );
                })}
              </div>
            ))}
          </article>
        )}
      </div>
    </section>
  );
}
