import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOcrClock, waitForOcrWork } from '../ocr-clock.mjs';
import { reserveOcrQuota } from '../ocr-quota.mjs';

test('different PC wall clocks share server time and concurrent requests share one sync', async () => {
  const server = Date.parse('2026-12-06T02:00:00Z');
  let elapsed = 100, reads = 0;
  const fast = createOcrClock(async () => { reads++; return server; }, { monotonic: () => elapsed });
  const slow = createOcrClock(async () => server, { monotonic: () => elapsed + 86400000 });
  await Promise.all([fast.sync(), fast.sync(), slow.sync()]);
  assert.equal(reads, 1);
  let first = reserveOcrQuota(undefined, fast.now());
  elapsed += 2000;
  const second = reserveOcrQuota(first.state, slow.now());
  assert.equal(second.state.updatedAt, server + 2000);
  assert.equal(fast.now(), slow.now());
});

test('expired server clock refresh fails closed, then recovers without retaining bad time', async () => {
  let elapsed = 0, online = true;
  const server = Date.parse('2026-12-06T02:00:00Z');
  const clock = createOcrClock(async () => { if (!online) throw Error('offline'); return server + elapsed; }, { monotonic: () => elapsed });
  await clock.sync();
  elapsed = 300001; online = false;
  await assert.rejects(clock.sync(), /offline/);
  online = true; await clock.sync();
  assert.equal(clock.now(), server + elapsed);
  await assert.rejects(createOcrClock(async () => null).sync());
});

test('offline writes cannot leave a clock sync or cancelled OCR waiting forever', async () => {
  let online = false;
  const clock = createOcrClock(() => online ? Date.parse('2026-12-06T02:00:00Z') : new Promise(() => {}), { timeoutMs: 10 });
  await assert.rejects(clock.sync(), /지연/);
  online = true;
  await clock.sync();
  const request = new AbortController();
  const work = waitForOcrWork(() => new Promise(() => {}), request.signal);
  request.abort(new DOMException('Cancelled', 'AbortError'));
  await assert.rejects(work, { name: 'AbortError' });
});
