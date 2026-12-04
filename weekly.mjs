const DAY_MS = 86_400_000;
const THURSDAY = 4;
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;
const DEFAULT_ALERT_TIMES = ['09:00', '11:00', '13:00', '15:00', '17:00'];

export function normalizeAlertTimes(value) {
  if (Number.isInteger(value) && value >= 1 && value <= DEFAULT_ALERT_TIMES.length) {
    return DEFAULT_ALERT_TIMES.slice(0, value);
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > 5
    || value.some(time => typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    || new Set(value).size !== value.length) return null;
  return [...value].sort();
}

function timeOffset(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours * 60 + minutes) * MINUTE_MS;
}

function isoDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function weeklySchedule(now = Date.now(), firstTime = '09:00') {
  const reportTime = timeOffset(normalizeAlertTimes([firstTime])?.[0] ?? '09:00');
  const korea = new Date(now + KOREA_OFFSET_MS);
  const weekday = korea.getUTCDay();
  const midnight = korea.setUTCHours(0, 0, 0, 0);
  const sinceThursday = (weekday + 7 - THURSDAY) % 7;
  let due = midnight - sinceThursday * DAY_MS + reportTime - KOREA_OFFSET_MS;
  if (due > now) due -= 7 * DAY_MS;
  const koreaDue = due + KOREA_OFFSET_MS;
  return {
    date: isoDate(koreaDue),
    previousDate: isoDate(koreaDue - 7 * DAY_MS),
    dueAt: due,
    nextAt: due + 7 * DAY_MS,
    canCatchUp: now < koreaDue + (4 * DAY_MS - reportTime) - KOREA_OFFSET_MS
  };
}

function deliveredTimes(date, delivery) {
  if (delivery === date) return DEFAULT_ALERT_TIMES.slice(0, 1);
  if (delivery?.date !== date) return [];
  if (Array.isArray(delivery.deliveredTimes)) return delivery.deliveredTimes;
  return Number.isInteger(delivery.slot) ? DEFAULT_ALERT_TIMES.slice(0, delivery.slot + 1) : [];
}

export function weeklyDelivery(date, times, slot, delivery) {
  return { date, slot, deliveredTimes: [...new Set([...deliveredTimes(date, delivery), ...times.slice(0, slot + 1)])] };
}

export function weeklyAlert(now, schedule, configuredTimes, delivery) {
  const times = normalizeAlertTimes(configuredTimes) ?? DEFAULT_ALERT_TIMES.slice(0, 1);
  const delivered = deliveredTimes(schedule.date, delivery);
  if (!schedule.canCatchUp) return { slot: null, nextAt: schedule.nextAt };
  const midnight = Date.parse(schedule.date + 'T00:00:00Z') - KOREA_OFFSET_MS;
  if (now >= midnight + DAY_MS) {
    return { slot: delivered.length === 0 ? 0 : null, nextAt: schedule.nextAt };
  }

  const upcoming = times.findIndex(time => midnight + timeOffset(time) > now);
  const dueSlot = (upcoming < 0 ? times.length : upcoming) - 1;
  const nextAt = upcoming < 0 ? schedule.nextAt : midnight + timeOffset(times[upcoming]);
  const slot = dueSlot >= 0 && !delivered.includes(times[dueSlot]) ? dueSlot : null;
  return { slot, nextAt };
}

function sixMonthsFrom(date) {
  const calendarDate = new Date(date + 'T00:00:00Z');
  const originalDay = calendarDate.getUTCDate();
  calendarDate.setUTCMonth(calendarDate.getUTCMonth() + 7, 0);
  calendarDate.setUTCDate(Math.min(originalDay, calendarDate.getUTCDate()));
  return calendarDate.toISOString().slice(0, 10);
}

function validExpiry(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && isoDate(time) === date;
}

export function weeklyRows(groups, schedule, previousIds = null) {
  const limit = sixMonthsFrom(schedule.date);
  const previousLimit = sixMonthsFrom(schedule.previousDate);
  const reportDate = Date.parse(schedule.date);
  const previousDue = schedule.dueAt - 7 * DAY_MS;
  const rows = [];

  for (const { team, entries } of groups) {
    for (const { drug } of entries) {
      if (!validExpiry(drug.exp) || drug.exp < schedule.previousDate || drug.exp > limit) continue;
      const key = team + ':' + drug.id;
      const expiryTime = Date.parse(drug.exp);
      const expired = drug.exp < schedule.date;
      const wasReported = previousIds
        ? previousIds.has(key)
        : drug.exp <= previousLimit && Date.parse(drug.addedAt) <= previousDue;
      rows.push({
        key, team, drug, expired,
        days: (expiryTime - reportDate) / DAY_MS,
        label: expired ? '지난주 만료' : wasReported ? '지난주 알림' : ''
      });
    }
  }

  return rows.sort((a, b) => a.days - b.days || a.team.localeCompare(b.team) || String(a.drug.name).localeCompare(String(b.drug.name), 'ko'));
}
