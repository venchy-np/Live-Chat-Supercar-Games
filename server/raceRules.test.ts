import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRaceResultToStats,
  calculateMoveDelta,
  checkTrackObjectCollisions,
  chooseLivery,
  clampConfigPatch,
  computeRanks,
  findNextOpenLane,
  formatDuration,
  generateTrackObjects,
  isOnCooldown,
  normalizePlayerId,
  parseChatInput,
  sortLeaderboard,
} from './raceRules';
import { ActiveRacer, DEFAULT_RACE_CONFIG, TrackObject } from '../shared/types';

function makeRacer(overrides: Partial<ActiveRacer> = {}): ActiveRacer {
  return {
    id: 'alice',
    name: 'Alice',
    lane: 0,
    livery: 'rosso',
    position: 0,
    rank: 1,
    previousRank: 1,
    finished: false,
    finishTimeMs: null,
    finishOrder: null,
    lastMoveAt: 1000,
    cooldownUntil: 0,
    boostTimerMs: 0,
    stumbleTimerMs: 0,
    moveCount: 0,
    boostsHit: 0,
    obstaclesHit: 0,
    lastDelta: 0,
    lastMessageText: '',
    lastMessageAt: 1000,
    eliminated: false,
    isBot: false,
    ...overrides,
  };
}

test('parseChatInput handles commands and normal messages', () => {
  assert.deepEqual(parseChatInput('!join'), { kind: 'join' });
  assert.deepEqual(parseChatInput('  !JOIN   gulf '), { kind: 'join', requestedLivery: 'gulf' });
  assert.deepEqual(parseChatInput('!top'), { kind: 'top' });
  assert.deepEqual(parseChatInput('!stats'), { kind: 'stats' });
  assert.deepEqual(parseChatInput('!help'), { kind: 'help' });
  assert.deepEqual(parseChatInput('LETS GOOO!'), { kind: 'message', text: 'LETS GOOO!' });
  assert.deepEqual(parseChatInput('!join unknowncolor'), { kind: 'join' });
});

test('normalizePlayerId creates clean stable IDs', () => {
  assert.equal(normalizePlayerId('Turbo Kai!'), 'turbo_kai_');
  assert.equal(normalizePlayerId('   '), 'viewer');
});

test('cooldown enforcement blocks spam and allows after window', () => {
  const r = makeRacer({ cooldownUntil: 2000 });
  assert.deepEqual(isOnCooldown(r, 1500), { blocked: true, remainingMs: 500 });
  assert.deepEqual(isOnCooldown(r, 2000), { blocked: false, remainingMs: 0 });
  assert.deepEqual(isOnCooldown(r, 2500), { blocked: false, remainingMs: 0 });
});

test('calculateMoveDelta respects bounds, stumble factor, and random boost', () => {
  const racer = makeRacer();
  // rng sequence: base=0.5, no boost (0.9 >= 0.16)
  let calls = 0;
  const noBoostRng = () => [0.5, 0.9][calls++ % 2];
  const normal = calculateMoveDelta(DEFAULT_RACE_CONFIG, racer, noBoostRng);
  assert.equal(normal.randomBoosted, false);
  assert.equal(normal.delta, 4.8); // midpoint of 3.2..6.4

  // rng sequence: base=0.5, boost (0.05 < 0.16), bonus=0.5 (6.5)
  calls = 0;
  const boostRng = () => [0.5, 0.05, 0.5][calls++ % 3];
  const boosted = calculateMoveDelta(DEFAULT_RACE_CONFIG, racer, boostRng);
  assert.equal(boosted.randomBoosted, true);
  assert.equal(boosted.delta, 11.3);

  const stumbling = makeRacer({ stumbleTimerMs: 800 });
  calls = 0;
  const slow = calculateMoveDelta(DEFAULT_RACE_CONFIG, stumbling, noBoostRng);
  assert.ok(slow.delta < normal.delta);
});

