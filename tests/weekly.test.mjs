import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyRows, weeklySchedule } from '../weekly.mjs';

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
