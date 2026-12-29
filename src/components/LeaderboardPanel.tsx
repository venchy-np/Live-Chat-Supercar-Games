import { Trash2, Trophy } from 'lucide-react';
import { CAR_LIVERIES, CarLiveryId, RaceSnapshot } from '../../shared/types';

interface LeaderboardPanelProps {
  snapshot: RaceSnapshot;
  onRemovePlayer: (playerId: string) => void;
}

function liveryHex(id: CarLiveryId): string {
  return CAR_LIVERIES.find((l) => l.id === id)?.primary ?? '#94A3B8';
}

function fmtDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--';
  const secs = ms / 1000;
  return secs < 60 ? `${secs.toFixed(2)}s` : `${Math.floor(secs / 60)}:${(secs % 60).toFixed(1).padStart(4, '0')}`;
}

export function LeaderboardPanel({ snapshot, onRemovePlayer }: LeaderboardPanelProps) {
  const activeSorted = [...snapshot.racers].sort((a, b) => a.rank - b.rank);

  return (
    <div className="studio-scroll flex h-full flex-col overflow-y-auto px-4 py-3 space-y-5">
      {/* Live Grid */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-300">Active Grid ({activeSorted.length})</h3>
          <span className="font-mono-tabular text-[11px] text-slate-500">Lane order live</span>
        </div>

        {activeSorted.length === 0 ? (
          <p className="rounded-lg bg-white/[0.03] px-3 py-3 text-xs text-slate-400">
            No cars currently on the starting grid. Use !join or add bots in Admin.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-lg border border-white/8 bg-[#11161E]">
            {activeSorted.map((racer) => (
              <div key={racer.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
                <span className="font-display text-sm font-extrabold text-slate-400 w-5 text-center shrink-0">
                  {racer.rank}
                </span>
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: liveryHex(racer.livery) }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-white">{racer.name}</span>
                    {racer.eliminated && (
                      <span className="text-[10px] text-[#F59E0B]">Idle</span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    Lane {racer.lane + 1} · {racer.moveCount} msgs · {racer.boostsHit} boosts
                  </div>
                </div>
                <span className="font-mono-tabular text-xs font-semibold text-slate-200 shrink-0">
                  {Math.round(racer.position)}m
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${racer.name}`}
                  onClick={() => onRemovePlayer(racer.id)}
                  className="rounded p-1 text-slate-500 transition-colors hover:bg-white/10 hover:text-[#EF4444] shrink-0 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* All-Time Persisted Leaderboard */}
      <section>
        <div className="flex items-center gap-2 mb-2">
          <Trophy className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-slate-300">All-Time Records</h3>
        </div>

        {snapshot.leaderboard.filter((s) => s.racesPlayed > 0).length === 0 ? (
          <p className="rounded-lg bg-white/[0.03] px-3 py-3 text-xs text-slate-400">
            Finish a race to save player wins, best times, and streaks.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-white/8 bg-[#11161E]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/8 text-[11px] font-medium text-slate-400">
                <tr>
                  <th className="py-2 pl-3 pr-1">#</th>
                  <th className="py-2 px-1">Driver</th>
                  <th className="py-2 px-1 text-right">W/R</th>
                  <th className="py-2 pl-1 pr-3 text-right">Best</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono-tabular">
                {snapshot.leaderboard.filter((s) => s.racesPlayed > 0).slice(0, 15).map((stat, idx) => (
                  <tr key={stat.id} className="hover:bg-white/[0.03]">
                    <td className="py-2 pl-3 pr-1 text-slate-400">{idx + 1}</td>
                    <td className="py-2 px-1 font-sans">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: liveryHex(stat.livery) }}
                        />
                        <span className="truncate font-medium text-white max-w-[125px]">
                          {stat.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-1 text-right text-slate-200">
                      {stat.wins}/{stat.racesPlayed}
                    </td>
                    <td className="py-2 pl-1 pr-3 text-right text-slate-300">
                      {fmtDuration(stat.bestFinishTimeMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
