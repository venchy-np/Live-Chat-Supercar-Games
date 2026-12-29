import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveBroadcastsParams,
  extractChannelHandle,
  extractVideoId,
  normalizeChannelId,
  sanitizeSecretText,
} from './youtubeChat';

test('extractVideoId handles bare IDs and YouTube watch/live/youtu.be URLs', () => {
  assert.equal(extractVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://youtube.com/live/AbCdEfGhI12?feature=share'), 'AbCdEfGhI12');
  assert.equal(extractVideoId('https://youtu.be/XyZ12345678'), 'XyZ12345678');
  assert.equal(extractVideoId('not-a-valid-id'), null);
  assert.equal(extractVideoId(''), null);
});

test('normalizeChannelId validates UC channel IDs and channel URLs', () => {
  const validId = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  assert.equal(normalizeChannelId(validId), validId);
  assert.equal(normalizeChannelId(`https://www.youtube.com/channel/${validId}`), validId);
  assert.equal(normalizeChannelId('https://www.youtube.com/@somehandle'), null);
  assert.equal(normalizeChannelId('invalid'), null);
});

test('extractChannelHandle parses @handles and youtube.com/@handle URLs', () => {
  assert.equal(extractChannelHandle('@ChatSuperCarRace'), 'ChatSuperCarRace');
  assert.equal(extractChannelHandle('https://www.youtube.com/@race_live.24'), 'race_live.24');
  assert.equal(extractChannelHandle('https://youtube.com/@mychannel/live'), 'mychannel');
  assert.equal(extractChannelHandle('UC_x5XG1OV2P6uZZ5FSM9Ttw'), null);
  assert.equal(extractChannelHandle('no-at-sign'), null);
});

test('buildLiveBroadcastsParams omits mine when broadcastStatus is set', () => {
  for (const status of ['active', 'upcoming', 'all'] as const) {
    const params = buildLiveBroadcastsParams(status);
    assert.equal(params.get('broadcastStatus'), status);
    assert.equal(params.get('part'), 'snippet,status');
    assert.equal(params.has('mine'), false);
  }
});

test('sanitizeSecretText strips query keys and raw secret values', () => {
  const raw = 'GET https://api.example.com?part=snippet&key=AIzaSySecretKey12345 failed with mySuperSecretToken';
  const cleaned = sanitizeSecretText(raw, ['AIzaSySecretKey12345', 'mySuperSecretToken']);
  assert.equal(cleaned.includes('AIzaSySecretKey12345'), false);
  assert.equal(cleaned.includes('mySuperSecretToken'), false);
  assert.equal(cleaned.includes('[REDACTED]'), true);
});
