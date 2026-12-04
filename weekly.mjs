const DAY_MS = 86_400_000;
const THURSDAY = 4;
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const REPORT_HOUR_MS = 9 * 60 * 60 * 1000;
const ALERT_SPACING_MS = 2 * 60 * 60 * 1000;

function isoDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function weeklySchedule(now = Date.now()) {
  const korea = new Date(now + KOREA_OFFSET_MS);
  const weekday = korea.getUTCDay();
  const midnight = korea.setUTCHours(0, 0, 0, 0);
  const sinceThursday = (weekday + 7 - THURSDAY) % 7;
  let due = midnight - sinceThursday * DAY_MS + REPORT_HOUR_MS - KOREA_OFFSET_MS;
  if (due > now) due -= 7 * DAY_MS;
  const koreaDue = due + KOREA_OFFSET_MS;
  return {
    date: isoDate(koreaDue),
    previousDate: isoDate(koreaDue - 7 * DAY_MS),
    dueAt: due,
    nextAt: due + 7 * DAY_MS,
    canCatchUp: now < koreaDue + (4 * DAY_MS - REPORT_HOUR_MS) - KOREA_OFFSET_MS
  };
}

export function weeklyAlert(now, schedule, dailyCount, delivery) {
  const lastSlot = delivery === schedule.date ? 0 : delivery?.date === schedule.date ? delivery.slot : -1;
  if (!schedule.canCatchUp) return { slot: null, nextAt: schedule.nextAt };
  if (now >= schedule.dueAt + DAY_MS - REPORT_HOUR_MS) {
    return { slot: lastSlot < 0 ? 0 : null, nextAt: schedule.nextAt };
  }

  const dueSlot = Math.min(dailyCount - 1, Math.floor((now - schedule.dueAt) / ALERT_SPACING_MS));
  const nextAt = dueSlot + 1 < dailyCount ? schedule.dueAt + (dueSlot + 1) * ALERT_SPACING_MS : schedule.nextAt;
  return { slot: dueSlot > lastSlot ? dueSlot : null, nextAt };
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
