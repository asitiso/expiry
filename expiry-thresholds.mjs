const DAY_MS = 86_400_000;
const THRESHOLD_LABELS = { danger: '긴급', warn: '주의', ok: '양호' };
const STATUSES = Object.keys(THRESHOLD_LABELS);
const UNITS = {
  days: { label: '일', max: 3650, days: 1 },
  weeks: { label: '주', max: 520, days: 7 },
  months: { label: '개월', max: 120 }
};
const TEAM_LABELS = { Q1: '조제약', Q2: '일반약' };

export const DEFAULT_EXPIRY_THRESHOLDS = Object.freeze({
  danger: Object.freeze({ amount: 7, unit: 'days' }),
  warn: Object.freeze({ amount: 1, unit: 'months' }),
  ok: Object.freeze({ amount: 6, unit: 'months' })
});

const calendarMonthBounds = new Map();

function monthBounds(amount) {
  if (calendarMonthBounds.has(amount)) return calendarMonthBounds.get(amount);
  let min = Infinity;
  let max = 0;
  // Month lengths repeat on the Gregorian 400-year cycle. The biggest
  // difference is on day one, and the smallest is when the target day clamps.
  for (let month = 0; month < 400 * 12; month++) {
    const start = Date.UTC(2000, month, 1);
    const end = Date.UTC(2000, month + amount, 1);
    const fromMonthEnd = Date.UTC(2000, month + 1, 0);
    const toMonthEnd = Date.UTC(2000, month + amount + 1, 0);
    max = Math.max(max, (end - start) / DAY_MS);
    min = Math.min(min, (Math.min(end - start, toMonthEnd - fromMonthEnd)) / DAY_MS);
  }
  const bounds = { min, max };
  calendarMonthBounds.set(amount, bounds);
  return bounds;
}

function ordered(first, second) {
  if (first.unit === 'months' && second.unit === 'months') return first.amount < second.amount;
  const latestFirst = first.unit === 'months' ? monthBounds(first.amount).max : first.amount * UNITS[first.unit].days;
  const earliestSecond = second.unit === 'months' ? monthBounds(second.amount).min : second.amount * UNITS[second.unit].days;
  return latestFirst < earliestSecond;
}

function thresholdValidation(value) {
  const settings = {};
  for (const status of STATUSES) {
    const { amount, unit } = value?.[status] || {};
    const options = typeof unit === 'string' && Object.hasOwn(UNITS, unit) ? UNITS[unit] : null;
    if (!options) return { error: THRESHOLD_LABELS[status] + '의 기간 단위를 선택해 주세요.' };
    if (!Number.isInteger(amount) || amount < 1 || amount > options.max) {
      return { error: THRESHOLD_LABELS[status] + ' 기간은 1~' + options.max.toLocaleString('ko-KR') + options.label + ' 사이의 정수로 입력해 주세요.' };
    }
    settings[status] = { amount, unit };
  }
  if (!ordered(settings.danger, settings.warn) || !ordered(settings.warn, settings.ok)) {
    return { error: '달의 길이가 바뀌어도 긴급, 주의, 양호 순으로 기간이 길어야 합니다.' };
  }
  return { settings };
}

export function readExpiryThresholds(value) {
  return thresholdValidation(value).settings || DEFAULT_EXPIRY_THRESHOLDS;
}

function limitDays(today, { amount, unit }) {
  if (unit !== 'months') return amount * UNITS[unit].days;
  const target = new Date(today);
  target.setUTCMonth(today.getUTCMonth() + amount + 1, 0);
  target.setUTCDate(Math.min(today.getUTCDate(), target.getUTCDate()));
  return (target - today) / DAY_MS;
}

export function expiryLimits(todayDateUTC, value) {
  const settings = readExpiryThresholds(value);
  return Object.fromEntries(STATUSES.map(status => [status, limitDays(todayDateUTC, settings[status])]));
}

export function classifyExpiry(days, limits) {
  if (!Number.isFinite(days)) return 'unknown';
  if (days < 0) return 'expired';
  if (days <= limits.danger) return 'danger';
  if (days <= limits.warn) return 'warn';
  if (days <= limits.ok) return 'ok';
  return 'later';
}

function setFields(fields, value) {
  for (const status of STATUSES) {
    const [number, unit] = fields[status];
    const threshold = value[status];
    number.value = threshold.amount;
    unit.value = threshold.unit;
    number.max = UNITS[unit.value].max;
  }
}

function readFields(fields) {
  return Object.fromEntries(STATUSES.map(status => {
    const [number, unit] = fields[status];
    return [status, { amount: number.valueAsNumber, unit: unit.value }];
  }));
}

function sameThresholds(first, second) {
  return STATUSES.every(status => first[status].amount === second[status].amount && first[status].unit === second[status].unit);
}