test('track objects trigger only once per racer in their own lane', () => {
  const racer = makeRacer({ id: 'p1', lane: 1 });
  const objects: TrackObject[] = [
    { id: 'b1', lane: 1, position: 25, type: 'boost', kind: 'turbo', triggeredBy: [] },
    { id: 'o1', lane: 0, position: 25, type: 'obstacle', kind: 'barrier', triggeredBy: [] },
  ];
  const hit = checkTrackObjectCollisions(racer, 20, 27, objects);
  assert.equal(hit.hitBoost, true);
  assert.equal(hit.hitObstacle, null);
  assert.equal(hit.triggeredObjects.length, 1);

  objects[0].triggeredBy.push('p1');
  const second = checkTrackObjectCollisions(racer, 20, 27, objects);
  assert.equal(second.triggeredObjects.length, 0);
});

test('generateTrackObjects keeps start and finish clear and respects spacing', () => {
  const objects = generateTrackObjects(6, DEFAULT_RACE_CONFIG, () => 0.5);
  assert.ok(objects.length > 0);
  for (const obj of objects) {
    assert.ok(obj.position >= 15);
    assert.ok(obj.position <= 89);
  }
});

test('lane assignment, livery picking, and rank sorting work accurately', () => {
  const racers = [
    makeRacer({ id: 'a', lane: 0, position: 30, lastMoveAt: 100 }),
    makeRacer({ id: 'b', lane: 2, position: 55, lastMoveAt: 200 }),
    makeRacer({ id: 'c', lane: 1, position: 20, finished: true, finishOrder: 1, finishTimeMs: 12000 }),
  ];
  assert.equal(findNextOpenLane(racers, 4), 3);
  assert.equal(chooseLivery(new Set(['rosso']), undefined, 0), 'papaya');
  assert.equal(chooseLivery(new Set(['rosso']), 'gold', 0), 'gold');

  const ranked = computeRanks(racers);
  assert.deepEqual(
    ranked.map((r) => [r.id, r.rank]),
    [
      ['c', 1],
      ['b', 2],
      ['a', 3],
    ]
  );
});

test('applyRaceResultToStats and sortLeaderboard track wins, streaks, and records', () => {
  const r1 = makeRacer({
    id: 'p1',
    name: 'Nova',
    rank: 1,
    finished: true,
    finishTimeMs: 14500,
    moveCount: 18,
    boostsHit: 3,
    obstaclesHit: 1,
  });
  const first = applyRaceResultToStats(undefined, r1, 1000);
  assert.equal(first.wins, 1);
  assert.equal(first.podiums, 1);
  assert.equal(first.currentStreak, 1);
  assert.equal(first.bestFinishTimeMs, 14500);

  const r1Better = { ...r1, finishTimeMs: 12100 };
  const second = applyRaceResultToStats(first, r1Better, 2000);
  assert.equal(second.wins, 2);
  assert.equal(second.currentStreak, 2);
  assert.equal(second.longestStreak, 2);
  assert.equal(second.bestFinishTimeMs, 12100);
  assert.equal(second.totalMessages, 36);

  const r2 = makeRacer({ id: 'p2', name: 'Rex', rank: 2, finished: false, finishTimeMs: null });
  const r2Stats = applyRaceResultToStats(undefined, r2, 2000);
  const sorted = sortLeaderboard([r2Stats, second]);
  assert.equal(sorted[0].id, 'p1');
});

test('formatDuration and clampConfigPatch stay safe and bounded', () => {
  assert.equal(formatDuration(null), '--');
  assert.equal(formatDuration(14230), '14.23s');
  assert.equal(formatDuration(72500), '1:12.5');

  const clamped = clampConfigPatch(
    { trackLength: 9999, playerCooldownMs: 10, randomBoostChance: 5 },
    DEFAULT_RACE_CONFIG
  );
  assert.equal(clamped.trackLength, 300);
  assert.equal(clamped.playerCooldownMs, 150);
  assert.equal(clamped.randomBoostChance, 0.75);
});
