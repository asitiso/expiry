import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyRows, weeklySchedule } from '../weekly.mjs';
import * as reminders from '../weekly.mjs';

test('accepts up to five distinct minute times and migrates the saved daily count', () => {
  assert.deepEqual(reminders.normalizeAlertTimes(['18:40', '08:15', '12:05']), ['08:15', '12:05', '18:40']);
  assert.deepEqual(reminders.normalizeAlertTimes(3), ['09:00', '11:00', '13:00']);
  for (const invalid of [[], ['09:00', '09:00'], ['24:00'], ['9:00'], ['10:60'], ['01:00','02:00','03:00','04:00','05:00','06:00']]) {
    assert.equal(reminders.normalizeAlertTimes(invalid), null);
  }
});

test('custom Thursday time starts the report at the selected Korea minute', () => {
  const due = Date.parse('2026-12-03T07:35:00Z'); // 16:35 KST
  assert.equal(weeklySchedule(due - 1, '16:35').date, '2026-11-26');
  const schedule = weeklySchedule(due, '16:35');
  assert.equal(schedule.date, '2026-12-03');
  assert.equal(schedule.dueAt, due);
  assert.equal(schedule.nextAt, Date.parse('2026-12-10T07:35:00Z'));
  assert.equal(weeklySchedule(Date.parse('2026-12-06T14:59:59Z'), '16:35').canCatchUp, true);
  assert.equal(weeklySchedule(Date.parse('2026-12-06T15:00:00Z'), '16:35').canCatchUp, false);
});

test('custom times schedule each alarm and preserve delivered times through edits and restart', () => {
  const times = ['08:15', '12:05', '18:40'];
  const first = Date.parse('2026-12-02T23:15:00Z');
  const schedule = weeklySchedule(first, times[0]);
  assert.deepEqual(reminders.weeklyAlert(first, schedule, times), { slot: 0, nextAt: Date.parse('2026-12-03T03:05:00Z') });
  const delivered = reminders.weeklyDelivery(schedule.date, times, 0);
  assert.equal(reminders.weeklyAlert(first, schedule, times, delivered).slot, null);
  const second = Date.parse('2026-12-03T03:05:00Z');
  assert.deepEqual(reminders.weeklyAlert(second, schedule, times, delivered), { slot: 1, nextAt: Date.parse('2026-12-03T09:40:00Z') });
  const afterSecond = reminders.weeklyDelivery(schedule.date, times, 1, delivered);
  const reordered = ['07:00', '12:05', '18:40'];
  assert.equal(reminders.weeklyAlert(second, weeklySchedule(second, reordered[0]), reordered, afterSecond).slot, null);
  assert.equal(reminders.weeklyAlert(second, schedule, times, JSON.parse(JSON.stringify(afterSecond))).slot, null);
  assert.equal(reminders.weeklyAlert(second, schedule, ['08:15','11:00','18:40'], {date:schedule.date,slot:1}).slot, null);
});

test('midnight and late-night Thursday alarms remain on Thursday', () => {
  const first = Date.parse('2026-12-02T15:00:00Z');
  const late = Date.parse('2026-12-03T14:59:00Z');
  const times = ['00:00', '23:59'];
  const schedule = weeklySchedule(first, times[0]);
  assert.equal(schedule.date, '2026-12-03');
  assert.deepEqual(reminders.weeklyAlert(first, schedule, times), {slot:0,nextAt:late});
  assert.equal(reminders.weeklyAlert(late, schedule, times, {date:schedule.date, deliveredTimes:['00:00']}).slot,1);
  const friday = Date.parse('2026-12-03T15:00:00Z');
  assert.equal(reminders.weeklyAlert(friday, schedule, times, {date:schedule.date, deliveredTimes:['00:00']}).slot,null);
});

test('spaced Thursday alerts skip missed slots and suppress duplicates after restart', () => {
  const now = Date.parse('2026-12-03T04:15:00Z'); // Thursday 13:15 KST
  const schedule = weeklySchedule(now);
  assert.deepEqual(reminders.weeklyAlert(now, schedule, 4), { slot: 2, nextAt: Date.parse('2026-12-03T06:00:00Z') });
  assert.deepEqual(reminders.weeklyAlert(now, schedule, 4, { date: '2026-12-03', slot: 2 }), { slot: null, nextAt: Date.parse('2026-12-03T06:00:00Z') });
  assert.equal(reminders.weeklyAlert(now, schedule, 1, '2026-12-03').slot, null);
});

test('a missed Thursday can catch up once through Sunday, then waits until Thursday', () => {
  const friday = Date.parse('2026-12-04T02:00:00Z');
  const sundayEnd = Date.parse('2026-12-06T15:00:00Z');
  const schedule = weeklySchedule(friday);
  assert.deepEqual(reminders.weeklyAlert(friday, schedule, 3), { slot: 0, nextAt: schedule.nextAt });
  assert.equal(reminders.weeklyAlert(friday, schedule, 3, { date: schedule.date, slot: 0 }).slot, null);
  assert.equal(reminders.weeklyAlert(sundayEnd, weeklySchedule(sundayEnd), 3).slot, null);
});

test('Thursday report activates at 09:00 Korea time and catches up within the week', () => {
  assert.equal(weeklySchedule(Date.parse('2026-12-03T00:00:00Z') - 1).date, '2026-11-26');
  const schedule = weeklySchedule(Date.parse('2026-12-03T00:00:00Z'));
  assert.deepEqual(schedule, {date:'2026-12-03',previousDate:'2026-11-26',dueAt:Date.parse('2026-12-03T00:00:00Z'),nextAt:Date.parse('2026-12-10T00:00:00Z'),canCatchUp:true});
  assert.equal(weeklySchedule(Date.parse('2026-12-06T14:59:59Z')).canCatchUp, true);
  assert.equal(weeklySchedule(Date.parse('2026-12-06T15:00:00Z')).canCatchUp, false);
});
test('lists all current stock through six calendar months and carries this week’s newly expired records', () => {
  const schedule = weeklySchedule(Date.parse('2026-12-04T03:00:00Z'));
  const old = '2026-05-01T02:00:00.000Z';
  const rows = [
    {id:'old-expired', exp:'2026-11-25', addedAt:old},
    {id:'expired-last-week', exp:'2026-11-29', addedAt:old},
    {id:'today', exp:'2026-12-03', addedAt:old},
    {id:'added-this-week', exp:'2027-03-12', addedAt:'2026-12-01T02:00:00Z'},
    {id:'boundary', exp:'2027-06-03', addedAt:old},
    {id:'outside', exp:'2027-06-04', addedAt:old}
  ].map(drug => ({drug}));
  assert.deepEqual(weeklyRows([{team:'Q1',entries:rows}],schedule).map(({drug,label})=>[drug.id,label]), [
    ['expired-last-week','지난주 만료'],['today','지난주 알림'],['added-this-week',''],['boundary','']
  ]);
  const last = new Set(['Q1:added-this-week']);
  assert.equal(weeklyRows([{team:'Q1',entries:rows}],schedule,last).find(row => row.drug.id === 'added-this-week').label,'지난주 알림');
});
test('uses calendar month ends rather than a fixed number of days', () => {
  const schedule = weeklySchedule(Date.parse('2026-12-31T00:00:00Z'));
  const entries = ['2027-06-30','2027-07-01','2027-06-31'].map((exp,id)=>({drug:{exp,id}}));
  assert.deepEqual(weeklyRows([{team:'Q2',entries}],schedule).map(row=>row.drug.exp), ['2027-06-30']);
});
