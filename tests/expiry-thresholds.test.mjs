import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyExpiry, DEFAULT_EXPIRY_THRESHOLDS, expiryLimits, readExpiryThresholds
} from '../expiry-thresholds.mjs';

const days = amount => ({ amount, unit: 'days' });
const weeks = amount => ({ amount, unit: 'weeks' });
const months = amount => ({ amount, unit: 'months' });
const thresholds = (danger, warn, ok) => ({ danger, warn, ok });

test('preserves existing defaults for teams without saved settings', () => {
  assert.deepEqual(DEFAULT_EXPIRY_THRESHOLDS, thresholds(days(7), months(1), months(6)));
  for (const raw of [null, undefined, {}, { danger: days(3) }]) {
    assert.equal(readExpiryThresholds(raw), DEFAULT_EXPIRY_THRESHOLDS);
  }
  assert.deepEqual(expiryLimits(new Date('2026-12-04')), { danger: 7, warn: 31, ok: 182 });
});

test('calendar cutoffs clamp to the last valid day, including leap years', () => {
  assert.deepEqual(expiryLimits(new Date('2024-01-31')), { danger: 7, warn: 29, ok: 182 });
  assert.deepEqual(expiryLimits(new Date('2025-01-31')), { danger: 7, warn: 28, ok: 181 });
  assert.deepEqual(expiryLimits(new Date('2026-08-31')), { danger: 7, warn: 30, ok: 181 });
});

test('classifies each team with its saved units and includes the endpoints', () => {
  const today = new Date('2024-01-31');
  const dispensing = thresholds(days(3), weeks(2), months(2));
  const overTheCounter = thresholds(weeks(2), months(1), weeks(8));
  const q1 = expiryLimits(today, dispensing);
  const q2 = expiryLimits(today, overTheCounter);
  assert.deepEqual(q1, { danger: 3, warn: 14, ok: 60 });
  assert.deepEqual(q2, { danger: 14, warn: 29, ok: 56 });
  assert.deepEqual(
    [-1, 0, 3, 4, 14, 15, 60, 61, Infinity].map(daysLeft => classifyExpiry(daysLeft, q1)),
    ['expired', 'danger', 'danger', 'warn', 'warn', 'ok', 'ok', 'later', 'unknown']
  );
  assert.equal(classifyExpiry(8, q1), 'warn');
  assert.equal(classifyExpiry(8, q2), 'danger');
  assert.equal(classifyExpiry(27, q1), 'ok');
  assert.equal(classifyExpiry(27, q2), 'warn');
});

test('validates mixed units across leap years and variable month lengths', () => {
  const shortEnough = thresholds(days(88), months(3), days(93));
  assert.deepEqual(readExpiryThresholds(shortEnough), shortEnough);
  assert.equal(readExpiryThresholds(thresholds(days(89), months(3), days(93))), DEFAULT_EXPIRY_THRESHOLDS);
  assert.equal(readExpiryThresholds(thresholds(days(88), months(3), days(92))), DEFAULT_EXPIRY_THRESHOLDS);
  assert.equal(readExpiryThresholds(thresholds(weeks(4), months(1), months(6))), DEFAULT_EXPIRY_THRESHOLDS);
});

test('rejects unsupported, noninteger, out-of-range and overlapping settings', () => {
  for (const raw of [
    thresholds(days(0), weeks(4), months(6)),
    thresholds(days(-1), weeks(4), months(6)),
    thresholds(days('7'), weeks(4), months(6)),
    thresholds(days(NaN), weeks(4), months(6)),
    thresholds(days(2.5), weeks(4), months(6)),
    thresholds({ amount: 1, unit: 'years' }, weeks(4), months(6)),
    thresholds(weeks(1), days(7), months(6)),
    thresholds(months(2), months(1), months(6)),
    thresholds(days(7), days(3651), months(120)),
    thresholds(days(7), weeks(521), months(120)),
    thresholds(days(7), months(1), months(121)),
  ]) {
    assert.equal(readExpiryThresholds(raw), DEFAULT_EXPIRY_THRESHOLDS);
  }
});

test('returns independent canonical settings without unrelated fields', () => {
  const stored = {
    danger: { ...days(10), timestamp: 0 },
    warn: weeks(5),
    ok: months(9),
    other: 'ignored'
  };
  const settings = readExpiryThresholds(stored);
  assert.deepEqual(settings, thresholds(days(10), weeks(5), months(9)));
  assert.notEqual(settings.danger, stored.danger);
  stored.danger.amount = 12;
  assert.equal(settings.danger.amount, 10);
});
