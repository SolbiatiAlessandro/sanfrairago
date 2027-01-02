import assert from 'node:assert/strict';
import { deliverNotification } from '../src/notifications.js';

const payload = { event: 'sanfrairago.notification', notificationId: 'synthetic', snippet: 'test only' };
const target = 'https://example.invalid/wake';
for (const code of [200, 204, 302, 400, 503]) {
  const result = await deliverNotification(target, payload, async (url, options) => {
    assert.equal(url, target);
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), payload);
    return new Response(null, { status: code });
  });
  assert.equal(result.status, code < 300 ? 'http_accepted' : 'failed');
  assert.equal(result.httpStatus, code);
  assert.ok(result.attemptedAt > 0);
  assert.equal(Object.hasOwn(result, 'acknowledgedAt'), false);
}
const failed = await deliverNotification(target, payload, async () => { throw new Error('Sensitive endpoint failure'); });
assert.equal(failed.status, 'failed');
assert.equal(failed.httpStatus, null);
assert.ok(!JSON.stringify(failed).includes('Sensitive'));
console.log('Notification transport tests passed: 2xx, redirect, 4xx/5xx, network rejection, no fabricated read ACK.');
