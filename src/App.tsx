import { useEffect, useState } from 'react';
import { MessageSquare, SlidersHorizontal, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import { useRaceSocket } from './hooks/useRaceSocket';
import { PhaserGame } from './game/PhaserGame';
import { BroadcastOverlay } from './components/BroadcastOverlay';
import { ChatPanel } from './components/ChatPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { AdminPanel } from './components/AdminPanel';
import { raceAudio } from './game/audio';

type StudioTab = 'chat' | 'standings' | 'admin';

export default function App() {
  const socket = useRaceSocket();
  const { snapshot, systemStatus, latestEvent } = socket;
  const [activeTab, setActiveTab] = useState<StudioTab>('chat');
  const [muted, setMuted] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const isKiosk =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('kiosk') === '1';

  useEffect(() => {
    const phase = snapshot?.phase ?? 'waiting';
    document.body.dataset.state =
      phase === 'waiting'
        ? 'title'
        : phase === 'paused'
          ? 'paused'
          : phase === 'finished'
            ? 'gameover'
            : 'playing';
  }, [snapshot?.phase]);

  // Honor ?autostart=1 once connected for immediate kiosk/automation startup
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && snapshot && snapshot.phase === 'waiting' && socket.connected) {
      if (snapshot.mode === 'mock') {
        socket.setSimulator(true, 300);
      }
      socket.startRace();
    }
  }, [snapshot?.phase, snapshot?.mode, socket.connected]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    raceAudio.setMuted(next);
    if (!next) raceAudio.unlock();
  };

  const handleStartRace = () => {
    raceAudio.unlock();
    socket.startRace();
  };

  // Dedicated 1080x1920 9:16 portrait capture mode for FFmpeg / OBS
  if (isKiosk) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0E1116] overflow-hidden">
        <div className="relative h-screen max-h-screen aspect-[9/16] max-w-full flex items-center justify-center">
          <PhaserGame snapshot={snapshot} latestEvent={latestEvent} />
          {snapshot && (
            <BroadcastOverlay
              snapshot={snapshot}
              kiosk
              onStartRace={handleStartRace}
              onResumeRace={socket.resumeRace}
              onResetRound={socket.restartRace}
            />
          )}
        </div>
      </div>
    );
  }

  const renderSidebarContent = () => {
    if (!snapshot) {
      return (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-slate-400">
          Connecting to Race Server...
        </div>
      );
    }
    if (activeTab === 'chat') {
      return (
        <ChatPanel
          snapshot={snapshot}
          systemStatus={systemStatus}
          onSendChat={(name, text, livery) => {
            raceAudio.unlock();
            socket.sendChat(name, text, livery);
          }}
          onToggleSimulator={(enabled, paceMs) => {
            raceAudio.unlock();
            socket.setSimulator(enabled, paceMs);
          }}
        />
      );
    }
    if (activeTab === 'standings') {
      return (
        <LeaderboardPanel
          snapshot={snapshot}
          onRemovePlayer={socket.removePlayer}
        />
      );
    }
    return (
      <AdminPanel
        snapshot={snapshot}
        systemStatus={systemStatus}
        connected={socket.connected}
        adminToken={socket.adminToken}
        adminError={socket.adminError}
        onClearAdminError={socket.clearAdminError}
        onClaimAdmin={socket.claimAdmin}
        onLoginAdmin={socket.loginAdmin}
        onLogoutAdmin={socket.logoutAdmin}
        onConnectYouTubeOAuth={socket.connectYouTubeOAuth}
        onStartRace={handleStartRace}
        onPauseRace={socket.pauseRace}
        onResumeRace={socket.resumeRace}
        onRestartRace={socket.restartRace}
        onFinishRace={socket.finishRace}
        onSetMode={socket.setMode}
        onAddBots={socket.addBots}
        onClearRacers={socket.clearRacers}
        onUpdateConfig={socket.updateConfig}
        onSetSimulator={socket.setSimulator}
        onClearStats={socket.clearStats}
        onConnectYouTube={socket.connectYouTube}
        onDisconnectYouTube={socket.disconnectYouTube}
        onStartEncoder={socket.startEncoder}
        onStopEncoder={socket.stopEncoder}
      />
    );
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0E1116] text-[#F4F6F9]">
      {/* Left/Center 9:16 Phaser Game Broadcast Stage */}
      <main className="relative flex flex-1 items-center justify-center p-2 sm:p-4 lg:p-5 overflow-hidden">
        <div className="relative aspect-[9/16] w-full max-w-[calc(100vh-1rem)] sm:max-w-[calc((100vh-2rem)*9/16)] lg:max-w-[calc((100vh-2.5rem)*9/16)] max-h-[960px] flex items-center justify-center">
          <PhaserGame snapshot={snapshot} latestEvent={latestEvent} />
          {snapshot && (
            <BroadcastOverlay
              snapshot={snapshot}
              onStartRace={handleStartRace}
              onResumeRace={socket.resumeRace}
              onResetRound={socket.restartRace}
            />
          )}
        </div>

        {/* Mobile studio drawer toggle */}
        <button
          type="button"
          aria-label="Open chat and race controls"
          onClick={() => setMobileDrawerOpen(true)}
          className="lg:hidden fixed right-4 bottom-16 z-30 flex items-center gap-1.5 rounded-lg bg-[#151A22] px-3 py-2 text-xs font-semibold text-white border border-white/15 shadow-xl cursor-pointer"
        >
          <MessageSquare className="h-4 w-4 text-[#EF4444]" aria-hidden="true" />
          Studio
        </button>
      </main>

      {/* Desktop Docked Studio Sidebar */}
      <aside className="hidden lg:flex w-[420px] shrink-0 flex-col border-l border-white/10 bg-[#151A22]">
        <div className="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-extrabold uppercase tracking-wide leading-none text-white whitespace-nowrap">
              CHAT <span className="text-[#EF4444]">SuperCar</span> RACE
            </h1>
            <p className="mt-1 text-[11px] text-slate-400">
              {socket.connected
                ? `Live Socket.IO · ${snapshot?.mode === 'live' ? 'YouTube Live' : 'Mock Mode'}`
                : 'Reconnecting to server...'}
            </p>
          </div>
          <button
            type="button"
            aria-label={muted ? 'Unmute race audio' : 'Mute race audio'}
            onClick={toggleMute}
            className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.06] text-slate-200 transition-colors hover:bg-white/[0.12] shrink-0 cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>

        {/* Segmented Workspace Tabs */}
        <div role="tablist" aria-label="Studio panels" className="grid grid-cols-3 gap-1 border-b border-white/8 bg-[#11161E] p-1.5">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => setActiveTab('chat')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'chat' ? 'bg-[#1F2733] text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'standings'}
            onClick={() => setActiveTab('standings')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'standings' ? 'bg-[#1F2733] text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            Standings
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'admin'}
            onClick={() => setActiveTab('admin')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'admin' ? 'bg-[#1F2733] text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Admin
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          {renderSidebarContent()}
        </div>
      </aside>

      {/* Mobile Slide-Over Studio Drawer */}
      {mobileDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex flex-col bg-[#151A22]">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wide text-white">
              CHAT <span className="text-[#EF4444]">SuperCar</span> RACE
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={muted ? 'Unmute race audio' : 'Mute race audio'}
                onClick={toggleMute}
                className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 cursor-pointer"
              >
                {muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
              </button>
              <button
                type="button"
                aria-label="Close studio panel"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div role="tablist" aria-label="Mobile studio panels" className="grid grid-cols-3 gap-1 border-b border-white/8 bg-[#11161E] p-1.5">
            {(['chat', 'standings', 'admin'] as StudioTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                onClick={() => setActiveTab(tab)}
                className={`rounded-md py-2 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  activeTab === tab ? 'bg-[#1F2733] text-white' : 'text-slate-400'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            {renderSidebarContent()}
          </div>
        </div>
      )}
    </div>
  );
}
