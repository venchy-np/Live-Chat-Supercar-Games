import { Award, Flag, Pause, Play, RotateCcw } from 'lucide-react';
import { CAR_LIVERIES, CarLiveryId, RaceSnapshot } from '../../shared/types';

interface BroadcastOverlayProps {
  snapshot: RaceSnapshot;
  kiosk?: boolean;
  onStartRace: () => void;
  onResumeRace: () => void;
  onResetRound: () => void;
}

function liveryHex(id: CarLiveryId): string {
  return CAR_LIVERIES.find((l) => l.id === id)?.primary ?? '#F8FAFC';
}

function fmtTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--';
  const secs = ms / 1000;
  return secs < 60 ? `${secs.toFixed(2)}s` : `${Math.floor(secs / 60)}:${(secs % 60).toFixed(1).padStart(4, '0')}`;
}

export function BroadcastOverlay({
  snapshot,
  kiosk = false,
  onStartRace,
  onResumeRace,
  onResetRound,
}: BroadcastOverlayProps) {
  const {
    phase,
    mode,
    roundNumber,
    racers,
    countdownRemainingMs,
    nextRoundRemainingMs,
    raceElapsedMs,
    config,
    lastResults,
  } = snapshot;

  const sortedRacers = [...racers].sort((a, b) => a.rank - b.rank);
  const top3 = sortedRacers.slice(0, 3);
  const countdownSec = Math.max(1, Math.ceil(countdownRemainingMs / 1000));
  const nextRoundSec = Math.max(0, Math.ceil(nextRoundRemainingMs / 1000));

  const phaseText =
    phase === 'waiting'
      ? 'Grid Open'
      : phase === 'countdown'
        ? 'Starting'
        : phase === 'paused'
          ? 'Paused'
          : phase === 'racing'
            ? 'Live Race'
            : 'Finish';

  const phaseAccent =
    phase === 'racing'
      ? 'bg-[#EF4444] text-white'
      : phase === 'countdown' || phase === 'paused'
        ? 'bg-[#F59E0B] text-[#0F172A]'
        : phase === 'finished'
          ? 'bg-[#10B981] text-[#0F172A]'
          : 'bg-[#1E293B] text-[#E2E8F0]';

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 select-none">
      {/* Top compact broadcast telemetry bar */}
      <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0F17]/90 px-3 py-2 border border-white/10 shadow-lg">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider rounded ${phaseAccent} whitespace-nowrap shrink-0`}>
            {phaseText}
          </span>
          <span className="font-display text-lg font-extrabold tracking-wide text-white leading-none whitespace-nowrap">
            R{roundNumber}
          </span>
          <span className="text-xs text-slate-400 whitespace-nowrap">
            {racers.length}/{config.maxPlayersPerRace}
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap">
            · {mode === 'live' ? 'YT Live' : 'Mock'}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono-tabular text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0">
          <span>{config.trackLength}m</span>
          <span className="text-slate-500">/</span>
          <span className={phase === 'racing' ? 'text-[#F59E0B]' : 'text-slate-300'}>
            {phase === 'racing' || phase === 'paused' || phase === 'finished' ? fmtTime(raceElapsedMs) : '0.00s'}
          </span>
        </div>
      </div>

      {/* Center overlay */}
      <div className="flex flex-1 flex-col items-center justify-center">
        {phase === 'waiting' && (
          <div className="pointer-events-auto flex flex-col items-center gap-3 rounded-xl bg-[#0B0F17]/92 px-5 py-4 border border-white/12 shadow-[0_18px_40px_rgba(0,0,0,0.6)]">
            <div className="text-center">
              <p className="font-display text-2xl font-extrabold tracking-wide text-white leading-tight">
                {racers.length > 0 ? `${racers.length} Cars On The Grid` : 'Grid Empty'}
              </p>
              <p className="mt-1 text-xs text-slate-300">
                {config.joinEnabled
                  ? kiosk
                    ? <>Type <span className="font-mono font-semibold text-[#F59E0B]">!join</span> in live chat to enter Round {roundNumber}</>
                    : <>Type <span className="font-mono font-semibold text-[#F59E0B]">!join</span> in chat or launch Round {roundNumber}</>
                  : 'Joining is locked by Race Control'}
              </p>
            </div>
            {!kiosk && (
              <button
                type="button"
                data-start="true"
                onClick={onStartRace}
                className="flex items-center gap-2 rounded-lg bg-[#EF4444] px-5 py-2.5 text-sm font-bold text-white shadow-md transition-transform duration-150 hover:bg-[#DC2626] active:scale-95 whitespace-nowrap cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Start Race
              </button>
            )}
          </div>
        )}

        {phase === 'paused' && (
          <div className="pointer-events-auto flex flex-col items-center gap-3 rounded-xl bg-[#0B0F17]/92 px-6 py-5 border border-[#F59E0B]/40 shadow-[0_18px_40px_rgba(0,0,0,0.65)]">
            <Pause className="h-7 w-7 text-[#F59E0B]" aria-hidden="true" />
            <p className="font-display text-3xl font-extrabold uppercase tracking-wider text-white">
              Race Paused
            </p>
            {!kiosk && (
              <button
                type="button"
                data-start="true"
                onClick={onResumeRace}
                className="flex items-center gap-2 rounded-lg bg-[#F59E0B] px-5 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#FBBF24] cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Resume Race
              </button>
            )}
          </div>
        )}

        {phase === 'countdown' && (
          <div className="flex flex-col items-center">
            <div
              className="font-display text-[112px] font-extrabold italic leading-none text-[#FEF08A]"
              style={{ textShadow: '0 8px 0 #0F172A, 0 18px 36px rgba(0,0,0,0.75)' }}
            >
              {countdownSec}
            </div>
            <p className="font-display text-xl font-bold uppercase tracking-[0.28em] text-white" style={{ textShadow: '0 2px 8px rgba(0,0,0,0.8)' }}>
              Engines Ready
            </p>
          </div>
        )}

        {phase === 'finished' && (
          <div className="pointer-events-auto w-[92%] max-w-[340px] rounded-xl bg-[#0B0F17]/95 p-4 border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)]">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <Flag className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                <h2 className="font-display text-xl font-extrabold uppercase tracking-wide text-white">
                  Round {roundNumber} Results
                </h2>
              </div>
              {config.autoStartNextRound && (
                <span className="font-mono-tabular text-xs font-semibold text-[#10B981]">
                  Next {nextRoundSec}s
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-col gap-1.5">
              {lastResults.slice(0, 6).map((entry) => (
                <div
                  key={entry.playerId}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 ${
                    entry.rank === 1
                      ? 'bg-[#F59E0B]/18 border border-[#F59E0B]/40'
                      : 'bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-display text-base font-extrabold w-5 text-center shrink-0 ${
                        entry.rank === 1
                          ? 'text-[#FDE047]'
                          : entry.rank === 2
                            ? 'text-slate-200'
                            : entry.rank === 3
                              ? 'text-[#FB923C]'
                              : 'text-slate-400'
                      }`}
                    >
                      {entry.rank}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: liveryHex(entry.livery) }}
                    />
                    <span className="truncate text-xs font-semibold text-white">
                      {entry.name}
                    </span>
                    {entry.rank === 1 && (
                      <Award className="h-3.5 w-3.5 text-[#FDE047] shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-slate-300 shrink-0">
                    <span>{entry.finishTimeMs !== null ? fmtTime(entry.finishTimeMs) : `${entry.position}m`}</span>
                  </div>
                </div>
              ))}
            </div>

            {!kiosk && (
              <div className="mt-3.5 flex items-center gap-2">
                <button
                  type="button"
                  data-start="true"
                  onClick={onStartRace}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-[#DC2626] whitespace-nowrap cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Race Again
                </button>
                <button
                  type="button"
                  onClick={onResetRound}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/15 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Lobby
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom compact live podium strip */}
      <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0F17]/90 px-3 py-2 border border-white/10 shadow-lg">
        {top3.length === 0 ? (
          <span className="text-xs text-slate-400">Waiting for viewers to send !join</span>
        ) : (
          <div className="grid w-full grid-cols-3 gap-2">
            {top3.map((racer) => (
              <div key={racer.id} className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`font-display text-sm font-extrabold shrink-0 ${
                    racer.rank === 1 ? 'text-[#FDE047]' : racer.rank === 2 ? 'text-slate-200' : 'text-[#FB923C]'
                  }`}
                >
                  P{racer.rank}
                </span>
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: liveryHex(racer.livery) }}
                />
                <span className="truncate text-[11px] font-semibold text-white">{racer.name}</span>
                <span className="ml-auto font-mono-tabular text-[10px] text-slate-400 shrink-0">
                  {Math.round(racer.position)}m
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