export function installExpiryThresholdSettings(settingsElement, { onSave }) {
  const panel = document.createElement('section');
  panel.className = 'settings-card desktop-threshold-panel';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby', 'desktop-threshold-title');
  panel.innerHTML = `
    <h2 class="settings-title" id="desktop-threshold-title">팀별 유효기간 기준</h2>
    <p>오늘부터 남은 기간을 기준으로 긴급·주의·양호를 나눕니다. 기준은 팀 기기에 적용됩니다.</p>
    <div class="desktop-threshold-teams"></div>`;
  settingsElement.prepend(panel);
  const teamList = panel.querySelector('.desktop-threshold-teams');
  const cards = new Map();
  let orderedTeams = [];
  let nextFormId = 0;

  function createTeamCard(team) {
    const form = document.createElement('form');
    const headingId = 'desktop-threshold-team-' + ++nextFormId;
    form.className = 'desktop-threshold-team';
    form.dataset.team = team;
    form.noValidate = true;
    form.setAttribute('aria-labelledby', headingId);
    const options = Object.entries(UNITS).map(([unit, info]) => `<option value="${unit}">${info.label}</option>`).join('');
    form.innerHTML = `
      <h3 id="${headingId}"></h3>
      <div class="desktop-threshold-ranges">
        ${STATUSES.map(status => {
          const id = headingId + '-' + status;
          const label = THRESHOLD_LABELS[status];
          return `<div class="desktop-threshold-row" data-status="${status}">
            <label for="${id}">${label}</label>
            <input type="number" id="${id}" name="${status}Amount" min="1" step="1" required aria-label="${label} 기간">
            <select name="${status}Unit" aria-label="${label} 기간 단위">${options}</select>
          </div>`;
        }).join('')}
      </div>
      <button type="submit" class="btn btn-primary">기준 저장</button>
      <p class="desktop-threshold-feedback" role="status"></p>`;
    const teamName = Object.hasOwn(TEAM_LABELS, team) ? TEAM_LABELS[team] + ' (' + team + ')' : team;
    form.querySelector('h3').textContent = teamName;
    const button = form.querySelector('button');
    button.setAttribute('aria-label', teamName + ' 기준 저장');
    const message = form.querySelector('.desktop-threshold-feedback');
    const fields = {};
    for (const row of form.querySelectorAll('.desktop-threshold-row')) {
      const number = row.querySelector('input');
      const unit = row.querySelector('select');
      fields[row.dataset.status] = [number, unit];
      unit.addEventListener('change', () => { number.max = UNITS[unit.value].max; });
    }
    const card = { form, fields, saved: DEFAULT_EXPIRY_THRESHOLDS };
    setFields(fields, card.saved);
    form.addEventListener('input', () => {
      message.textContent = '';
      delete message.dataset.kind;
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      const { settings, error } = thresholdValidation(readFields(fields));
      if (!settings) {
        message.dataset.kind = 'error';
        message.textContent = error;
        return;
      }
      const inputs = Object.values(fields).flat();
      button.disabled = true;
      inputs.forEach(field => { field.disabled = true; });
      delete message.dataset.kind;
      message.textContent = '저장 중…';
      try {
        await onSave(team, settings);
        card.saved = settings;
        message.dataset.kind = 'success';
        const applied = STATUSES.map(status => THRESHOLD_LABELS[status] + ' ' + settings[status].amount + UNITS[settings[status].unit].label);
        message.textContent = '저장하고 적용했습니다. ' + applied.join(' · ');
      } catch {
        message.dataset.kind = 'error';
        message.textContent = '기준을 저장하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';
      } finally {
        button.disabled = false;
        inputs.forEach(field => { field.disabled = false; });
      }
    });
    return card;
  }

  function setTeams(teams) {
    const next = [...new Set(teams.filter(team => typeof team === 'string' && team))];
    if (next.length === orderedTeams.length && next.every((team, index) => team === orderedTeams[index])) return;
    for (const [team, card] of cards) {
      if (!next.includes(team)) {
        card.form.remove();
        cards.delete(team);
      }
    }
    for (const team of next) {
      if (!cards.has(team)) cards.set(team, createTeamCard(team));
      teamList.append(cards.get(team).form);
    }
    orderedTeams = next;
    panel.hidden = next.length === 0;
  }

  function setValue(team, value) {
    const card = cards.get(team);
    if (!card) return;
    const saved = readExpiryThresholds(value);
    if (sameThresholds(card.saved, saved)) return;
    const draft = readFields(card.fields);
    if (sameThresholds(draft, card.saved)) setFields(card.fields, saved);
    card.saved = saved;
  }

  return { setTeams, setValue };
}
