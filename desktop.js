import { weeklyRows, weeklySchedule } from './weekly.mjs';

const STATUS_LABELS = {
  all: '전체',
  danger: '긴급',
  warn: '주의',
  expired: '만료',
  ok: '양호',
  later: '6개월 초과',
  unknown: '확인 필요',
};
const STATUS_NAMES = Object.keys(STATUS_LABELS);
const TEAM_NAMES = { Q1: '조제약', Q2: '일반약' };
const QUEUE_LIMIT = 5;
const SOUND_KEY = 'expiry_desktop_sound';
const WEEKLY_ALERT_KEY = 'expiry_desktop_weekly_alert';
const GROUP_SEPARATOR = '\u001d';
const CHIMES = {
  chime: [[660, 0, .16], [880, .17, .31]],
  beep: [[740, 0, .18]],
  bell: [[990, 0, .36], [1480, .02, .18]],
};

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function countStatuses(entries, queues) {
  const counts = Object.fromEntries(STATUS_NAMES.map(status => [status, 0]));
  counts.all = entries.length;
  for (const entry of entries) {
    const { status } = entry;
    if (status === 'all' || !Object.hasOwn(counts, status)) continue;
    counts[status]++;
    const queue = queues?.[status];
    if (!queue) continue;
    const position = queue.findIndex(item => entry.days < item.days);
    if (position >= 0) queue.splice(position, 0, entry);
    else if (queue.length < QUEUE_LIMIT) queue.push(entry);
    if (queue.length > QUEUE_LIMIT) queue.pop();
  }
  return counts;
}

function teamLabel(team) {
  return Object.hasOwn(TEAM_NAMES, team) ? TEAM_NAMES[team] + ' (' + team + ')' : team;
}

function statusButton(status) {
  return `<button type="button" class="desktop-count desktop-tone-${status}" data-desktop-filter="${status}" aria-pressed="false">
    <span>${STATUS_LABELS[status]}</span><strong>–</strong>
  </button>`;
}

function queueMarkup(status, title, subtitle, hasAction) {
  return `<section class="desktop-queue" data-desktop-queue="${status}" aria-labelledby="desktop-queue-${status}">
    <div class="desktop-queue-header">
      <div>
        <h3 id="desktop-queue-${status}">${title}</h3>
        <p>${subtitle}</p>
      </div>
      <button type="button" class="desktop-link" data-desktop-filter="${status}">${title} 전체</button>
    </div>
    <p class="desktop-queue-empty">등록된 품목이 없습니다</p>
    <table hidden>
      <thead><tr>
        <th scope="col">품목</th><th scope="col">보관 위치</th><th scope="col">유효기간</th>
        ${hasAction ? '<th scope="col"><span class="desktop-visually-hidden">편집</span></th>' : ''}
      </tr></thead>
      <tbody></tbody>
    </table>
  </section>`;
}

function addTextCell(row, text, className) {
  const cell = row.insertCell();
  cell.className = className;
  cell.textContent = text;
  return cell;
}

function addEditCell(row, drug, onOpen) {
  const cell = row.insertCell();
  if (!onOpen) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'desktop-row-action';
  button.textContent = '수정';
  button.setAttribute('aria-label', (drug.name || '이름 미입력') + ' 수정');
  button.addEventListener('click', event => onOpen(drug.id, event));
  cell.append(button);
}

function renderQueue(queue, rows, onOpen) {
  const table = queue.querySelector('table');
  const empty = queue.querySelector('.desktop-queue-empty');
  const body = table.tBodies[0];
  const key = JSON.stringify(rows.map(({ drug, days }) => [drug.id, drug.name, drug.loc, drug.exp, days]));
  if (body.dataset.key === key) return;
  body.dataset.key = key;
  table.hidden = rows.length === 0;
  empty.hidden = rows.length > 0;
  body.replaceChildren();
  for (const { drug, days } of rows) {
    const name = drug.name || '이름 미입력';
    const row = body.insertRow();
    addTextCell(row, name, 'desktop-queue-name');
    addTextCell(row, drug.loc || '위치 미입력', 'desktop-queue-location');
    const dateCell = addTextCell(row, drug.exp || '–', 'desktop-queue-date');
    const remaining = document.createElement('strong');
    remaining.textContent = days === 0 ? '오늘 만료' : days + '일 남음';
    dateCell.append(remaining);
    if (onOpen) addEditCell(row, drug, onOpen);
  }
}

