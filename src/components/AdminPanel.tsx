import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  Download,
  Flag,
  Lock,
  LogOut,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { OperatingMode, RaceConfig, RaceSnapshot, SystemStatus } from '../../shared/types';

interface AdminPanelProps {
  snapshot: RaceSnapshot;
  systemStatus: SystemStatus | null;
  connected: boolean;
  adminToken: string | null;
  adminError: string | null;
  onClearAdminError: () => void;
  onClaimAdmin: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  onLoginAdmin: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  onLogoutAdmin: () => Promise<void>;
  onConnectYouTubeOAuth: () => Promise<{ ok: boolean; error?: string }>;
  onStartRace: () => void;
  onPauseRace: () => void;
  onResumeRace: () => void;
  onRestartRace: () => void;
  onFinishRace: () => void;
  onSetMode: (mode: OperatingMode) => void;
  onAddBots: (count: number) => void;
  onClearRacers: () => void;
  onUpdateConfig: (patch: Partial<RaceConfig>) => void;
  onSetSimulator: (enabled: boolean, paceMs?: number) => void;
  onClearStats: () => void;
  onConnectYouTube: () => void;
  onDisconnectYouTube: () => void;
  onStartEncoder: () => void;
  onStopEncoder: () => void;
}

function fmtUptime(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
}

