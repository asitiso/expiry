// Free project limits verified in this pharmacy's AI Studio on 2026-12-06.
// Reserve below 90% and count failed/aborted attempts too. No paid fallback.
export const FREE_OCR_MODELS = Object.freeze([
  { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite', rpm: 15, tpm: 250000, rpd: 500 },
  { id: 'gemini-3.1-flash-lite', label: '3.1 Flash-Lite', rpm: 15, tpm: 250000, rpd: 500 },
  { id: 'gemini-3.6-flash', label: '3.6 Flash', rpm: 5, tpm: 250000, rpd: 20 }
]);
const minute = 60000, hour = 3600000;
// One high-resolution image is capped at 1120 media tokens; this also leaves
// ample room for the fixed prompt/schema, without a second countTokens request.
const inputReservation = 16384;
const pacific = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
export function pacificQuotaDay(now) { return pacific.format(new Date(now)); }
function nextDay(now) {
  const today = pacificQuotaDay(now), tomorrow = Date.parse(today + 'T00:00:00Z') + 24 * hour;
  return [tomorrow + 7 * hour, tomorrow + 8 * hour].find(time => pacificQuotaDay(time - 1) === today && pacificQuotaDay(time) !== today);
}
function readState(raw, now) {
  if (!Number.isFinite(now)) throw new Error('PC 시간을 확인해주세요.');
  const state = raw == null ? { version: 1, day: pacificQuotaDay(now), updatedAt: now, models: {}, cursor: '' } : structuredClone(raw);
  if (state.version !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(state.day) || !state.models || typeof state.models !== 'object'
    || !Number.isFinite(state.updatedAt)) throw new Error('무료 사용량 기록을 확인하지 못했습니다.');
  if (state.updatedAt > now + 5000 || state.day > pacificQuotaDay(now)) throw new Error('PC 시간이 다른 기기보다 느립니다. Windows 시간을 맞춰주세요.');
  const changed = state.day !== pacificQuotaDay(now);
  state.day = pacificQuotaDay(now);
  for (const model of FREE_OCR_MODELS) {
    const previous = state.models[model.id] || { used: 0, recent: [], pausedUntil: 0, limits: {} };
    if (!Number.isSafeInteger(previous.used) || previous.used < 0 || !Array.isArray(previous.recent)
      || previous.recent.some(time => !Number.isFinite(time)) || !Number.isFinite(previous.pausedUntil)) {
      throw new Error('무료 사용량 기록이 올바르지 않습니다.');
    }
    const limits = {};
    for (const key of ['rpm', 'tpm', 'rpd']) {
      const value = previous.limits?.[key] ?? model[key];
      if (!Number.isSafeInteger(value) || value < 1 || value > model[key]) throw new Error('무료 사용량 한도를 확인하지 못했습니다.');
      limits[key] = value;
    }
    state.models[model.id] = { used: changed ? 0 : previous.used, recent: previous.recent.filter(time => time > now - minute).sort((a, b) => a - b), pausedUntil: previous.pausedUntil, limits };
  }
  return state;
}
function rows(state, now) {
  return FREE_OCR_MODELS.map(model => {
    const saved = state.models[model.id], dailyBudget = Math.floor(saved.limits.rpd * .9);
    const minuteBudget = Math.min(Math.floor(saved.limits.rpm * .9), Math.floor(saved.limits.tpm * .9 / inputReservation));
    const waitForMinute = saved.recent.length >= minuteBudget
      ? (minuteBudget ? saved.recent[saved.recent.length - minuteBudget] + minute : nextDay(now)) : now;
    const availableAt = Math.max(now, waitForMinute, saved.pausedUntil, saved.used >= dailyBudget ? nextDay(now) : now);
    return { id: model.id, label: model.label, used: saved.used, dailyBudget, minuteBudget, recent: saved.recent.length, pausedUntil: saved.pausedUntil, availableAt };
  });
}
export function ocrQuotaSummary(raw, now) { return rows(readState(raw, now), now); }
export function reserveOcrQuota(raw, now, excluded = []) {
  const state = readState(raw, now), all = rows(state, now);
  const eligible = all.filter(row => row.availableAt <= now && !excluded.includes(row.id));
  const cursor = FREE_OCR_MODELS.findIndex(model => model.id === state.cursor);
  const distance = id => (FREE_OCR_MODELS.findIndex(model => model.id === id) - cursor + FREE_OCR_MODELS.length - 1) % FREE_OCR_MODELS.length;
  eligible.sort((a, b) => a.used / a.dailyBudget - b.used / b.dailyBudget || distance(a.id) - distance(b.id));
  const selected = eligible[0];
  if (!selected) {
    const possible = all.filter(row => !excluded.includes(row.id));
    return { state, model: null, availableAt: Math.min(...(possible.length ? possible : all).map(row => row.availableAt)) };
  }
  state.models[selected.id].used++;
  state.models[selected.id].recent.push(now);
  state.cursor = selected.id;
  state.updatedAt = Math.max(now, state.updatedAt);
  return { state, model: selected.id, availableAt: now };
}
export function pauseOcrModel(raw, model, now, { status, payload, retryAfter } = {}) {
  const state = readState(raw, now), saved = state.models[model];
  if (!saved) throw new Error('허용되지 않은 인식 모델입니다.');
  const details = payload?.error?.details || [];
  const violations = details.flatMap(detail => detail.violations || []);
  const projectWide = violations.some(violation => {
    const text = [violation.quotaId, violation.quotaMetric].join(' ');
    return /per.?project/i.test(text) && !/per.?model/i.test(text) && !violation.quotaDimensions?.model;
  });
  let daily = status === 404 || /per.?day|daily|\brpd\b/i.test(payload?.error?.message || '');
  for (const violation of violations) {
    const text = [violation.quotaId, violation.quotaMetric, violation.description].join(' ');
    const perDay = /per.?day|daily|\brpd\b/i.test(text);
    daily ||= perDay || String(violation.quotaValue) === '0';
    const key = /token/i.test(text) ? 'tpm' : perDay ? 'rpd' : 'rpm';
    const value = Number(violation.quotaValue);
    if (Number.isSafeInteger(value) && value > 0) saved.limits[key] = Math.min(saved.limits[key], value);
  }
  const retry = details.map(detail => /^([\d.]+)s$/.exec(detail.retryDelay || '')).filter(Boolean).map(match => Number(match[1]) * 1000);
  if (retryAfter) retry.push(/^\d+(?:\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - now) || 0);
  const delay = Math.max(status === 429 ? minute : 15000, ...retry);
  saved.pausedUntil = Math.max(saved.pausedUntil, daily ? nextDay(now) : now + delay);
  if (projectWide) for (const entry of Object.values(state.models)) entry.pausedUntil = Math.max(entry.pausedUntil, saved.pausedUntil);
  state.updatedAt = Math.max(now, state.updatedAt);
  return state;
}