function renderWeeklyTable(body, rows, team, onOpen) {
  const content = document.createDocumentFragment();
  for (const { team: rowTeam, drug, days, label, expired } of rows) {
    const name = drug.name || '이름 미입력';
    const row = document.createElement('tr');
    addTextCell(row, teamLabel(rowTeam), 'desktop-weekly-team');
    addTextCell(row, name, 'desktop-queue-name');
    addTextCell(row, drug.loc || '위치 미입력', 'desktop-queue-location');
    const dateCell = addTextCell(row, drug.exp, 'desktop-queue-date');
    const remaining = document.createElement('span');
    remaining.textContent = expired ? Math.abs(days) + '일 경과' : days === 0 ? '오늘 만료' : days + '일 남음';
    dateCell.append(remaining);
    const badge = addTextCell(row, label, label ? 'desktop-weekly-annotation' : '');
    if (expired) badge.classList.add('desktop-weekly-expired');
    if (onOpen) addEditCell(row, drug, rowTeam === team ? onOpen : null);
    content.append(row);
  }
  body.replaceChildren(content);
}

function installSoundSettings(settingsTab, feedback) {
  const panel = document.createElement('section');
  panel.className = 'desktop-sound-panel';
  panel.setAttribute('aria-labelledby', 'desktop-sound-heading');
  panel.innerHTML = `
    <h2 id="desktop-sound-heading">유효기간 알림음</h2>
    <p>매주 목요일 오전 9시(한국 시간) 주간 만료 예정 품목을 알립니다. 설정은 이 PC에 저장됩니다.</p>
    <div class="desktop-sound-controls">
      <label>알림음
        <select id="desktop-sound">
          <option value="chime">차임</option><option value="beep">삐 소리</option>
          <option value="bell">벨</option><option value="off">끄기</option>
        </select>
      </label>
      <label for="desktop-volume">음량
        <output id="desktop-volume-value" for="desktop-volume"></output>
        <input type="range" id="desktop-volume" min="0" max="100" step="1">
      </label>
      <button class="desktop-link desktop-sound-test" id="desktop-sound-test" type="button">알림음 듣기</button>
    </div>
    <p class="desktop-sound-feedback" role="status"></p>`;
  settingsTab.prepend(panel);
  const sound = panel.querySelector('select');
  const volume = panel.querySelector('input');
  const volumeOutput = panel.querySelector('output');
  const preview = panel.querySelector('#desktop-sound-test');
  const message = panel.querySelector('.desktop-sound-feedback');
  const saved = readLocal(SOUND_KEY);
  sound.value = saved?.sound === 'off' || Object.hasOwn(CHIMES, saved?.sound) ? saved.sound : 'chime';
  volume.value = Number.isFinite(saved?.volume) ? saved.volume : 60;
  let audioContext;

  function updateControls(save = true) {
    volumeOutput.value = volume.value + '%';
    volume.disabled = sound.value === 'off';
    preview.disabled = volume.disabled || Number(volume.value) === 0;
    message.textContent = '';
    if (save) writeLocal(SOUND_KEY, { sound: sound.value, volume: Number(volume.value) });
  }

  async function play() {
    if (preview.disabled) return;
    const level = Number(volume.value) / 100;
    const bridge = window.chrome?.webview;
    if (typeof bridge?.postMessage === 'function') {
      try {
        bridge.postMessage({ type: 'expiry-alert', sound: sound.value, volume: level });
        return;
      } catch {}
    }
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') await audioContext.resume();
    for (const [frequency, offset, duration] of CHIMES[sound.value]) {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const start = audioContext.currentTime + offset + .01;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(.0002, .23 * level), start + .016);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
  }

  sound.addEventListener('change', () => updateControls());
  volume.addEventListener('input', () => updateControls());
  preview.addEventListener('click', () => {
    message.textContent = '';
    play().catch(() => { message.textContent = '알림음을 재생할 수 없습니다.'; });
    feedback();
  });
  updateControls(false);
  return { play, enabled: () => !preview.disabled };
}

