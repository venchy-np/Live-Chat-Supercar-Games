import { FormEvent, useEffect, useRef, useState } from 'react';
import { Bot, Radio, Send, Zap } from 'lucide-react';
import { CAR_LIVERIES, CarLiveryId, RaceSnapshot, SystemStatus } from '../../shared/types';

interface ChatPanelProps {
  snapshot: RaceSnapshot;
  systemStatus: SystemStatus | null;
  onSendChat: (senderName: string, text: string, livery?: CarLiveryId) => void;
  onToggleSimulator: (enabled: boolean, paceMs?: number) => void;
}

const QUICK_CHEERS = ['GAS!', 'TURBO!', 'SEND IT!', 'PUSH!'];
const COMMANDS = ['!join', '!top', '!stats', '!help'];

function liveryHex(id?: CarLiveryId): string {
  if (!id) return '#94A3B8';
  return CAR_LIVERIES.find((l) => l.id === id)?.primary ?? '#94A3B8';
}

export function ChatPanel({ snapshot, systemStatus, onSendChat, onToggleSimulator }: ChatPanelProps) {
  const [viewerName, setViewerName] = useState('StreamDriver');
  const [selectedLivery, setSelectedLivery] = useState<CarLiveryId>('gulf');
  const [draft, setDraft] = useState('');
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [snapshot.recentChat.length]);

  const submitMessage = (text: string) => {
    const cleanName = viewerName.trim() || 'StreamDriver';
    const cleanText = text.trim();
    if (!cleanText) return;
    onSendChat(cleanName, cleanText, selectedLivery);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    submitMessage(draft);
    setDraft('');
  };

  const isJoined = snapshot.racers.some(
    (r) => r.name.toLowerCase() === (viewerName.trim() || 'StreamDriver').toLowerCase()
  );

  const yt = systemStatus?.youtube ?? snapshot.system.youtube;
  const isLiveMode = snapshot.mode === 'live';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Mode-aware header strip */}
      {isLiveMode ? (
        <div className="flex items-center justify-between gap-2 border-b border-white/8 px-4 py-2.5 bg-[#11161E]">
          <div className="flex items-start gap-2 min-w-0">
            <Radio className="mt-0.5 h-4 w-4 text-[#EF4444] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white leading-tight">
                YouTube Live Chat · {yt.state.replace(/_/g, ' ')}
                {yt.authMode === 'api_key' ? ' (API Key)' : yt.authMode === 'oauth' ? ' (OAuth)' : ''}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400 leading-snug break-words">
                {yt.broadcastTitle || yt.lastError || 'Waiting for active YouTube broadcast'}
              </p>
            </div>
          </div>
          <span className="font-mono-tabular text-[11px] text-slate-300 shrink-0">
            {yt.messagesReceived} msgs
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 border-b border-white/8 px-4 py-2.5 bg-[#11161E]">
          <div className="flex items-center gap-2 min-w-0">
            <Bot className="h-4 w-4 text-slate-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white leading-tight truncate">Mock Chat Crowd</p>
              <p className="text-[11px] text-slate-400 leading-tight truncate">
                {snapshot.simulator.enabled ? 'Auto-driving test racers' : 'Paused for manual testing'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggleSimulator(!snapshot.simulator.enabled, snapshot.simulator.paceMs)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              snapshot.simulator.enabled
                ? 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
                : 'bg-[#10B981] text-[#052E16] hover:bg-[#34D399]'
            }`}
          >
            {snapshot.simulator.enabled ? 'Stop Sim' : 'Auto Race'}
          </button>
        </div>
      )}

      {/* Live Chat Stream */}
      <div className="studio-scroll flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {snapshot.recentChat.map((msg) => {
          if (msg.type === 'system' || msg.type === 'event') {
            return (
              <div
                key={msg.id}
                className={`rounded-lg px-2.5 py-1.5 text-xs leading-snug ${
                  msg.type === 'event'
                    ? 'bg-[#F59E0B]/15 text-[#FEF08A] border border-[#F59E0B]/30 font-semibold'
                    : 'bg-white/[0.04] text-slate-300'
                }`}
              >
                <span className="font-semibold text-slate-400 mr-1.5">Race Control:</span>
                <span>{msg.text}</span>
              </div>
            );
          }

          if (msg.type === 'cooldown') {
            return (
              <div key={msg.id} className="text-[11px] text-[#F59E0B] px-1">
                {msg.senderName} — {msg.text}
              </div>
            );
          }

          return (
            <div key={msg.id} className="flex items-start gap-2 text-xs leading-snug">
              <span
                className="mt-1 h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: liveryHex(msg.livery) }}
              />
              <div className="min-w-0 flex-1">
                <span className="font-semibold text-slate-200 mr-1.5">{msg.senderName}</span>
                {msg.source === 'youtube' && (
                  <span className="mr-1.5 text-[10px] font-mono text-[#EF4444]">YT</span>
                )}
                <span className={msg.type === 'command' ? 'font-mono text-[#38BDF8]' : 'text-slate-300'}>
                  {msg.text}
                </span>
                {msg.meta?.delta !== undefined && (
                  <span
                    className={`ml-1.5 font-mono-tabular text-[11px] font-semibold ${
                      msg.meta.boosted
                        ? 'text-[#38BDF8]'
                        : msg.meta.obstacle
                          ? 'text-[#F87171]'
                          : 'text-[#10B981]'
                    }`}
                  >
                    {msg.meta.boosted ? `TURBO +${msg.meta.delta.toFixed(1)}m` : `+${msg.meta.delta.toFixed(1)}m`}
                  </span>
                )}
              </div>
            </div>
          );
        })}
        <div ref={feedEndRef} />
      </div>

      {/* Interactive Mock / Manual Chat Composer */}
      <div className="border-t border-white/10 bg-[#11161E] px-4 py-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <label htmlFor="viewer-name-input" className="sr-only">
            Viewer name
          </label>
          <input
            id="viewer-name-input"
            type="text"
            value={viewerName}
            maxLength={20}
            onChange={(e) => setViewerName(e.target.value)}
            placeholder="Viewer name"
            className="min-w-0 flex-1 rounded-md bg-[#0B0F17] border border-white/10 px-2.5 py-1.5 text-xs font-medium text-white placeholder:text-slate-500 focus:border-[#EF4444] focus:outline-none"
          />
          <label htmlFor="viewer-livery-select" className="sr-only">
            Car color
          </label>
          <select
            id="viewer-livery-select"
            value={selectedLivery}
            onChange={(e) => setSelectedLivery(e.target.value as CarLiveryId)}
            className="rounded-md bg-[#0B0F17] border border-white/10 px-2 py-1.5 text-xs text-slate-200 focus:border-[#EF4444] focus:outline-none"
          >
            {CAR_LIVERIES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          {COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => submitMessage(cmd === '!join' ? `!join ${selectedLivery}` : cmd)}
              className={`flex-1 rounded-md py-1.5 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                cmd === '!join' && !isJoined
                  ? 'bg-[#EF4444]/20 text-[#FCA5A5] border border-[#EF4444]/40 hover:bg-[#EF4444]/30'
                  : 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
              }`}
            >
              {cmd}
            </button>
          ))}
        </div>

        {snapshot.phase === 'racing' && isJoined && (
          <div className="grid grid-cols-4 gap-1.5">
            {QUICK_CHEERS.map((cheer) => (
              <button
                key={cheer}
                type="button"
                onClick={() => submitMessage(cheer)}
                className="flex items-center justify-center gap-1 rounded-md bg-[#10B981]/15 border border-[#10B981]/30 px-1.5 py-1 text-[11px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/25 whitespace-nowrap cursor-pointer"
              >
                <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />
                {cheer}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label htmlFor="chat-message-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-message-input"
            type="text"
            value={draft}
            maxLength={140}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={isJoined ? 'Send a message to drive forward...' : 'Type !join to enter the race'}
            className="min-w-0 flex-1 rounded-md bg-[#0B0F17] border border-white/12 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#EF4444] focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Send chat message"
            className="flex h-[34px] w-[38px] items-center justify-center rounded-md bg-[#EF4444] text-white transition-colors hover:bg-[#DC2626] shrink-0 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
