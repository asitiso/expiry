import { normalizeAlertTimes, weeklyAlert, weeklyDelivery, weeklyRows, weeklySchedule } from './weekly.mjs';
import { bindScannerInput } from './scanner-input.mjs';

const STATUS_LABELS = {
  all: '전체',
  danger: '긴급',
  warn: '주의',
  expired: '만료',
  ok: '양호',
  later: '양호 기간 초과',
  unknown: '확인 필요',
};
const STATUS_NAMES = Object.keys(STATUS_LABELS);
const TEAM_NAMES = { Q1: '조제약', Q2: '일반약' };
const TEAM_SCOPES = { all: '전체', ...TEAM_NAMES };
const EMPTY = [];
const QUEUE_LIMIT = 5;
const REPORT_PAGE_SIZE = 150;
const SOUND_KEY = 'expiry_desktop_sound';
const ALERT_ENABLED_KEY = 'expiry_desktop_alert_enabled';
const DASHBOARD_TEAM_KEY = 'expiry_desktop_dashboard_team';
const WEEKLY_TEAM_KEY = 'expiry_desktop_weekly_team';
const LIST_SORT_KEY = 'expiry_desktop_list_sort';
const WEEKLY_ALERT_KEY = 'expiry_desktop_weekly_alert';
const CHIMES = {
  chime: [[784, 0, .15], [1047, .175, .23]],
  beep: [[988, 0, .15]],
  bell: [[660, 0, .42]],
  digital: [[1047, 0, .075], [1568, .115, .09]],
  marimba: [[523, 0, .12], [659, .135, .10], [784, .25, .18]],
  soft: [[392, 0, .24], [523, .28, .28]],
  pulse: [[750, 0, .085], [750, .13, .085], [750, .26, .085]],
  bright: [[1047, 0, .10], [1319, .125, .11], [1760, .26, .20]],
};
const COUNT_OPTIONS = [1, 2, 3, 4, 5];
const POST = message => window.chrome?.webview?.postMessage(message);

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

function teamName(team) {
  return Object.hasOwn(TEAM_NAMES, team) ? TEAM_NAMES[team] : team;
}

function teamButtons(id, label) {
  return `<div class="desktop-team-filters" id="${id}" role="group" aria-label="${label}" hidden>
    ${Object.entries(TEAM_SCOPES).map(([team, name]) => `<button type="button" data-team="${team}" aria-pressed="false">${name}</button>`).join('')}
  </div>`;
}

function bindTeamButtons(group, storageKey, select) {
  const stored = readLocal(storageKey);
  let selected = Object.hasOwn(TEAM_SCOPES, stored) ? stored : 'all';
  let override;
  const get = () => group.hidden ? 'all' : override ?? selected;
  function paint() {
    for (const button of group.children) button.setAttribute('aria-pressed', String(button.dataset.team === get()));
  }
  group.addEventListener('click', event => {
    const button = event.target.closest('button[data-team]');
    if (!button || (!override && button.dataset.team === selected)) return;
    selected = button.dataset.team;
    override = undefined;
    writeLocal(storageKey, selected);
    paint();
    select();
  });
  paint();
  return { get, show: scope => { override = scope; paint(); } };
}

function statusButton(status) {
  return `<button type="button" class="desktop-count desktop-tone-${status}" data-desktop-filter="${status}" aria-pressed="false">
    <span>${STATUS_LABELS[status]}</span><strong>–</strong>
  </button>`;
}

