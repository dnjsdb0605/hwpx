import { useState } from 'react';
import { Users, Check, Pencil } from 'lucide-react';
import type { ActivePeer } from '../lib/yjs/client.ts';

interface PresenceBarProps {
  peers: ActivePeer[];
  localName: string;
  localColor: string;
  onChangeNickname: (nextName: string) => void;
}

export function PresenceBar({
  peers,
  localName,
  localColor,
  onChangeNickname,
}: PresenceBarProps) {
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(localName);

  const commitName = () => {
    const trimmed = draftName.trim();
    if (trimmed) {
      onChangeNickname(trimmed.slice(0, 24));
    } else {
      setDraftName(localName);
    }
    setIsEditingName(false);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] whitespace-nowrap shrink-0">
          <Users className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
          <span className="tabular-nums">접속자 {peers.length}명</span>
        </div>

        <span className="text-[#CBD5E1]" aria-hidden="true">
          ·
        </span>

        <div className="flex items-center gap-2 overflow-x-auto py-0.5">
          {peers.map((peer) => (
            <div
              key={peer.clientId}
              className="inline-flex items-center gap-1.5 text-xs text-[#334155] whitespace-nowrap shrink-0"
              title={peer.isSelf ? `${peer.name} (나)` : peer.name}
            >
              <span
                className="w-5 h-5 rounded-full text-[11px] font-semibold text-white inline-flex items-center justify-center shrink-0"
                style={{ backgroundColor: peer.color }}
                aria-hidden="true"
              >
                {peer.name.slice(0, 1)}
              </span>
              <span className={peer.isSelf ? 'font-semibold text-[#0F172A]' : 'text-[#475569]'}>
                {peer.name}
                {peer.isSelf ? ' (나)' : ''}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isEditingName ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commitName();
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitName}
              maxLength={24}
              autoFocus
              aria-label="내 닉네임 변경"
              className="w-36 px-2.5 py-1 text-xs bg-white border border-[#0F4C81] rounded-md text-[#0F172A] focus:outline-none"
            />
            <button
              type="submit"
              className="p-1.5 text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors"
              aria-label="닉네임 저장"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraftName(localName);
              setIsEditingName(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: localColor }}
              aria-hidden="true"
            />
            <span>닉네임 변경</span>
            <Pencil className="w-3 h-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
