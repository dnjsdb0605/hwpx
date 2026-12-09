import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type {
  EditableTextNode,
  ParsedBlock,
  ParsedHwpxDocument,
  ParsedTableBlock,
  ParsedTextRunGroup,
} from '../lib/hwpx/types.ts';
import type { ActivePeer } from '../lib/yjs/client.ts';

interface DocumentEditorProps {
  document: ParsedHwpxDocument;
  texts: Record<string, string>;
  peers: ActivePeer[];
  scrollToNodeRequest?: { nodeId: string; seq: number } | null;
  onChangeText: (nodeId: string, value: string) => void;
  onFocusNode: (nodeId: string | null) => void;
}

type FilterMode = 'all' | 'tables' | 'paragraphs';

interface EditableFieldProps {
  node: EditableTextNode;
  value: string;
  focusedPeers: ActivePeer[];
  isModified: boolean;
  isTableCell?: boolean;
  isHeaderCell?: boolean;
  isInlineSegment?: boolean;
  highlightQuery?: string;
  onChange: (nodeId: string, value: string) => void;
  onFocus: (nodeId: string) => void;
  onBlur: (nodeId: string) => void;
}

function EditableField({
  node,
  value,
  focusedPeers,
  isModified,
  isTableCell = false,
  isHeaderCell = false,
  isInlineSegment = false,
  highlightQuery = '',
  onChange,
  onFocus,
  onBlur,
}: EditableFieldProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const [localDraft, setLocalDraft] = useState(value);

  useEffect(() => {
    if (!isComposingRef.current) {
      setLocalDraft(value);
    }
  }, [value]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || isInlineSegment) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, isTableCell ? 32 : 36)}px`;
  }, [localDraft, isTableCell, isInlineSegment]);

  const primaryPeer = focusedPeers[0] ?? null;
  const isClickHere = node.fieldType === 'CLICK_HERE';
  const isHyperlink = node.fieldType === 'HYPERLINK';
  const fieldLabel = isClickHere
    ? node.fieldName
      ? `누름틀 · ${node.fieldName}`
      : '누름틀'
    : isHyperlink
      ? node.fieldName
        ? `하이퍼링크 · ${node.fieldName}`
        : '하이퍼링크'
      : node.fieldType
        ? node.fieldName
          ? `${node.fieldType} · ${node.fieldName}`
          : node.fieldType
        : null;

  const matchesQuery =
    highlightQuery.trim().length > 0 &&
    localDraft.toLowerCase().includes(highlightQuery.trim().toLowerCase());

  if (isInlineSegment) {
    return (
      <div className="relative inline-flex flex-col flex-1 min-w-[110px]">
        {fieldLabel && (
          <span
            className={`text-[11px] font-medium mb-0.5 select-none ${
              isClickHere ? 'text-[#B45309]' : 'text-[#0F4C81]'
            }`}
          >
            {fieldLabel}
          </span>
        )}
        {primaryPeer && (
          <div
            className="absolute -top-5 right-0 z-20 px-1.5 py-0.5 text-[11px] font-medium text-white rounded-t pointer-events-none whitespace-nowrap"
            style={{ backgroundColor: primaryPeer.color }}
          >
            {primaryPeer.name}
            {focusedPeers.length > 1 ? ` 외 ${focusedPeers.length - 1}명` : ''}
          </div>
        )}
        <input
          type="text"
          data-editor-node-id={node.id}
          value={localDraft}
          aria-label={fieldLabel ? `${fieldLabel} (${node.id})` : `노드 ${node.id}`}
          placeholder={isClickHere ? `${node.fieldName || '누름틀'} 입력...` : '텍스트 입력...'}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            const next = e.currentTarget.value;
            setLocalDraft(next);
            onChange(node.id, next);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setLocalDraft(next);
            if (!isComposingRef.current) {
              onChange(node.id, next);
            }
          }}
          onFocus={() => onFocus(node.id)}
          onBlur={() => onBlur(node.id)}
          style={
            primaryPeer
              ? {
                  boxShadow: `inset 0 0 0 2px ${primaryPeer.color}`,
                }
              : undefined
          }
          className={`w-full px-2.5 py-1.5 text-sm leading-relaxed rounded-md transition-colors focus:outline-none ${
            isClickHere
              ? 'border border-dashed border-[#D97706] bg-[#FFFBEB]/60 focus:border-[#B45309] focus:bg-[#FFFBEB]'
              : 'border border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#0F4C81] bg-white'
          } ${isHeaderCell ? 'font-semibold text-[#0F172A]' : 'text-[#0F172A]'} ${
            matchesQuery ? 'bg-[#FEF9C3]/70' : isModified && !isClickHere ? 'bg-[#F0F9FF]/60' : ''
          }`}
        />
      </div>
    );
  }

  return (
    <div className={`relative group ${isClickHere && isTableCell ? 'p-1.5' : ''}`}>
      {fieldLabel && (
        <div
          className={`flex items-center justify-between px-1 mb-1 text-[11px] font-medium select-none ${
            isClickHere ? 'text-[#B45309]' : 'text-[#0F4C81]'
          }`}
        >
          <span>{fieldLabel}</span>
        </div>
      )}

      {primaryPeer && (
        <div
          className="absolute -top-5 right-0 z-20 px-1.5 py-0.5 text-[11px] font-medium text-white rounded-t pointer-events-none whitespace-nowrap"
          style={{ backgroundColor: primaryPeer.color }}
        >
          {primaryPeer.name}
          {focusedPeers.length > 1 ? ` 외 ${focusedPeers.length - 1}명` : ''}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={1}
        data-editor-node-id={node.id}
        value={localDraft}
        aria-label={fieldLabel ? `${fieldLabel} (${node.id})` : `노드 ${node.id}`}
        placeholder={
          isClickHere
            ? `${node.fieldName || '누름틀'} 내용을 입력하세요...`
            : isTableCell
              ? '빈 셀 입력...'
              : '내용을 입력하세요...'
        }
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          const next = e.currentTarget.value;
          setLocalDraft(next);
          onChange(node.id, next);
        }}
        onChange={(e) => {
          const next = e.target.value;
          setLocalDraft(next);
          if (!isComposingRef.current) {
            onChange(node.id, next);
          }
        }}
        onFocus={() => onFocus(node.id)}
        onBlur={() => onBlur(node.id)}
        style={
          primaryPeer
            ? {
                boxShadow: `inset 0 0 0 2px ${primaryPeer.color}`,
              }
            : undefined
        }
        className={`w-full resize-none overflow-hidden text-sm leading-relaxed transition-colors focus:outline-none ${
          isClickHere
            ? 'px-3 py-2 border border-dashed border-[#D97706] bg-[#FFFBEB]/65 hover:border-[#B45309] focus:border-[#B45309] focus:bg-[#FFFBEB] rounded-md text-[#0F172A]'
            : isTableCell
              ? `px-3 py-2 bg-transparent rounded-none ${
                  isHeaderCell ? 'font-semibold text-[#0F172A]' : 'text-[#1E293B]'
                } focus:bg-[#F0F7FF] focus:ring-2 focus:ring-inset focus:ring-[#0F4C81]`
              : `px-3.5 py-2.5 bg-white border border-transparent hover:border-[#CBD5E1] focus:border-[#0F4C81] focus:bg-[#FDFEFF] rounded-md ${
                  isHyperlink ? 'text-[#0F4C81] underline decoration-[#0F4C81]/40 underline-offset-4' : 'text-[#0F172A]'
                }`
        } ${matchesQuery ? 'bg-[#FEF9C3]/70' : ''} ${
          isModified && !matchesQuery && !isClickHere ? 'bg-[#F0F9FF]/45' : ''
        }`}
      />
    </div>
  );
}

function RunGroupRenderer({
  group,
  texts,
  initialTexts,
  peersByNode,
  searchQuery,
  isTableCell = false,
  isHeaderCell = false,
  onChangeText,
  onFocusNode,
}: {
  group: ParsedTextRunGroup;
  texts: Record<string, string>;
  initialTexts: Record<string, string>;
  peersByNode: Map<string, ActivePeer[]>;
  searchQuery: string;
  isTableCell?: boolean;
  isHeaderCell?: boolean;
  onChangeText: (nodeId: string, value: string) => void;
  onFocusNode: (nodeId: string | null) => void;
}) {
  if (!group.hasMixedContent) {
    return (
      <>
        {group.tokens.map((token, idx) => {
          if (token.kind !== 'text') return null;
          const node = token.node;
          const currentVal = texts[node.id] ?? node.initialText;
          const isModified = currentVal !== (initialTexts[node.id] ?? '');
          return (
            <EditableField
              key={`${node.id}-${idx}`}
              node={node}
              value={currentVal}
              focusedPeers={peersByNode.get(node.id) ?? []}
              isModified={isModified}
              isTableCell={isTableCell}
              isHeaderCell={isHeaderCell}
              highlightQuery={searchQuery}
              onChange={onChangeText}
              onFocus={(id) => onFocusNode(id)}
              onBlur={() => onFocusNode(null)}
            />
          );
        })}
      </>
    );
  }

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${
        isTableCell ? 'px-2.5 py-2' : 'px-1 py-1'
      }`}
    >
      {group.tokens.map((token, idx) => {
        if (token.kind === 'marker') {
          return (
            <span
              key={`${group.id}-m-${idx}`}
              title={token.label}
              aria-label={token.label}
              className="inline-flex items-center justify-center px-1.5 py-1 text-xs font-mono text-[#64748B] bg-[#F1F5F9] rounded select-none shrink-0"
            >
              {token.symbol}
            </span>
          );
        }

        const node = token.node;
        const currentVal = texts[node.id] ?? node.initialText;
        const isModified = currentVal !== (initialTexts[node.id] ?? '');
        return (
          <EditableField
            key={node.id}
            node={node}
            value={currentVal}
            focusedPeers={peersByNode.get(node.id) ?? []}
            isModified={isModified}
            isTableCell={isTableCell}
            isHeaderCell={isHeaderCell}
            isInlineSegment
            highlightQuery={searchQuery}
            onChange={onChangeText}
            onFocus={(id) => onFocusNode(id)}
            onBlur={() => onFocusNode(null)}
          />
        );
      })}
    </div>
  );
}