function queueMarkup(status, title, hasAction) {
  return `<section class="desktop-queue" data-desktop-queue="${status}" aria-labelledby="desktop-queue-${status}">
    <div class="desktop-queue-header">
      <div>
        <h3 id="desktop-queue-${status}">${title}</h3>
        <p class="desktop-queue-range"></p>
      </div>
      <button type="button" class="desktop-link" data-desktop-filter="${status}">${title} 전체</button>
    </div>
    <p class="desktop-queue-empty">등록된 품목이 없습니다</p>
    <table hidden>
      <thead><tr>
        <th scope="col">품목</th><th scope="col">보관 위치</th><th scope="col">유효기간</th>
        ${hasAction ? '<th scope="col"><span class="desktop-visually-hidden">상세</span></th>' : ''}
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

function addDetailCell(row, drug, onOpen, team) {
  const cell = row.insertCell();
  if (!onOpen) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'desktop-row-action';
  button.textContent = '상세';
  button.setAttribute('aria-label', (drug.name || '이름 미입력') + ' 상세');
  button.addEventListener('click', event => onOpen(drug.id, event, team));
  cell.append(button);
}

function renderQueue(queue, rows, currentTeam, onOpen) {
  const table = queue.querySelector('table');
  const empty = queue.querySelector('.desktop-queue-empty');
  const body = table.tBodies[0];
  const key = JSON.stringify([currentTeam, rows.map(({ drug, team, days }) => [team, drug.id, drug.name, drug.loc, drug.exp, days])]);
  if (body.dataset.key === key) return;
  body.dataset.key = key;
  table.hidden = rows.length === 0;
  empty.hidden = rows.length > 0;
  body.replaceChildren();
  for (const { drug, team, days } of rows) {
    const name = drug.name || '이름 미입력';
    const row = body.insertRow();
    const nameCell = addTextCell(row, name, 'desktop-queue-name');
    const teamLabel = document.createElement('small');
    teamLabel.textContent = teamName(team);
    nameCell.append(teamLabel);
    addTextCell(row, drug.loc || '위치 미입력', 'desktop-queue-location');
    const dateCell = addTextCell(row, drug.exp || '–', 'desktop-queue-date');
    const remaining = document.createElement('strong');
    remaining.textContent = days === 0 ? '오늘 만료' : days + '일 남음';
    dateCell.append(remaining);
    if (onOpen) addDetailCell(row, drug, onOpen, team);
  }
}

function renderWeeklyTable(body, rows, team, onOpen) {
  const content = document.createDocumentFragment();
  for (const { team: rowTeam, drug, days, label, expired } of rows) {
    const name = drug.name || '이름 미입력';
    const row = document.createElement('tr');
    addTextCell(row, teamName(rowTeam), 'desktop-weekly-team');
    addTextCell(row, name, 'desktop-queue-name');
    addTextCell(row, drug.loc || '위치 미입력', 'desktop-queue-location');
    const dateCell = addTextCell(row, drug.exp, 'desktop-queue-date');
    const remaining = document.createElement('span');
    remaining.textContent = expired ? Math.abs(days) + '일 경과' : days === 0 ? '오늘 만료' : days + '일 남음';
    dateCell.append(remaining);
    const badge = addTextCell(row, label, label ? 'desktop-weekly-annotation' : '');
    if (expired) badge.classList.add('desktop-weekly-expired');
    if (onOpen) addDetailCell(row, drug, onOpen, rowTeam);
    content.append(row);
  }
  body.replaceChildren(content);
}

function installSoundSettings(settingsTab, refresh) {
  const panel = document.createElement('section');
  panel.className = 'desktop-sound-panel';
  panel.setAttribute('aria-labelledby', 'desktop-sound-heading');
  const counts = COUNT_OPTIONS.map(count => `<option value="${count}">${count}회</option>`).join('');
  panel.innerHTML = `
    <h2 id="desktop-sound-heading">주간 알림 설정</h2>
    <p>아래 설정은 이 PC에 자동으로 저장됩니다.</p>
    <label class="desktop-alert-switch"><input type="checkbox" role="switch" id="desktop-alert-enabled"> 이 PC의 주간 알림</label>
    <p id="desktop-alert-enabled-status" role="status"></p>
    <div class="desktop-sound-controls">
      <label>알림음
        <select id="desktop-sound">
          <option value="chime">차임</option><option value="beep">삐 소리</option><option value="bell">벨</option>
          <option value="digital">두 음 알림</option><option value="marimba">마림바</option><option value="soft">부드러운 알림</option>
          <option value="pulse">세 번 짧게</option><option value="bright">밝은 멜로디</option><option value="off">소리 끄기</option>
        </select>
      </label>
      <label for="desktop-volume">음량
        <output id="desktop-volume-value" for="desktop-volume"></output>
        <input type="range" id="desktop-volume" min="0" max="100" step="1">
      </label>
      <label>한 번 알릴 때 연속 재생<select id="desktop-repeat">${counts}</select></label>
      <label>목요일 하루 알림 횟수<select id="desktop-daily-count">${counts}</select></label>
      <button class="desktop-link desktop-sound-test" id="desktop-sound-test" type="button">알림음 듣기</button>
    </div>
    <fieldset class="desktop-alert-time-settings">
      <legend>목요일 알림 시간 (한국 시간)</legend>
      <div id="desktop-alert-times"></div>
      <p id="desktop-alert-time-status" role="status"></p>
    </fieldset>
    <p id="desktop-alert-hours"></p>
    <p class="desktop-sound-feedback" role="status"></p>
    <div class="desktop-startup-controls" hidden>
      <label><input type="checkbox" id="desktop-startup" disabled> Windows 로그인 시 자동 실행</label>
      <p>알림 영역에서 시작하며, 알림 시간이 되면 주간 목록을 엽니다.</p>
      <p class="desktop-startup-feedback" role="status"></p>
    </div>`;
  settingsTab.prepend(panel);
  const sound = panel.querySelector('#desktop-sound');
  const alertEnabled = panel.querySelector('#desktop-alert-enabled');
  const alertStatus = panel.querySelector('#desktop-alert-enabled-status');
  alertEnabled.checked = readLocal(ALERT_ENABLED_KEY) !== false;
  const volume = panel.querySelector('#desktop-volume');
  const repeat = panel.querySelector('#desktop-repeat');
  const daily = panel.querySelector('#desktop-daily-count');
  const volumeOutput = panel.querySelector('output');
  const hours = panel.querySelector('#desktop-alert-hours');
  const timeFields = panel.querySelector('#desktop-alert-times');
  const timeStatus = panel.querySelector('#desktop-alert-time-status');
  const preview = panel.querySelector('#desktop-sound-test');
  const message = panel.querySelector('.desktop-sound-feedback');
  const startup = panel.querySelector('#desktop-startup');
  const startupControls = panel.querySelector('.desktop-startup-controls');
  const startupFeedback = panel.querySelector('.desktop-startup-feedback');
  const bridge = window.chrome?.webview;
  const saved = readLocal(SOUND_KEY);
  sound.value = saved?.sound === 'off' || Object.hasOwn(CHIMES, saved?.sound) ? saved.sound : 'chime';
  volume.value = Number.isFinite(saved?.volume) ? saved.volume : 60;
  repeat.value = COUNT_OPTIONS.includes(saved?.repeat) ? saved.repeat : 1;
  let activeTimes = normalizeAlertTimes(saved?.times) ?? normalizeAlertTimes(saved?.daily) ?? ['09:00'];
  let timeInputs = [];
  daily.value = activeTimes.length;
  let audioContext;
  const activeOscillators = new Set();
  let nativeReady = false;
  let startupTimer;

  function updateControls(save = true) {
    volumeOutput.value = volume.value + '%';
    volume.disabled = sound.value === 'off';
    repeat.disabled = volume.disabled;
    preview.disabled = !alertEnabled.checked || volume.disabled || Number(volume.value) === 0;
    alertStatus.textContent = alertEnabled.checked
      ? '켜짐 · 이 PC에서 주간 알림 팝업과 소리로 알립니다.'
      : '꺼짐 · 이 PC의 자동 팝업과 소리를 멈춥니다. 주간 목록은 직접 열 수 있습니다.';
    hours.textContent = '저장된 알림 시간 · 목요일 ' + activeTimes.join(' · ') + ' (한국 시간)';
    message.textContent = '';
    if (save) writeLocal(SOUND_KEY, {
      sound: sound.value, volume: Number(volume.value), repeat: Number(repeat.value),
      daily: activeTimes.length, times: activeTimes
    });
  }

  function saveTimes() {
    const nextTimes = normalizeAlertTimes(timeInputs.map(input => input.value));
    const valid = Boolean(nextTimes);
    for (const input of timeInputs) input.setAttribute('aria-invalid', String(!valid));
    timeStatus.textContent = valid ? '' : '알림 시간을 빠짐없이 서로 다르게 입력해 주세요. 저장된 시간으로 알립니다.';
    if (!valid) return;
    activeTimes = nextTimes;
    updateControls();
    refresh();
  }

  function showTimes(values) {
    timeInputs = values.map((value, index) => {
      const label = document.createElement('label');
      label.textContent = (index + 1) + '번째 알림';
      const input = document.createElement('input');
      input.type = 'time';
      input.step = '60';
      input.required = true;
      input.value = value;
      input.setAttribute('aria-describedby', 'desktop-alert-time-status');
      input.addEventListener('change', saveTimes);
      label.append(input);
      return input;
    });
    timeFields.replaceChildren(...timeInputs.map(input => input.parentElement));
  }

  async function play() {
    if (preview.disabled) return;
    const level = Number(volume.value) / 100;
    const times = Number(repeat.value);
    if (nativeReady) {
      POST({ type: 'expiry-alert', sound: sound.value, volume: level, repeat: times });
      return;
    }
    if (bridge && times === 1 && ['beep', 'chime', 'bell'].includes(sound.value)) {
      POST({ type: 'expiry-alert', sound: sound.value, volume: level });
      return;
    }
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') await audioContext.resume();
    if (preview.disabled) return;
    const notes = CHIMES[sound.value];
    const spacing = notes.at(-1)[1] + notes.at(-1)[2] + .32;
    const start = audioContext.currentTime + .01;
    for (let index = 0; index < times; index++) {
      for (const [frequency, offset, duration] of notes) {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const at = start + offset + index * spacing;
        oscillator.type = sound.value === 'bell' ? 'triangle' : 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(.0001, at);
        gain.gain.exponentialRampToValueAtTime(Math.max(.0002, .23 * level), at + .016);
        gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
        oscillator.connect(gain).connect(audioContext.destination);
        activeOscillators.add(oscillator);
        oscillator.onended = () => activeOscillators.delete(oscillator);
        oscillator.start(at);
        oscillator.stop(at + duration);
      }
    }
  }

  alertEnabled.addEventListener('change', () => {
    writeLocal(ALERT_ENABLED_KEY, alertEnabled.checked);
    if (!alertEnabled.checked) {
      POST({ type: 'expiry-alert-stop' });
      for (const oscillator of activeOscillators) {
        try { oscillator.stop(); } catch {}
      }
      activeOscillators.clear();
    }
    updateControls(false);
    refresh();
  });

  for (const control of [sound, repeat]) control.addEventListener('change', () => updateControls());
  daily.addEventListener('change', () => {
    const values = activeTimes.slice(0, Number(daily.value));
    while (values.length < Number(daily.value)) {
      const [hour, minute] = values.at(-1).split(':').map(Number);
      let minutes = (hour * 60 + minute + 120) % 1440;
      let time;
      do {
        time = String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
        minutes = (minutes + 1) % 1440;
      } while (values.includes(time));
      values.push(time);
    }
    showTimes(values);
    saveTimes();
  });
  volume.addEventListener('input', () => updateControls());
  preview.addEventListener('click', () => {
    message.textContent = '';
    play().catch(() => { message.textContent = '알림음을 재생할 수 없습니다.'; });
  });
  startup.addEventListener('change', () => {
    startup.disabled = true;
    startupFeedback.textContent = 'Windows 설정에 저장 중…';
    startupTimer = setTimeout(() => {
      startup.disabled = false;
      startupFeedback.textContent = '자동 실행 설정을 확인해 주세요.';
      POST({ type: 'expiry-startup-get' });
    }, 2500);
    POST({ type: 'expiry-startup-set', enabled: startup.checked });
  });
  if (bridge) {
    bridge.addEventListener('message', ({ data }) => {
      if (data?.type === 'expiry-clock') refresh();
      if (data?.type !== 'expiry-startup' || typeof data.enabled !== 'boolean') return;
      clearTimeout(startupTimer);
      nativeReady = true;
      startupControls.hidden = false;
      startup.checked = data.enabled;
        const parentManaged = data.managedBy === 'parent';
        startup.closest('label').hidden = parentManaged;
        startupControls.querySelector('p').hidden = parentManaged;
        startup.disabled = parentManaged;
        startupFeedback.textContent = parentManaged ? 'Windows 자동 실행은 주문처찾기 설정 → 자동 실행에서 관리합니다.'
          : data.error ? '자동 실행 설정을 저장하지 못했습니다. 다시 시도해 주세요.' : '';
    });
    POST({ type: 'expiry-startup-get' });
  }
  showTimes(activeTimes);
  updateControls(false);
  return { play, canPlay: () => nativeReady || Boolean(bridge && Number(repeat.value) === 1 && ['beep', 'chime', 'bell'].includes(sound.value))
    || Boolean(navigator.userActivation?.hasBeenActive), enabled: () => !preview.disabled,
    notificationsEnabled: () => alertEnabled.checked, times: () => activeTimes };
}

export function initDesktop({ onScan, setFilter, onOpen, onPrint, onTeamFilter, onListOptionsChange, formatThreshold }) {
  const main = document.getElementById('main-app');
  const content = main.querySelector('.content');
  const listTab = document.getElementById('tab-list');
  const drugList = document.getElementById('drug-list');
  const filters = listTab.querySelector('.filter-row');
  const settingsTab = document.getElementById('tab-settings');
  document.body.classList.add('expiry-desktop');
  const headerTop = main.querySelector('.header-top');
  headerTop.insertBefore(main.querySelector('.header > .tabs'), headerTop.querySelector('.header-right'));
  const loginHelp = document.createElement('p');
  loginHelp.className = 'desktop-login-help';
  loginHelp.textContent = '이 PC에서 한 번 입장하면 다음 실행부터 자동으로 입장합니다.';
  document.querySelector('.login-sub').append(loginHelp);

  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./desktop.css?layout=list-controls-v1', import.meta.url).href;
  document.head.append(stylesheet);

  const scanner = document.createElement('section');
  scanner.className = 'desktop-scanner';
  scanner.setAttribute('aria-labelledby', 'desktop-scan-label');
  scanner.innerHTML = `
    <form class="desktop-scan-form" id="desktop-scan-form">
      <label for="desktop-scan-input" id="desktop-scan-label">바코드 스캔</label>
      <input type="text" id="desktop-scan-input" autocomplete="off" spellcheck="false" autocapitalize="off"
        placeholder="이 칸에 스캔하거나 Ctrl+V로 코드 붙여넣기" aria-describedby="desktop-scan-hint desktop-scan-status">
      <button type="submit" class="desktop-scan-submit">읽기</button>
    </form>
    <p id="desktop-scan-hint" class="desktop-scan-hint">한글·영문 상태 모두 스캔할 수 있습니다. USB 스캐너는 키보드(HID) 모드와 Enter 접미사로 설정하세요.</p>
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
      <h2 id="desktop-overview-title">유효기간 현황</h2>
      ${teamButtons('desktop-dashboard-teams', '대시보드 팀')}
      <form class="desktop-list-search" role="search" aria-label="등록 품목 검색">
        <i class="ti ti-search" aria-hidden="true"></i>
        <input id="desktop-drug-search" type="search" aria-label="약품명 검색" aria-controls="drug-list"
          placeholder="약품명 검색" autocomplete="off" spellcheck="false">
        <button type="button" class="icon-btn" aria-label="검색어 지우기" title="검색어 지우기" hidden>×</button>
      </form>
      <time class="desktop-today"></time>
    </div>
    <p class="desktop-team-status" role="status" hidden></p>
    <button type="button" class="desktop-weekly-card" id="desktop-weekly-open" aria-haspopup="dialog"
      aria-controls="desktop-weekly-dialog">
      <i class="ti ti-bell-ringing" aria-hidden="true"></i>
      <span><strong>목요일 주간 알림</strong><small id="desktop-weekly-summary">현황 동기화 중…</small></span>
      <span class="desktop-weekly-cta">목록 보기 <i class="ti ti-chevron-right" aria-hidden="true"></i></span>
    </button>
    <div class="desktop-counts" role="group" aria-label="유효기간 상태 필터">
      ${STATUS_NAMES.map(statusButton).join('')}
    </div>
    <div class="desktop-queues">
      ${queueMarkup('danger', '긴급', onOpen)}
      ${queueMarkup('warn', '주의', onOpen)}
    </div>`;
  listTab.insertBefore(dashboard, filters);
  const todayLabel = dashboard.querySelector('time');
  const dashboardTeams = dashboard.querySelector('#desktop-dashboard-teams');
  const dashboardScope = bindTeamButtons(dashboardTeams, DASHBOARD_TEAM_KEY, onTeamFilter);
  const teamStatus = dashboard.querySelector('.desktop-team-status');
  const weeklyButton = dashboard.querySelector('#desktop-weekly-open');
  const weeklySummary = dashboard.querySelector('#desktop-weekly-summary');

  const weeklyDialog = document.createElement('dialog');
  weeklyDialog.className = 'desktop-weekly-dialog';
  weeklyDialog.id = 'desktop-weekly-dialog';
  weeklyDialog.setAttribute('aria-labelledby', 'desktop-weekly-dialog-title');
  weeklyDialog.innerHTML = `
    <header>
      <div>
        <h2 id="desktop-weekly-dialog-title">목요일 유효기간 알림</h2>
        <p id="desktop-weekly-date"></p>
      </div>
      <button type="button" class="desktop-link" id="desktop-weekly-close" autofocus>알림 닫기</button>
    </header>
    ${teamButtons('desktop-weekly-teams', '주간 알림 팀')}
    <p id="desktop-weekly-state" role="status">현황 동기화 중…</p>
    <div class="desktop-weekly-scroll" role="region" aria-label="목요일 주간 알림 품목" tabindex="0" hidden>
      <table>
        <thead><tr>
          <th scope="col">팀</th><th scope="col">품목</th><th scope="col">보관 위치</th>
          <th scope="col">유효기간</th><th scope="col">지난주 이력</th>
          ${onOpen ? '<th scope="col"><span class="desktop-visually-hidden">상세</span></th>' : ''}
        </tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <button type="button" class="desktop-link" id="desktop-weekly-more" hidden>목록 더 보기</button>`;
  const weeklyTeams = weeklyDialog.querySelector('#desktop-weekly-teams');
  const weeklyDate = weeklyDialog.querySelector('#desktop-weekly-date');
  const weeklyStatus = weeklyDialog.querySelector('#desktop-weekly-state');
  const weeklyScroll = weeklyDialog.querySelector('.desktop-weekly-scroll');
  const weeklyBody = weeklyDialog.querySelector('tbody');
  const weeklyMore = weeklyDialog.querySelector('#desktop-weekly-more');
  const weeklyScope = bindTeamButtons(weeklyTeams, WEEKLY_TEAM_KEY, () => {
    weeklyLimit = REPORT_PAGE_SIZE;
    weeklyScroll.scrollTop = 0;
    mountWeeklyTable();
  });
  let weeklyLimit = REPORT_PAGE_SIZE;
  weeklyMore.addEventListener('click', () => {
    weeklyLimit += REPORT_PAGE_SIZE;
    mountWeeklyTable();
    if (weeklyMore.hidden) weeklyScroll.focus({ preventScroll: true });
  });
  weeklyDialog.querySelector('#desktop-weekly-close').addEventListener('click', () => weeklyDialog.close());
  weeklyDialog.addEventListener('close', () => {
    if (!weeklyDialog.open) mountWeeklyTable();
  });
  function openWeekly(scheduled = false) {
    if (!weeklyDialog.open || scheduled) {
      weeklyScope.show();
      weeklyLimit = REPORT_PAGE_SIZE;
      weeklyScroll.scrollTop = 0;
    }
    if (!weeklyDialog.open) weeklyDialog.showModal();
    mountWeeklyTable();
  }
  weeklyButton.addEventListener('click', () => openWeekly());
  main.append(weeklyDialog);
  const openWeeklyDrug = onOpen && ((id, event, team) => {
    weeklyDialog.close();
    onOpen(id, event, team);
  });
  const counts = dashboard.querySelectorAll('.desktop-count');
  const queues = dashboard.querySelectorAll('.desktop-queue');
  const listHeading = document.createElement('h2');
  listHeading.className = 'desktop-list-heading';
  listHeading.tabIndex = -1;
  listHeading.textContent = '등록 품목';
  const resultCount = document.createElement('span');
  resultCount.className = 'desktop-search-count';
  resultCount.setAttribute('role', 'status');
  listHeading.append(resultCount);
  const listTools = document.createElement('div');
  listTools.className = 'desktop-list-tools';
  listTools.append(listHeading);
  const printButton = document.createElement('button');
  printButton.type = 'button';
  printButton.className = 'desktop-link';
  printButton.textContent = '목록 인쇄';
  printButton.title = '현재 검색·필터·정렬 순서로 목록 인쇄 · 프린터 선택';
  printButton.disabled = true;
  printButton.addEventListener('click', () => onPrint?.({
    teamLabel: TEAM_SCOPES[dashboardScope.get()] || teamName(currentTeamData?.team),
    statusLabel: STATUS_LABELS[currentTeamData?.filter] || '전체'
  }));
  listTools.append(printButton);
  listTab.insertBefore(listTools, filters);

  const sortControls = document.createElement('div');
  sortControls.className = 'desktop-list-sort';
  sortControls.setAttribute('role', 'group');
  sortControls.setAttribute('aria-label', '목록 정렬');
  sortControls.innerHTML = `
    <select class="desktop-link" aria-label="정렬 기준" aria-controls="drug-list">
      <option value="expiry">기한순</option>
      <option value="name">가나다순</option>
    </select>
    <button type="button" class="desktop-link" id="desktop-sort-direction" aria-controls="drug-list"></button>`;
  filters.append(sortControls);
  const sortBy = sortControls.querySelector('select');
  const sortDirection = sortControls.querySelector('button');
  const savedSort = readLocal(LIST_SORT_KEY);
  sortBy.value = savedSort?.sortBy === 'name' ? 'name' : 'expiry';
  let descending = savedSort?.descending === true;
  function paintSortDirection() {
    sortDirection.textContent = descending ? '↓ 내림차순' : '↑ 오름차순';
    sortDirection.title = descending ? '오름차순으로 전환' : '내림차순으로 전환';
  }
  function saveSort() {
    paintSortDirection();
    writeLocal(LIST_SORT_KEY, { sortBy: sortBy.value, descending });
    onListOptionsChange();
  }
  sortBy.addEventListener('change', saveSort);
  sortDirection.addEventListener('click', () => {
    descending = !descending;
    saveSort();
  });
  paintSortDirection();

  const search = dashboard.querySelector('.desktop-list-search');
  const searchInput = search.querySelector('input');
  const clearSearch = search.querySelector('button');
  const queueSection = dashboard.querySelector('.desktop-queues');
  function paintSearch() {
    clearSearch.hidden = !searchInput.value;
    queueSection.hidden = Boolean(searchInput.value.trim());
  }
  searchInput.addEventListener('input', () => {
    paintSearch();
    onListOptionsChange();
  });
  clearSearch.addEventListener('click', () => {
    searchInput.value = '';
    paintSearch();
    onListOptionsChange();
    searchInput.focus();
  });

  function focusRegisteredList() {
    listHeading.focus({ preventScroll: true });
    listHeading.scrollIntoView({ block: 'start' });
  }
  search.addEventListener('submit', event => {
    event.preventDefault();
    focusRegisteredList();
  });

  dashboard.addEventListener('click', event => {
    const button = event.target.closest('[data-desktop-filter]');
    if (!button) return;
    setFilter(button.dataset.desktopFilter);
    focusRegisteredList();
  });

  let scanning = false;
  let scanGeneration = 0;
  async function readScan(event) {
    event.preventDefault();
    const raw = input.value;
    if (scanning || !raw.trim()) return;
    const generation = ++scanGeneration;
    scanning = true;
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
    submit.disabled = false;
    scanStatus.dataset.kind = result.kind;
    scanStatus.textContent = result.message;
    if (result.kind !== 'error') input.value = '';
    else if (document.activeElement === input) input.select();
  }

  form.addEventListener('submit', readScan);
  input.addEventListener('input', () => { scanStatus.textContent = ''; });
  bindScannerInput(input, { onSubmit: readScan, isBusy: () => scanning });

  const weeklyHistory = new Map();
  let currentTeamData;
  let combinedEntries;
  let dashboardRows;
  let cachedWeeklyReport;
  let activeWeeklyReport;
  let mountedWeeklyReport;
  let weeklyTimer;
  let waitingForGesture = false;
  let lastDelivery = readLocal(WEEKLY_ALERT_KEY);
  const audio = installSoundSettings(settingsTab, refreshWeekly);

  document.addEventListener('click', () => { if (waitingForGesture) refreshWeekly(); });
  document.addEventListener('keydown', event => { if (waitingForGesture && event.key !== 'Tab') refreshWeekly(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWeekly(); });
  window.addEventListener('focus', refreshWeekly);

  function mountWeeklyTable() {
    const report = weeklyDialog.open ? activeWeeklyReport : undefined;
    const scope = weeklyScope.get();
    if (mountedWeeklyReport && mountedWeeklyReport.report === report && mountedWeeklyReport.scope === scope
      && mountedWeeklyReport.limit === weeklyLimit) return;
    mountedWeeklyReport = { report, scope, limit: weeklyLimit };
    const rows = report ? (scope === 'all' ? report.rows : report.byTeam[scope]) : EMPTY;
    const visibleRows = rows.slice(0, weeklyLimit);
    weeklyScroll.hidden = rows.length === 0;
    weeklyMore.hidden = rows.length <= weeklyLimit;
    if (!weeklyMore.hidden) {
      weeklyMore.textContent = `목록 더 보기 · ${weeklyLimit.toLocaleString('ko-KR')}/${rows.length.toLocaleString('ko-KR')}개`;
    }
    if (report) {
      const prefix = report.ready ? '' : '저장된 기록 · ';
      const count = rows.length.toLocaleString('ko-KR');
      weeklyStatus.textContent = rows.length
        ? prefix + count + '개 · 6개월 이내 만료 예정 및 지난주 만료 품목'
        : prefix + '선택한 범위에 알림 대상 품목이 없습니다.';
    }
    renderWeeklyTable(weeklyBody, visibleRows, report?.team, openWeeklyDrug);
  }

  function refreshWeekly() {
    clearTimeout(weeklyTimer);
    waitingForGesture = false;
    if (!currentTeamData?.team) return;
    const now = Date.now();
    const times = audio.times();
    const schedule = weeklySchedule(now, times[0]);
    const persisted = readLocal(WEEKLY_ALERT_KEY);
    const previousDelivery = persisted ?? lastDelivery;
    const alert = weeklyAlert(now, schedule, times, previousDelivery);
    const alertsEnabled = audio.notificationsEnabled();
    if (alertsEnabled) weeklyTimer = setTimeout(refreshWeekly, Math.max(100, alert.nextAt - now + 20));
    const { team, entries, ready, loaded, otherEntries, otherReady, otherUnavailable } = currentTeamData;
    const acrossTeams = Object.hasOwn(TEAM_NAMES, team);
    const dateText = schedule.date.replaceAll('-', '.') + ' ' + times[0] + ' 기준';
    if (weeklyDate.textContent !== dateText) weeklyDate.textContent = dateText;
    if (!loaded || (acrossTeams && !otherEntries)) {
      const summary = otherUnavailable ? '동기화 확인 필요' : '현황 동기화 중…';
      if (weeklySummary.textContent !== summary) weeklySummary.textContent = summary;
      weeklyStatus.textContent = otherUnavailable ? '다른 팀 현황을 불러올 수 없습니다.' : '팀 현황을 불러오는 중입니다.';
      activeWeeklyReport = undefined;
      mountWeeklyTable();
      return;
    }
    const isReady = ready && (!acrossTeams || otherReady);
    const storageKey = 'expiry_desktop_weekly_' + (acrossTeams ? 'Q1_Q2' : team);
    if (!weeklyHistory.has(storageKey)) weeklyHistory.set(storageKey, readLocal(storageKey) || {});
    const history = weeklyHistory.get(storageKey);
    const previousIds = history[schedule.previousDate];

    if (cachedWeeklyReport?.dueAt !== schedule.dueAt || cachedWeeklyReport.team !== team
      || cachedWeeklyReport.entries !== entries || cachedWeeklyReport.otherEntries !== otherEntries) {
      const groups = [{ team, entries }];
      if (acrossTeams) groups.push({ team: currentTeamData.otherTeam, entries: otherEntries });
      const rows = weeklyRows(groups, schedule, Array.isArray(previousIds) ? new Set(previousIds) : null);
      const byTeam = { Q1: [], Q2: [] };
      for (const row of rows) if (Object.hasOwn(byTeam, row.team)) byTeam[row.team].push(row);
      cachedWeeklyReport = { date: schedule.date, dueAt: schedule.dueAt, team, entries, otherEntries, rows, byTeam };
    }
    const { rows } = cachedWeeklyReport;
    if (activeWeeklyReport?.source !== cachedWeeklyReport || activeWeeklyReport.ready !== isReady
      || activeWeeklyReport.alertsEnabled !== alertsEnabled) {
      activeWeeklyReport = { source: cachedWeeklyReport, ...cachedWeeklyReport, ready: isReady, alertsEnabled };
      weeklySummary.textContent = weeklyDate.textContent + ' · ' + rows.length.toLocaleString('ko-KR') + '개'
        + (isReady ? '' : ' · 저장된 기록') + (alertsEnabled ? '' : ' · 알림 꺼짐');
      mountWeeklyTable();
    }
    const notificationScope = weeklyScope.get();
    const alertRows = notificationScope === 'all' ? rows : cachedWeeklyReport.byTeam[notificationScope] ?? EMPTY;
    if (!alertsEnabled || !isReady || !alertRows.length || alert.slot === null) return;
    waitingForGesture = audio.enabled() && !audio.canPlay();
    if (waitingForGesture) return;

    lastDelivery = weeklyDelivery(schedule.date, times, alert.slot, previousDelivery);
    writeLocal(WEEKLY_ALERT_KEY, lastDelivery);
    const currentIds = history[schedule.date];
    const notifiedIds = new Set(Array.isArray(currentIds) ? currentIds : EMPTY);
    for (const row of alertRows) notifiedIds.add(row.key);
    const nextHistory = { [schedule.date]: [...notifiedIds] };
    if (Array.isArray(previousIds)) nextHistory[schedule.previousDate] = previousIds;
    weeklyHistory.set(storageKey, nextHistory);
    writeLocal(storageKey, nextHistory);
    openWeekly(true);
    POST({ type: 'expiry-show-weekly' });
    audio.play().catch(() => {});
  }

  function setTeams(team, acrossTeams) {
    dashboardTeams.hidden = !acrossTeams;
    weeklyTeams.hidden = !acrossTeams;
    dashboardScope.show();
    weeklyScope.show();
    currentTeamData = { team };
  }

  function render(entries, options) {
    const previous = currentTeamData;
    const { team, today, filter, ready, loaded, otherTeam, otherEntries, otherUnavailable, otherReady, teamThresholds, otherThresholds } = options;
    currentTeamData = { ...options, entries };
    if (previous?.today !== today) {
      todayLabel.dateTime = today;
      todayLabel.textContent = today.replaceAll('-', '.') + ' 기준';
    }

    const scope = dashboardScope.get();
    if (previous?.entries !== entries || previous.otherEntries !== otherEntries) {
      combinedEntries = otherEntries?.length ? entries.concat(otherEntries) : entries;
    }
    const chosen = scope === 'all' ? combinedEntries : scope === team ? entries : otherEntries ?? EMPTY;
    const waitingForCurrent = scope !== otherTeam && !loaded;
    const waitingForOther = otherTeam && scope !== team && !otherEntries;
    printButton.disabled = !onPrint || waitingForCurrent || Boolean(waitingForOther);
    const refreshing = !waitingForCurrent && !waitingForOther
      && ((scope !== otherTeam && !ready) || (otherTeam && scope !== team && !otherReady));
    const message = waitingForOther && otherUnavailable ? teamName(otherTeam) + ' 현황을 불러올 수 없습니다.'
      : waitingForOther ? teamName(otherTeam) + ' 현황 동기화 중…'
      : waitingForCurrent ? teamName(team) + ' 현황 동기화 중…'
      : refreshing ? '저장된 목록 · 최신 기록 확인 중' : '';
    teamStatus.hidden = !message;
    if (teamStatus.textContent !== message) teamStatus.textContent = message;

    if (previous?.scope !== scope || previous.teamThresholds !== teamThresholds || previous.otherThresholds !== otherThresholds) {
      const knownTeams = [{ team, settings: teamThresholds }];
      if (otherTeam) knownTeams.push({ team: otherTeam, settings: otherThresholds });
      knownTeams.sort((a, b) => a.team.localeCompare(b.team));
      queues.forEach(queue => {
        const status = queue.dataset.desktopQueue;
        const scopeTeams = knownTeams.filter(item => scope === 'all' || item.team === scope);
        queue.querySelector('.desktop-queue-range').textContent = scopeTeams.map(item => {
          const limit = formatThreshold(item.settings[status]);
          return (scopeTeams.length > 1 ? teamName(item.team) + ' ' : '') + limit + ' 이내';
        }).join(' · ');
      });
    }
    currentTeamData.scope = scope;

    if (dashboardRows !== chosen || previous?.team !== team) {
      dashboardRows = chosen;
      const firstDue = { danger: [], warn: [] };
      const totals = countStatuses(chosen, firstDue);
      counts.forEach(button => {
        const value = totals[button.dataset.desktopFilter].toLocaleString('ko-KR');
        const counter = button.querySelector('strong');
        if (counter.textContent !== value) counter.textContent = value;
      });
      queues.forEach(queue => renderQueue(queue, firstDue[queue.dataset.desktopQueue], team, onOpen));
    }
    if (previous?.filter !== filter) counts.forEach(button => {
      const value = String(button.dataset.desktopFilter === filter);
      if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
    });
    refreshWeekly();
    return chosen;
  }

  function reset() {
    scanGeneration++;
    scanning = false;
    input.value = '';
    submit.disabled = false;
    scanStatus.textContent = '';
    scanStatus.dataset.kind = '';
    searchInput.value = '';
    paintSearch();
    setTeams('', false);
    clearTimeout(weeklyTimer);
    if (weeklyDialog.open) weeklyDialog.close();
    weeklySummary.textContent = '현황 동기화 중…';
    weeklyDate.textContent = '';
    weeklyStatus.textContent = '현황 동기화 중…';
    activeWeeklyReport = undefined;
    cachedWeeklyReport = undefined;
    mountWeeklyTable();
  }

  return {
    render, reset, setTeams, teamName,
    getListOptions: () => ({ query: searchInput.value, sortBy: sortBy.value, descending }),
    showSearchCount: count => {
      const message = count == null ? '' : `검색 결과 ${count.toLocaleString('ko-KR')}개`;
      if (resultCount.textContent !== message) resultCount.textContent = message;
    }
  };
}
