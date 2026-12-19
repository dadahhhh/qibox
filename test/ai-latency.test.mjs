import test from 'node:test';
import assert from 'node:assert/strict';
import { AIAssistant } from '../server/ai-service.mjs';
import { compactGroupReply } from '../server/ai-reply-wire.mjs';
import { groupRealtimeDelayMs } from '../server/ai-group.mjs';
import { handshakeFailure, inspectGatewayError, replyBackoffMs } from '../server/ai-latency.mjs';

test('only explicit TLS rejection shortens the first backoff', async () => {
  const payload = { error: { type: 'server_error', code: 'internal_server_error',
    message: 'Post "https://chatgpt.com/example": utls: TLS handshake: EOF' } };
  const err = await inspectGatewayError(Response.json(payload, { status: 500 }));
  assert.equal(replyBackoffMs(err, 1), 8000);
  assert.equal(replyBackoffMs(err, 2), 60000);
  assert.equal(replyBackoffMs({ code: 'ai_model_retry' }, 1), 30000);
  assert.equal(handshakeFailure({ ...payload, choices: [] }), null);
  assert.equal(handshakeFailure({ error: { ...payload.error, message: 'EOF' } }), null);
  assert.equal(await inspectGatewayError(new Response('x'.repeat(8193))), null);
  assert.equal(groupRealtimeDelayMs({ realtimeMode: 'proactive' }), 5000);
  assert.equal(groupRealtimeDelayMs({ realtimeMode: 'normal' }), 60000);
});
test('selected conversations survive index failure and a full learning batch', async () => {
  const ids = Array.from({ length: 1015 }, (_, i) => String(i));
  const ctx = { data: { account: 'a', targets: ['800','993'], profiles: ids.map(contact => ({ contact })) },
    profiles: () => [], watchedTargets: () => ids, cursors: new Map(), activeRuns: new Set(),
    bridge: {}, sessionSeen: new Map(), sessionToken: r => r.at, now: Date.now };
  const batch = () => AIAssistant.prototype.watchBatch.call(ctx);
  const seen = new Set();
  for (let i = 0; i < 203; i++) {
    const rows = await batch();
    assert.deepEqual(rows.slice(0, 2), ctx.data.targets);
    rows.forEach(id => seen.add(id));
  }
  assert.equal(seen.size, ids.length);
  ctx.bridge.sessions = () => ({ sessions: ids.map(id => ({ id, at: Number(id) })) });
  ids.slice(0,26).forEach(id => ctx.cursors.set(id, { pending: true }));
  const rows = await batch();
  assert.deepEqual(rows.slice(0,2).sort(), ctx.data.targets);
  assert.equal(rows.length, 24);
});
test('group table round-trips identities, quotes, order and pending state', () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({ id: String(i), direction: 'other',
    speaker: { id: i % 4, role: 'other' }, sender: i % 4, timestamp: i, sourceDate: '2026-12-19',
    pending: i > 35, aiGenerated: false, text: 'hello', ...(i ? { quote: { id: String(i-1) } } : {}) }));
  const input = { kind:'group', mode:'reply', sourceIndexVersion:2, messages };
  const result = compactGroupReply(input);
  assert.ok(JSON.stringify(result).length < JSON.stringify(input).length);
  const keys = result.messageEncoding.columns.slice(0,-1);
  assert.deepEqual(result.messages.map(row => ({ ...Object.fromEntries(keys.map((k,i) => [k,row[i]])), ...row.at(-1) })), messages);
});