function TableSheet({
  block,
  texts,
  initialTexts,
  peersByNode,
  searchQuery,
  onChangeText,
  onFocusNode,
}: {
  block: ParsedTableBlock;
  texts: Record<string, string>;
  initialTexts: Record<string, string>;
  peersByNode: Map<string, ActivePeer[]>;
  searchQuery: string;
  onChangeText: (nodeId: string, value: string) => void;
  onFocusNode: (nodeId: string | null) => void;
}) {
  const isNested = block.depth > 0;

  return (
    <section
      className={
        isNested
          ? 'm-2 bg-white border border-[#CBD5E1] rounded overflow-hidden'
          : 'bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'
      }
    >
      <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-4 text-xs text-[#64748B]">
        <span className="font-medium text-[#334155]">
          {isNested ? `중첩 표 ${block.tableIndex + 1}` : `표 ${block.tableIndex + 1}`}
        </span>
        <span className="font-mono tabular-nums">
          {block.rowCount}행 × {block.colCount}열
        </span>
      </div>

      <div className="overflow-x-auto">
        <table
          className={`w-full border-collapse table-fixed ${
            isNested ? 'min-w-[240px]' : 'min-w-[440px]'
          }`}
        >
          <tbody>
            {block.rows.map((row) => {
              const isHeaderRow = row.rowIndex === 0;
              return (
                <tr
                  key={row.rowIndex}
                  className={isHeaderRow ? 'bg-[#F1F5F9]/85' : 'bg-white hover:bg-[#F8FAFC]/60'}
                >
                  {row.cells.map((cell) => (
                    <td
                      key={`${row.rowIndex}-${cell.colIndex}`}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      className="border border-[#CBD5E1] align-top p-0"
                    >
                      <div className="divide-y divide-[#E2E8F0]/70">
                        {cell.blocks.map((cellBlock) => {
                          if (cellBlock.type === 'table') {
                            return (
                              <TableSheet
                                key={cellBlock.id}
                                block={cellBlock}
                                texts={texts}
                                initialTexts={initialTexts}
                                peersByNode={peersByNode}
                                searchQuery={searchQuery}
                                onChangeText={onChangeText}
                                onFocusNode={onFocusNode}
                              />
                            );
                          }

                          return (
                            <div key={cellBlock.id} className="divide-y divide-[#E2E8F0]/50">
                              {cellBlock.groups.map((group) => (
                                <RunGroupRenderer
                                  key={group.id}
                                  group={group}
                                  texts={texts}
                                  initialTexts={initialTexts}
                                  peersByNode={peersByNode}
                                  searchQuery={searchQuery}
                                  isTableCell
                                  isHeaderCell={isHeaderRow}
                                  onChangeText={onChangeText}
                                  onFocusNode={onFocusNode}
                                />
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function blockContainsQuery(
  block: ParsedBlock,
  query: string,
  texts: Record<string, string>
): boolean {
  if (block.type === 'paragraph') {
    return block.nodes.some((n) => (texts[n.id] ?? n.initialText).toLowerCase().includes(query));
  }
  return block.rows.some((r) =>
    r.cells.some((c) => c.blocks.some((child) => blockContainsQuery(child, query, texts)))
  );
}

export function DocumentEditor({
  document,
  texts,
  peers,
  scrollToNodeRequest = null,
  onChangeText,
  onFocusNode,
}: DocumentEditorProps) {
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!scrollToNodeRequest) return;
    const { nodeId } = scrollToNodeRequest;
    const root = editorRootRef.current;
    if (!root) return;

    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(nodeId)
        : nodeId.replace(/["\\]/g, '\\$&');
    const selector = `[data-editor-node-id="${escaped}"]`;

    const focusTarget = (): boolean => {
      const target = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
      if (!target) return false;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.focus({ preventScroll: true });
      return true;
    };

    if (focusTarget()) return;

    // Target may be hidden by current filter/search; reset filters and focus on next paint
    setFilterMode('all');
    setSearchQuery('');
    const timer = window.setTimeout(() => {
      focusTarget();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [scrollToNodeRequest]);

  const peersByNode = useMemo(() => {
    const map = new Map<string, ActivePeer[]>();
    for (const peer of peers) {
      if (peer.isSelf || !peer.focusedNodeId) continue;
      const list = map.get(peer.focusedNodeId) ?? [];
      list.push(peer);
      map.set(peer.focusedNodeId, list);
    }
    return map;
  }, [peers]);

  const modifiedCount = useMemo(() => {
    let count = 0;
    for (const [id, initialVal] of Object.entries(document.initialTexts)) {
      const currentVal = texts[id] ?? initialVal;
      if (currentVal !== initialVal) count++;
    }
    return count;
  }, [document.initialTexts, texts]);

  const blockMatchesSearch = (block: ParsedBlock): boolean => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return blockContainsQuery(block, q, texts);
  };

  return (
    <div ref={editorRootRef} className="space-y-5">
      {/* Workspace Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-[#E2E8F0] rounded-lg px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-md">
            {(
              [
                ['all', '전체'],
                ['tables', `표 (${document.stats.tableCount})`],
                ['paragraphs', `문단 (${document.stats.paragraphCount})`],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap tabular-nums ${
                  filterMode === mode
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="text-xs text-[#64748B] tabular-nums whitespace-nowrap">
            편집 항목 {document.stats.editableNodeCount}개
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span className={modifiedCount > 0 ? 'text-[#0F4C81] font-medium' : ''}>
              수정됨 {modifiedCount}개
            </span>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="문단 또는 표 내용 검색..."
            aria-label="문서 내용 검색"
            className="w-full pl-8 pr-8 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] focus:border-[#0F4C81] focus:bg-white rounded-md text-[#0F172A] focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] p-0.5"
              aria-label="검색어 지우기"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Sections & Ordered Document Blocks */}
      {document.sections.map((section) => {
        const visibleBlocks = section.blocks.filter((block) => {
          if (filterMode === 'tables' && block.type !== 'table') return false;
          if (filterMode === 'paragraphs' && block.type !== 'paragraph') return false;
          return blockMatchesSearch(block);
        });

        return (
          <div key={section.sectionPath} className="space-y-4">
            {document.sections.length > 1 && (
              <div className="flex items-center gap-3 pt-2">
                <h2 className="text-xs font-semibold text-[#475569] whitespace-nowrap">
                  구역 {section.sectionIndex + 1} ({section.sectionPath})
                </h2>
                <div className="h-px flex-1 bg-[#E2E8F0]" />
              </div>
            )}

            {visibleBlocks.length === 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-lg px-6 py-12 text-center">
                <p className="text-sm text-[#475569]">조건에 일치하는 문단이나 표가 없습니다.</p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterMode('all');
                    }}
                    className="mt-3 text-xs font-medium text-[#0F4C81] hover:underline"
                  >
                    필터 초기화
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {visibleBlocks.map((block) => {
                  if (block.type === 'table') {
                    return (
                      <TableSheet
                        key={block.id}
                        block={block}
                        texts={texts}
                        initialTexts={document.initialTexts}
                        peersByNode={peersByNode}
                        searchQuery={searchQuery}
                        onChangeText={onChangeText}
                        onFocusNode={onFocusNode}
                      />
                    );
                  }

                  return (
                    <div
                      key={block.id}
                      className="bg-white border border-[#E2E8F0] rounded-lg p-3 sm:p-4"
                    >
                      <div className="flex items-center justify-between mb-1.5 px-1">
                        <span className="text-[11px] text-[#94A3B8] font-mono tabular-nums">
                          문단 {block.paragraphIndex + 1}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {block.groups.map((group) => (
                          <RunGroupRenderer
                            key={group.id}
                            group={group}
                            texts={texts}
                            initialTexts={document.initialTexts}
                            peersByNode={peersByNode}
                            searchQuery={searchQuery}
                            onChangeText={onChangeText}
                            onFocusNode={onFocusNode}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