export function AdminPanel({
  snapshot,
  systemStatus,
  connected,
  adminToken,
  adminError,
  onClearAdminError,
  onClaimAdmin,
  onLoginAdmin,
  onLogoutAdmin,
  onConnectYouTubeOAuth,
  onStartRace,
  onPauseRace,
  onResumeRace,
  onRestartRace,
  onFinishRace,
  onSetMode,
  onAddBots,
  onClearRacers,
  onUpdateConfig,
  onSetSimulator,
  onClearStats,
  onConnectYouTube,
  onDisconnectYouTube,
  onStartEncoder,
  onStopEncoder,
}: AdminPanelProps) {
  const { config, phase, simulator, mode } = snapshot;
  const status = systemStatus ?? snapshot.system;
  const { youtube, encoder, server, auth } = status;

  const [passcode, setPasscode] = useState('');
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const needsSetup = !auth.envConfigured && !auth.claimed;
  const isLocked = auth.claimed && !adminToken;

  const handleExportConfig = () => {
    const payload = {
      app: 'CHAT SuperCar RACE',
      version: 1,
      exportedAt: new Date().toISOString(),
      mode,
      config,
      simulatorPaceMs: simulator.paceMs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'chat-supercar-race-settings.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setConfigFeedback('Exported race settings JSON (no secret keys included).');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        mode?: unknown;
        config?: Partial<RaceConfig>;
        simulatorPaceMs?: unknown;
      };
      let applied = false;
      if (parsed.config && typeof parsed.config === 'object') {
        onUpdateConfig(parsed.config);
        applied = true;
      }
      if (parsed.mode === 'mock' || parsed.mode === 'live') {
        onSetMode(parsed.mode);
        applied = true;
      }
      if (typeof parsed.simulatorPaceMs === 'number' && Number.isFinite(parsed.simulatorPaceMs)) {
        onSetSimulator(simulator.enabled, parsed.simulatorPaceMs);
        applied = true;
      }
      setConfigFeedback(applied ? 'Imported and saved race settings.' : 'No valid race settings found in file.');
    } catch {
      setConfigFeedback('Could not parse settings JSON file.');
    }
  };

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthFeedback(null);
    const result = needsSetup ? await onClaimAdmin(passcode) : await onLoginAdmin(passcode);
    setAuthBusy(false);
    if (!result.ok) {
      setAuthFeedback(result.error || 'Authentication failed.');
    } else {
      setPasscode('');
      setAuthFeedback(null);
    }
  };

  if (isLocked) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 py-8">
        <div className="w-full max-w-xs space-y-4 rounded-xl border border-white/10 bg-[#11161E] p-5">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-white">Unlock Admin Controls</h3>
          </div>
          <p className="text-xs text-slate-400">
            Enter your server admin passcode to manage race settings, YouTube Live Chat, and the FFmpeg stream encoder.
          </p>
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <label htmlFor="admin-passcode-input" className="sr-only">
              Admin passcode
            </label>
            <input
              id="admin-passcode-input"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Admin passcode"
              className="w-full rounded-md border border-white/12 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#EF4444] focus:outline-none"
            />
            {authFeedback && <p className="text-[11px] text-[#F87171]">{authFeedback}</p>}
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-lg bg-[#EF4444] px-3 py-2 text-xs font-bold text-white hover:bg-[#DC2626] disabled:opacity-50 cursor-pointer"
            >
              {authBusy ? 'Verifying...' : 'Unlock'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-scroll flex h-full flex-col overflow-y-auto px-4 py-3 space-y-5">
      {/* Inline error feedback */}
      {adminError && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/15 px-3 py-2 text-[11px] text-[#FECACA]">
          <span>{adminError}</span>
          <button type="button" onClick={onClearAdminError} className="text-[#FCA5A5] hover:text-white cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Optional First-Run Passcode Claim Banner */}
      {needsSetup && (
        <section className="space-y-2 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-3">
          <p className="text-xs font-semibold text-[#FEF08A]">Set an admin passcode</p>
          <p className="text-[11px] text-slate-300 leading-snug">
            No ADMIN_PASSCODE is configured yet. Claim a passcode below (or set ADMIN_PASSCODE in your server environment) before sharing.
          </p>
          <form onSubmit={handleAuthSubmit} className="flex items-center gap-2 pt-1">
            <input
              type="password"
              value={passcode}
              minLength={6}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Min 6 chars"
              className="min-w-0 flex-1 rounded-md border border-white/12 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white focus:border-[#F59E0B] focus:outline-none"
            />
            <button
              type="submit"
              disabled={authBusy}
              className="rounded-md bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#FBBF24] cursor-pointer"
            >
              Claim
            </button>
          </form>
          {authFeedback && <p className="text-[11px] text-[#F87171]">{authFeedback}</p>}
        </section>
      )}

      {/* System Status Summary */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-300">System Status</h3>
          {adminToken && (
            <button
              type="button"
              onClick={onLogoutAdmin}
              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              <LogOut className="h-3 w-3" aria-hidden="true" />
              Lock
            </button>
          )}
        </div>
        <div className="divide-y divide-white/[0.06] rounded-lg border border-white/8 bg-[#11161E] text-xs">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">Server & Socket.IO</span>
            <span className="font-mono-tabular text-slate-200">
              {connected ? 'Connected' : 'Reconnecting'} · {fmtUptime(server.uptimeSeconds)} · {server.connectedClients} clients
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">Chat Rate</span>
            <span className="font-mono-tabular text-slate-200">
              {server.chatMessagesPerMinute}/min · {server.rateLimitedCount} limited
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">YouTube Live</span>
            <span className="font-mono-tabular text-slate-200 capitalize">
              {youtube.state.replace(/_/g, ' ')}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">FFmpeg Stream</span>
            <span className="font-mono-tabular text-slate-200 capitalize">
              {encoder.state} · {encoder.resolution}@{encoder.fps}
            </span>
          </div>
        </div>
      </section>

      {/* Operating Mode Switch */}
      <section className="space-y-2">
        <h3 className="text-xs font-semibold text-slate-300">Operating Mode</h3>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#11161E] p-1 border border-white/8">
          <button
            type="button"
            onClick={() => onSetMode('mock')}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'mock' ? 'bg-[#1F2733] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Mock Mode
          </button>
          <button
            type="button"
            onClick={() => onSetMode('live')}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'live' ? 'bg-[#EF4444] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Live YouTube
          </button>
        </div>
      </section>

      {/* YouTube Live Chat Controls */}
      <section className="space-y-2 border-t border-white/8 pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-300">YouTube Live Chat</h3>
          </div>
          <span className="font-mono-tabular text-[11px] text-slate-400">
            {youtube.authMode === 'oauth'
              ? `OAuth · ${youtube.transport !== 'none' ? youtube.transport : 'ready'}`
              : youtube.authMode === 'api_key'
                ? `API Key · ${youtube.transport !== 'none' ? youtube.transport : 'ready'}`
                : 'offline'}
          </span>
        </div>

        {(youtube.connectedChannelHandle || youtube.connectedChannelTitle) && (
          <p className="rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-2 text-[11px] text-[#A7F3D0]">
            OAuth connected as{' '}
            <span className="font-semibold text-white">
              {youtube.connectedChannelHandle || youtube.connectedChannelTitle}
            </span>
            {youtube.broadcastTitle ? ` · Live: ${youtube.broadcastTitle}` : ''}
          </p>
        )}

        {youtube.lastError && (
          <p className="rounded-md bg-white/[0.04] px-2.5 py-2 text-[11px] text-slate-300 leading-snug break-words">
            {youtube.lastError}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!youtube.credentialsConfigured}
            onClick={async () => {
              const res = await onConnectYouTubeOAuth();
              if (!res.ok && res.error) setAuthFeedback(res.error);
            }}
            className="rounded-lg bg-white/[0.08] px-3 py-2 text-xs font-semibold text-white hover:bg-white/[0.14] disabled:bg-white/[0.04] disabled:text-slate-500 disabled:hover:bg-white/[0.04] disabled:cursor-not-allowed cursor-pointer"
          >
            {youtube.authenticated ? 'Re-Authorize YT' : 'Authorize YT'}
          </button>
          {youtube.state === 'connected_streaming' ||
          youtube.state === 'connected_polling' ||
          youtube.state === 'connecting' ? (
            <button
              type="button"
              onClick={onDisconnectYouTube}
              className="rounded-lg bg-[#EF4444]/20 border border-[#EF4444]/40 px-3 py-2 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/30 cursor-pointer"
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              disabled={!youtube.authenticated && !youtube.apiKeyConfigured}
              onClick={onConnectYouTube}
              className="rounded-lg bg-[#10B981] px-3 py-2 text-xs font-bold text-[#052E16] hover:bg-[#34D399] disabled:bg-white/[0.04] disabled:text-slate-500 disabled:hover:bg-white/[0.04] disabled:cursor-not-allowed cursor-pointer"
            >
              Connect Chat
            </button>
          )}
        </div>
        <p className="text-[10px] text-slate-500 leading-snug">
          OAuth callback URL: <span className="font-mono text-slate-400">{window.location.origin}/auth/callback</span>
        </p>
      </section>

      {/* FFmpeg Stream Encoder Controls */}
      <section className="space-y-2 border-t border-white/8 pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Video className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-300">FFmpeg RTMPS Stream</h3>
          </div>
          <span className="font-mono-tabular text-[11px] text-slate-400">
            {encoder.bitrateKbps > 0 ? `${encoder.bitrateKbps} kbps` : 'idle'}
          </span>
        </div>

        <div className="rounded-md bg-white/[0.04] px-2.5 py-2 text-[11px] text-slate-300 space-y-1">
          <div className="flex justify-between">
            <span className="text-slate-400">FFmpeg binary</span>
            <span>{encoder.ffmpegAvailable ? 'Available' : 'Missing'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Capture source</span>
            <span>
              {encoder.videoSource === 'gamewindow'
                ? 'Direct Game Window'
                : encoder.videoSource === 'testsrc'
                  ? 'Test Signal'
                  : encoder.videoSource}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Stream key (env)</span>
            <span>{encoder.streamKeyConfigured ? 'Configured' : 'Not set'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Frames / Restarts</span>
            <span className="font-mono-tabular">
              {encoder.framesEncoded} / {encoder.restartCount}
            </span>
          </div>
          {encoder.lastError && (
            <p className="pt-1 text-[#FBBF24] leading-snug break-words">{encoder.lastError}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!encoder.ffmpegAvailable || !encoder.streamKeyConfigured || encoder.state === 'streaming'}
            onClick={onStartEncoder}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-bold text-white hover:bg-[#0369A1] disabled:bg-white/[0.04] disabled:text-slate-500 disabled:hover:bg-white/[0.04] disabled:cursor-not-allowed cursor-pointer"
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
            Start Stream
          </button>
          <button
            type="button"
            onClick={onStopEncoder}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
          >
            <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />
            Stop Stream
          </button>
        </div>
      </section>

      {/* Race Flow Controls */}
      <section className="space-y-2 border-t border-white/8 pt-4">
        <h3 className="text-xs font-semibold text-slate-300">Race Control</h3>
        <div className="grid grid-cols-2 gap-2">
          {phase === 'paused' ? (
            <button
              type="button"
              onClick={onResumeRace}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#10B981] px-3 py-2 text-xs font-bold text-[#052E16] hover:bg-[#34D399] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              Resume
            </button>
          ) : phase === 'racing' || phase === 'countdown' ? (
            <button
              type="button"
              onClick={onPauseRace}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#FBBF24] cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartRace}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-2 text-xs font-bold text-white hover:bg-[#DC2626] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              Start Race
            </button>
          )}
          <button
            type="button"
            onClick={onRestartRace}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Restart Race
          </button>
        </div>
        <button
          type="button"
          disabled={phase !== 'racing' && phase !== 'paused'}
          onClick={onFinishRace}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
          Force Finish Current Race
        </button>
      </section>

      {/* Grid & Simulator */}
      <section className="space-y-2 border-t border-white/8 pt-4">
        <h3 className="text-xs font-semibold text-slate-300">Test Grid & Simulator</h3>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onAddBots(2)}
            className="flex items-center justify-center gap-1 rounded-lg bg-white/[0.07] px-2 py-2 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            +2
          </button>
          <button
            type="button"
            onClick={() => onAddBots(4)}
            className="flex items-center justify-center gap-1 rounded-lg bg-white/[0.07] px-2 py-2 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            +4
          </button>
          <button
            type="button"
            onClick={onClearRacers}
            className="flex items-center justify-center gap-1 rounded-lg bg-white/[0.05] px-2 py-2 text-xs font-semibold text-slate-300 hover:bg-[#EF4444]/20 hover:text-[#FCA5A5] cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        </div>
        <label className="block space-y-1 pt-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Mock Chat Speed</span>
            <span className="font-mono-tabular text-slate-200">{simulator.paceMs}ms/msg</span>
          </div>
          <input
            type="range"
            min={140}
            max={1200}
            step={20}
            value={simulator.paceMs}
            onChange={(e) => onSetSimulator(simulator.enabled, Number(e.target.value))}
            className="w-full accent-[#EF4444]"
          />
        </label>
      </section>

      {/* Race Parameters */}
      <section className="space-y-3 border-t border-white/8 pt-4">
        <h3 className="text-xs font-semibold text-slate-300">Track & Rules</h3>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-xs text-slate-300">Allow viewers to join (!join)</span>
          <input
            type="checkbox"
            checked={config.joinEnabled}
            onChange={(e) => onUpdateConfig({ joinEnabled: e.target.checked })}
            className="h-4 w-4 accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Track Length</span>
            <span className="font-mono-tabular text-slate-200">{config.trackLength}m</span>
          </div>
          <input
            type="range"
            min={40}
            max={200}
            step={10}
            value={config.trackLength}
            onChange={(e) => onUpdateConfig({ trackLength: Number(e.target.value) })}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Movement Speed (Avg)</span>
            <span className="font-mono-tabular text-slate-200">
              {config.minMoveDistance.toFixed(1)}–{config.maxMoveDistance.toFixed(1)}m
            </span>
          </div>
          <input
            type="range"
            min={1.5}
            max={10}
            step={0.5}
            value={config.minMoveDistance}
            onChange={(e) => {
              const minMoveDistance = Number(e.target.value);
              onUpdateConfig({ minMoveDistance, maxMoveDistance: minMoveDistance + 3.2 });
            }}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Player Cooldown</span>
            <span className="font-mono-tabular text-slate-200">{config.playerCooldownMs}ms</span>
          </div>
          <input
            type="range"
            min={200}
            max={2500}
            step={50}
            value={config.playerCooldownMs}
            onChange={(e) => onUpdateConfig({ playerCooldownMs: Number(e.target.value) })}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Max Race Duration</span>
            <span className="font-mono-tabular text-slate-200">{config.maxRaceDurationSeconds}s</span>
          </div>
          <input
            type="range"
            min={30}
            max={240}
            step={10}
            value={config.maxRaceDurationSeconds}
            onChange={(e) => onUpdateConfig({ maxRaceDurationSeconds: Number(e.target.value) })}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Random Boost Chance</span>
            <span className="font-mono-tabular text-slate-200">
              {Math.round(config.randomBoostChance * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.02}
            value={config.randomBoostChance}
            onChange={(e) => onUpdateConfig({ randomBoostChance: Number(e.target.value) })}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Next-Round Countdown</span>
            <span className="font-mono-tabular text-slate-200">{config.nextRoundSeconds}s</span>
          </div>
          <input
            type="range"
            min={4}
            max={20}
            step={1}
            value={config.nextRoundSeconds}
            onChange={(e) => onUpdateConfig({ nextRoundSeconds: Number(e.target.value) })}
            className="w-full accent-[#EF4444]"
          />
        </label>

        <label className="flex items-center justify-between pt-1 cursor-pointer">
          <span className="text-xs text-slate-300">Auto-start next round</span>
          <input
            type="checkbox"
            checked={config.autoStartNextRound}
            onChange={(e) => onUpdateConfig({ autoStartNextRound: e.target.checked })}
            className="h-4 w-4 accent-[#EF4444]"
          />
        </label>
      </section>

      <section className="space-y-2 border-t border-white/8 pt-4">
        <h3 className="text-xs font-semibold text-slate-300">Save / Transfer Race Settings</h3>
        <p className="text-[11px] text-slate-400 leading-snug">
          Settings save automatically on the server. Export/Import transfers non-secret track rules and mode.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExportConfig}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-white/[0.07] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.12] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-white/[0.07] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.12] cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import JSON
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
        {configFeedback && <p className="text-[11px] text-[#6EE7B7]">{configFeedback}</p>}
      </section>

      <section className="border-t border-white/8 pt-3">
        <button
          type="button"
          onClick={onClearStats}
          className="w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-400 transition-colors hover:border-[#EF4444]/40 hover:text-[#FCA5A5] cursor-pointer"
        >
          Clear All-Time Leaderboard
        </button>
      </section>
    </div>
  );
}
