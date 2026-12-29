import test from 'node:test';
import assert from 'node:assert/strict';
import { RaceManager } from './raceManager';
import { RaceEvent } from '../shared/types';

test('RaceManager full lifecycle: join -> countdown -> racing -> finish -> auto reset', () => {
  let fakeNow = 10000;
  const events: RaceEvent[] = [];
  const manager = new RaceManager({
    seedInitialGrid: 0,
    persistStats: false,
    now: () => fakeNow,
    rng: () => 0.5,
    onEvent: (e) => events.push(e),
  });

  manager.updateConfig({
    trackLength: 40,
    minMoveDistance: 15,
    maxMoveDistance: 15,
    playerCooldownMs: 200,
    countdownSeconds: 3,
    nextRoundSeconds: 5,
    randomBoostChance: 0,
    obstacleDensity: 0,
    boostPadDensity: 0,
  });

  // Join two players via chat commands
  manager.handleChatMessage('Alice', '!join rosso');
  manager.handleChatMessage('Bob', '!join gulf');
  assert.equal(manager.getRacers().length, 2);
  assert.equal(manager.getPhase(), 'waiting');

  // Start countdown
  assert.equal(manager.startRace(), true);
  assert.equal(manager.getPhase(), 'countdown');

  const tickMs = (totalMs: number) => {
    let rem = totalMs;
    while (rem > 0) {
      const step = Math.min(200, rem);
      fakeNow += step;
      manager.tick(step);
      rem -= step;
    }
  };

  // Tick through 3s countdown
  tickMs(3200);
  assert.equal(manager.getPhase(), 'racing');

  // Alice sends messages to race to 40m (clamped range 15..15.5 -> 15.25 midpoint)
  manager.handleChatMessage('Alice', 'go!');
  assert.equal(manager.getSnapshot().racers.find((r) => r.name === 'Alice')?.position, 15.25);

  // Spam within cooldown is ignored
  manager.handleChatMessage('Alice', 'spam!');
  assert.equal(manager.getSnapshot().racers.find((r) => r.name === 'Alice')?.position, 15.25);

  // Wait past cooldown, Bob pushes, Alice wins!
  tickMs(250);
  manager.handleChatMessage('Bob', 'fast!');
  manager.handleChatMessage('Alice', 'push!');
  tickMs(250);
  manager.handleChatMessage('Alice', 'win!');

  assert.equal(manager.getPhase(), 'finished');
  const snap = manager.getSnapshot();
  assert.equal(snap.lastResults[0].name, 'Alice');
  assert.equal(snap.leaderboard[0].name, 'Alice');
  assert.equal(snap.leaderboard[0].wins, 1);

  // Auto next-round countdown triggers Round 2 automatically
  tickMs(5200);
  assert.equal(manager.getPhase(), 'countdown');
  assert.equal(manager.getSnapshot().roundNumber, 2);
  assert.equal(manager.getSnapshot().racers[0].position, 0);

  // Confirm winner event emitted
  assert.ok(events.some((e) => e.type === 'race:finished'));
  manager.dispose();
});

test('RaceManager handles !top, !stats, !help, and inactive player reactivation', () => {
  let fakeNow = 50000;
  const manager = new RaceManager({
    seedInitialGrid: 2,
    persistStats: false,
    now: () => fakeNow,
  });

  const tickMs = (totalMs: number) => {
    let rem = totalMs;
    while (rem > 0) {
      const step = Math.min(200, rem);
      fakeNow += step;
      manager.tick(step);
      rem -= step;
    }
  };

  manager.handleChatMessage('ViewerOne', '!help');
  manager.handleChatMessage('ViewerOne', '!top');
  manager.handleChatMessage('ViewerOne', '!stats');
  const chat = manager.getSnapshot().recentChat;
  assert.ok(chat.some((m) => m.text.includes('Commands: !join')));
  assert.ok(chat.some((m) => m.text.includes('No completed races')));
  assert.ok(chat.some((m) => m.text.includes('No finished races recorded yet')));

  // Reset allows all players including previously inactive ones
  manager.startRace();
  tickMs(3200);
  assert.equal(manager.getPhase(), 'racing');

  fakeNow += 50000;
  manager.tick(100);
  assert.ok(manager.getRacers().every((r) => r.eliminated === true));

  manager.resetRound(true);
  assert.ok(manager.getRacers().every((r) => r.eliminated === false));
  manager.dispose();
});

test('RaceManager pause/resume, join lock, YouTube channelId identity, and duration timeout', () => {
  let fakeNow = 100000;
  const manager = new RaceManager({
    seedInitialGrid: 0,
    persistStats: false,
    now: () => fakeNow,
    rng: () => 0.5,
  });

  const tickMs = (totalMs: number) => {
    let rem = totalMs;
    while (rem > 0) {
      const step = Math.min(200, rem);
      fakeNow += step;
      manager.tick(step);
      rem -= step;
    }
  };

  // Switch to LIVE mode and join by YouTube channelId
  manager.setMode('live');
  assert.equal(manager.getMode(), 'live');
  manager.handleChatMessage('OriginalName', '!join', undefined, false, {
    channelId: 'UC_CHANNEL_123',
    source: 'youtube',
  });
  // Rename same channelId -> must NOT create a duplicate racer!
  manager.handleChatMessage('RenamedViewer', 'hello', undefined, false, {
    channelId: 'UC_CHANNEL_123',
    source: 'youtube',
  });
  assert.equal(manager.getRacers().length, 1);
  assert.equal(manager.getRacers()[0].channelId, 'UC_CHANNEL_123');

  // Lock joining -> new viewer blocked
  manager.updateConfig({ joinEnabled: false, maxRaceDurationSeconds: 20 });
  manager.handleChatMessage('BlockedViewer', '!join', undefined, false, {
    channelId: 'UC_BLOCKED',
    source: 'youtube',
  });
  assert.equal(manager.getRacers().length, 1);

  // Start -> Countdown -> Racing -> Pause freezes elapsed -> Resume -> Timeout finishes race
  manager.startRace();
  tickMs(3200);
  assert.equal(manager.getPhase(), 'racing');

  tickMs(2000);
  assert.equal(manager.pauseRace(), true);
  assert.equal(manager.getPhase(), 'paused');
  const elapsedBefore = manager.getSnapshot().raceElapsedMs;
  tickMs(5000);
  assert.equal(manager.getSnapshot().raceElapsedMs, elapsedBefore);

  assert.equal(manager.resumeRace(), true);
  assert.equal(manager.getPhase(), 'racing');

  // Advance past maxRaceDurationSeconds (20s)
  tickMs(19000);
  assert.equal(manager.getPhase(), 'finished');
  assert.equal(manager.getSnapshot().lastResults[0].playerId, 'yt_UC_CHANNEL_123');
  manager.dispose();
});

test('RaceManager strips preset bots when switching to LIVE mode while preserving real viewers', () => {
  const manager = new RaceManager({
    seedInitialGrid: 4,
    persistStats: false,
  });
  assert.equal(manager.getRacers().length, 4);
  manager.handleChatMessage('@RealViewer', '!join', undefined, false, {
    channelId: 'UC_REAL_1',
    source: 'youtube',
  });
  assert.equal(manager.getRacers().length, 5);

  manager.setMode('live');
  assert.equal(manager.getRacers().length, 1);
  assert.equal(manager.getRacers()[0].name, '@RealViewer');
  manager.dispose();
});