export function initDesktop({ onScan, setFilter, onOpen }) {
  const main = document.getElementById('main-app');
  const content = main.querySelector('.content');
  const listTab = document.getElementById('tab-list');
  const drugList = document.getElementById('drug-list');
  const settingsTab = document.getElementById('tab-settings');
  document.body.classList.add('expiry-desktop');

  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./desktop.css', import.meta.url).href;
  document.head.append(stylesheet);

  const scanner = document.createElement('section');
  scanner.className = 'desktop-scanner';
  scanner.setAttribute('aria-labelledby', 'desktop-scan-label');
  scanner.innerHTML = `
    <form class="desktop-scan-form" id="desktop-scan-form">
      <label for="desktop-scan-input" id="desktop-scan-label">바코드 스캔</label>
      <input type="text" id="desktop-scan-input" autocomplete="off" spellcheck="false" autocapitalize="off"
        placeholder="이 칸에 스캔하거나 코드 붙여넣기" aria-describedby="desktop-scan-hint desktop-scan-status">
      <button type="submit" class="desktop-scan-submit">읽기</button>
    </form>
    <p id="desktop-scan-hint" class="desktop-scan-hint">USB 스캐너는 키보드(HID) 모드와 Enter 접미사로 설정하세요. 영문 입력 상태에서 스캔하면 GS 구분 기호도 인식합니다.</p>
    <p id="desktop-scan-status" class="desktop-scan-status" role="status"></p>`;
  content.prepend(scanner);
  const form = scanner.querySelector('form');
  const input = scanner.querySelector('input');
  const submit = scanner.querySelector('button');
  const scanStatus = scanner.querySelector('#desktop-scan-status');

  const dashboard = document.createElement('section');
  dashboard.className = 'desktop-overview';
  dashboard.setAttribute('aria-labelledby', 'desktop-overview-title');
  dashboard.innerHTML = `
    <div class="desktop-overview-header">
      <div><h2 id="desktop-overview-title">유효기간 현황</h2><p id="desktop-team"></p></div>
      <time class="desktop-today"></time>
    </div>
    <div class="desktop-counts" role="group" aria-label="현재 팀 유효기간 필터">
      ${STATUS_NAMES.map(statusButton).join('')}
    </div>
    <div class="desktop-other-team" id="desktop-other-team" hidden>
      <p><strong></strong></p>
      <span class="desktop-other-status"></span>
      <div class="desktop-other-counts" hidden>${STATUS_NAMES.map(status => `<span class="desktop-tone-${status}"></span>`).join('')}</div>
    </div>
    <details class="desktop-weekly" id="desktop-weekly">
      <summary><strong>목요일 주간 알림</strong><span id="desktop-weekly-summary">현황 동기화 중…</span></summary>
      <p id="desktop-weekly-state" role="status">현황 동기화 중…</p>
      <div class="desktop-weekly-scroll" role="region" aria-label="목요일 주간 알림 품목" tabindex="0" hidden>
        <table>
          <thead><tr>
            <th scope="col">팀</th><th scope="col">품목</th><th scope="col">보관 위치</th>
            <th scope="col">유효기간</th><th scope="col">지난주 이력</th>
            ${onOpen ? '<th scope="col"><span class="desktop-visually-hidden">편집</span></th>' : ''}
          </tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </details>
    <div class="desktop-queues">
      ${queueMarkup('danger', '긴급', '오늘부터 7일 이내 만료', onOpen)}
      ${queueMarkup('warn', '주의', '긴급 기간 이후부터 1개월 이내 만료', onOpen)}
    </div>`;
  listTab.insertBefore(dashboard, listTab.querySelector('.filter-row') || drugList);
  const teamTitle = dashboard.querySelector('#desktop-team');
  const otherTeam = dashboard.querySelector('#desktop-other-team');
  const otherTitle = otherTeam.querySelector('strong');
  const otherStatus = otherTeam.querySelector('.desktop-other-status');
  const otherCounts = otherTeam.querySelector('.desktop-other-counts');
  const otherCountItems = [...otherCounts.children];
  const todayLabel = dashboard.querySelector('time');
  const weekly = dashboard.querySelector('#desktop-weekly');
  const weeklySummary = weekly.querySelector('#desktop-weekly-summary');
  const weeklyStatus = weekly.querySelector('#desktop-weekly-state');
  const weeklyScroll = weekly.querySelector('.desktop-weekly-scroll');
  const weeklyBody = weekly.querySelector('tbody');
  const weeklyHome = document.createComment('Weekly report location');
  weekly.before(weeklyHome);
  const weeklyDialog = document.createElement('dialog');
  weeklyDialog.className = 'desktop-weekly-dialog';
  weeklyDialog.setAttribute('aria-labelledby', 'desktop-weekly-dialog-title');
  weeklyDialog.innerHTML = '<header><h2 id="desktop-weekly-dialog-title">목요일 유효기간 알림</h2><button type="button" class="btn">알림 닫기</button></header>';
  weeklyDialog.querySelector('button').addEventListener('click', () => weeklyDialog.close());
  let weeklyWasOpen = false;
  weeklyDialog.addEventListener('close', () => {
    weekly.open = weeklyWasOpen;
    weeklyHome.after(weekly);
    mountWeeklyTable();
  });
  weekly.addEventListener('toggle', mountWeeklyTable);
  main.append(weeklyDialog);
  const openWeeklyDrug = onOpen && ((id, event) => {
    if (weeklyDialog.open) weeklyDialog.close();
    onOpen(id, event);
  });
  const counts = dashboard.querySelectorAll('.desktop-count');
  const queues = dashboard.querySelectorAll('.desktop-queue');
  const listHeading = document.createElement('h2');
  listHeading.className = 'desktop-list-heading';
  listHeading.tabIndex = -1;
  listHeading.textContent = '등록 품목';
  listTab.insertBefore(listHeading, listTab.querySelector('.filter-row') || drugList);

  dashboard.addEventListener('click', event => {
    const button = event.target.closest('[data-desktop-filter]');
    if (!button) return;
    setFilter(button.dataset.desktopFilter);
    listHeading.focus({ preventScroll: true });
    listHeading.scrollIntoView({ block: 'start' });
  });

  let scanning = false;
  let scanGeneration = 0;
  async function readScan(event) {
    event.preventDefault();
    const raw = input.value;
    if (scanning || !raw.trim()) return;
    const generation = ++scanGeneration;
    scanning = true;
    input.readOnly = true;
    submit.disabled = true;
    scanStatus.dataset.kind = '';
    scanStatus.textContent = '바코드 읽는 중…';
    let result;
    try {
      result = await onScan(raw);
    } catch {
      result = { kind: 'error', message: '바코드를 읽을 수 없습니다. 다시 시도해 주세요.' };
    }
    if (generation !== scanGeneration) return;
    scanning = false;
    input.readOnly = false;
    submit.disabled = false;
    scanStatus.dataset.kind = result.kind;
    scanStatus.textContent = result.message;
    if (result.kind !== 'error') input.value = '';
    else if (document.activeElement === input) input.select();
  }

  form.addEventListener('submit', readScan);
  input.addEventListener('input', () => { scanStatus.textContent = ''; });
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || scanning) return;
    const isGroupSeparator = event.key === GROUP_SEPARATOR || event.key === 'GroupSeparator'
      || (event.ctrlKey && !event.altKey && !event.metaKey && (event.key === ']' || event.code === 'BracketRight'));
    if (isGroupSeparator) {
      event.preventDefault();
      input.setRangeText(GROUP_SEPARATOR, input.selectionStart, input.selectionEnd, 'end');
      return;
    }
    const isTabSuffix = event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
      && /^(?:\]d2|\(\d{2,4}\)\S|(?:01|02)\d{14}|\d{8}$|\d{12,14}$)/i.test(input.value.trim());
    if (event.key === 'Enter' || isTabSuffix) readScan(event);
  });

  const weeklyHistory = new Map();
  let currentTeamData;
  let otherTeamData;
  let cachedWeeklyReport;
  let activeWeeklyReport;
  let mountedWeeklyReport;
  let weeklyTimer;
  let pendingDate;
  let notifiedDate = readLocal(WEEKLY_ALERT_KEY);

  function markNotified(date) {
    notifiedDate = date;
    writeLocal(WEEKLY_ALERT_KEY, date);
  }

  const audio = installSoundSettings(settingsTab, () => {
    if (!pendingDate) return;
    markNotified(pendingDate);
    pendingDate = undefined;
  });

  function playPending() {
    if (!pendingDate) return;
    const schedule = weeklySchedule();
    if (!schedule.canCatchUp || schedule.date !== pendingDate || readLocal(WEEKLY_ALERT_KEY) === pendingDate) {
      pendingDate = undefined;
      return;
    }
    if (audio.enabled() && !window.chrome?.webview && !navigator.userActivation?.hasBeenActive) return;
    markNotified(pendingDate);
    pendingDate = undefined;
    if (audio.enabled()) audio.play().catch(() => {});
  }
  document.addEventListener('click', playPending);
  document.addEventListener('keydown', event => { if (event.key !== 'Tab') playPending(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshWeekly();
  });
  window.addEventListener('focus', refreshWeekly);

  function mountWeeklyTable() {
    const report = weekly.open && activeWeeklyReport?.rows.length ? activeWeeklyReport : undefined;
    if (mountedWeeklyReport === report) return;
    mountedWeeklyReport = report;
    weeklyScroll.hidden = !report;
    if (report) renderWeeklyTable(weeklyBody, report.rows, report.team, openWeeklyDrug);
    else weeklyBody.replaceChildren();
  }

  function refreshWeekly() {
    clearTimeout(weeklyTimer);
    if (!currentTeamData?.team) return;
    const now = Date.now();
    const schedule = weeklySchedule(now);
    weeklyTimer = setTimeout(refreshWeekly, Math.max(100, schedule.nextAt - now + 20));
    const { team, entries, ready } = currentTeamData;
    const expectedOther = team === 'Q1' ? 'Q2' : team === 'Q2' ? 'Q1' : '';
    const otherReady = !expectedOther || (otherTeamData?.team === expectedOther && otherTeamData.ready && Array.isArray(otherTeamData.entries));
    if (!ready || !otherReady) {
      const message = otherTeamData?.unavailable ? '다른 팀 현황을 불러올 수 없습니다.' : '팀 현황 동기화를 기다리는 중입니다.';
      const summary = otherTeamData?.unavailable ? '동기화 확인 필요' : '현황 동기화 중…';
      if (weeklySummary.textContent !== summary) weeklySummary.textContent = summary;
      if (weeklyStatus.textContent !== message) weeklyStatus.textContent = message;
      pendingDate = undefined;
      activeWeeklyReport = undefined;
      mountWeeklyTable();
      return;
    }
    const otherEntries = expectedOther ? otherTeamData.entries : undefined;
    const storageKey = 'expiry_desktop_weekly_' + (expectedOther ? 'Q1_Q2' : team);
    if (!weeklyHistory.has(storageKey)) weeklyHistory.set(storageKey, readLocal(storageKey) || {});
    const history = weeklyHistory.get(storageKey);
    const previousIds = history[schedule.previousDate];
    if (cachedWeeklyReport?.date !== schedule.date || cachedWeeklyReport.team !== team
      || cachedWeeklyReport.entries !== entries || cachedWeeklyReport.otherEntries !== otherEntries) {
      const groups = [{ team, entries }];
      if (expectedOther) groups.push(otherTeamData);
      const rows = weeklyRows(groups, schedule, Array.isArray(previousIds) ? new Set(previousIds) : null);
      cachedWeeklyReport = { date: schedule.date, team, entries, otherEntries, rows };
    }
    const { rows } = cachedWeeklyReport;
    if (activeWeeklyReport !== cachedWeeklyReport) {
      activeWeeklyReport = cachedWeeklyReport;
      weeklySummary.textContent = schedule.date.replaceAll('-', '.') + ' 09:00 기준 · ' + rows.length.toLocaleString('ko-KR') + '개';
      const message = rows.length ? '기준일로부터 6개월 이내 만료 예정 품목과 지난주 만료 품목입니다.' : '이번 주 알림 대상 품목이 없습니다.';
      if (weeklyStatus.textContent !== message) weeklyStatus.textContent = message;
      mountWeeklyTable();
    }
    if (!schedule.canCatchUp) return;
    if (!Object.hasOwn(history, schedule.date)) {
      const nextHistory = { [schedule.date]: rows.map(row => row.key) };
      if (Array.isArray(previousIds)) nextHistory[schedule.previousDate] = previousIds;
      weeklyHistory.set(storageKey, nextHistory);
      writeLocal(storageKey, nextHistory);
      if (rows.length) {
        if (!weeklyDialog.open) {
          weeklyWasOpen = weekly.open;
          weeklyDialog.append(weekly);
          weeklyDialog.showModal();
        }
        weekly.open = true;
        mountWeeklyTable();
      }
    }
    if (notifiedDate === schedule.date || readLocal(WEEKLY_ALERT_KEY) === schedule.date) return;
    if (!rows.length) {
      markNotified(schedule.date);
      return;
    }
    pendingDate = schedule.date;
    playPending();
  }

  function render(entries, { team, today, filter = 'all', ready = true }) {
    const previous = currentTeamData;
    currentTeamData = { team, today, filter, entries, ready };
    if (previous?.team !== team) teamTitle.textContent = team ? '현재 팀 · ' + teamLabel(team) : '';
    if (previous?.today !== today) {
      todayLabel.dateTime = today || '';
      todayLabel.textContent = today ? today.replaceAll('-', '.') + ' 기준' : '';
    }
    // The caller reuses its normalized entries until the snapshot or Korea date changes.
    if (previous?.entries !== entries) {
      const firstDue = { danger: [], warn: [] };
      const totals = countStatuses(entries, firstDue);
      counts.forEach(button => {
        const counter = button.querySelector('strong');
        const value = totals[button.dataset.desktopFilter].toLocaleString('ko-KR');
        if (counter.textContent !== value) counter.textContent = value;
      });
      queues.forEach(queue => renderQueue(queue, firstDue[queue.dataset.desktopQueue], onOpen));
    }
    if (previous?.filter !== filter) counts.forEach(button => {
      const value = String(button.dataset.desktopFilter === filter);
      if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
    });
    refreshWeekly();
  }

  function renderTeamSummary(team, entries, { unavailable = false, ready = true } = {}) {
    const previous = otherTeamData;
    if (previous && previous.team === team && previous.entries === entries
      && previous.unavailable === unavailable && previous.ready === ready) return;
    otherTeamData = team ? { team, entries, unavailable, ready } : null;
    if (previous?.team !== team) {
      otherTeam.hidden = !team;
      otherTitle.textContent = team ? '다른 팀 · ' + teamLabel(team) : '';
    }
    const status = entries ? '' : unavailable ? '현황을 불러올 수 없습니다.' : '현황 동기화 중…';
    if (otherStatus.textContent !== status) otherStatus.textContent = status;
    otherCounts.hidden = !entries;
    if (previous?.entries !== entries) {
      const totals = entries && countStatuses(entries);
      STATUS_NAMES.forEach((name, index) => {
        const value = totals ? STATUS_LABELS[name] + ' ' + totals[name].toLocaleString('ko-KR') : '';
        if (otherCountItems[index].textContent !== value) otherCountItems[index].textContent = value;
      });
    }
    refreshWeekly();
  }

  function reset() {
    scanGeneration++;
    scanning = false;
    input.value = '';
    input.readOnly = false;
    submit.disabled = false;
    scanStatus.textContent = '';
    scanStatus.dataset.kind = '';
    pendingDate = undefined;
    weeklyWasOpen = false;
    if (weeklyDialog.open) weeklyDialog.close();
    weekly.open = false;
    weeklySummary.textContent = '현황 동기화 중…';
    weeklyStatus.textContent = '현황 동기화 중…';
    activeWeeklyReport = undefined;
    cachedWeeklyReport = undefined;
    mountWeeklyTable();
    render([], { team: '', today: '' });
    renderTeamSummary(null);
  }

  return { render, reset, renderTeamSummary };
}
