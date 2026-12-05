const STATUS_LABELS = { danger: '긴급', warn: '주의', ok: '양호', expired: '만료', later: '양호 기간 초과', unknown: '확인 필요' };
const TEAM_LABELS = { Q1: '조제약', Q2: '일반약' };

// Construct the report only on demand; the dashboard keeps its paginated DOM.
export function printExpiryList({ rows, teamLabel, statusLabel, today }) {
  document.getElementById('expiry-print-report')?.remove();
  const report = document.createElement('section');
  report.id = 'expiry-print-report';
  report.hidden = true;
  const title = document.createElement('h1');
  title.textContent = '유효기간 목록 · ' + statusLabel;
  const scope = document.createElement('p');
  scope.textContent = teamLabel + ' · ' + today + ' 기준 · ' + rows.length.toLocaleString('ko-KR') + '개';
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const text of ['팀', '품목', '보관 위치', '수량', '사용기한', '남은 기간', '제조번호', '상태']) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = text;
    head.append(cell);
  }
  const body = table.createTBody();
  for (const { drug, team, days, status } of rows) {
    const row = body.insertRow();
    const remaining = !Number.isFinite(days) ? '확인 필요' : days < 0 ? '만료 ' + -days + '일' : days === 0 ? '오늘 만료' : days + '일';
    const values = [TEAM_LABELS[team] || team, drug.name, drug.loc, drug.qty,
      status === 'unknown' ? '확인 필요' : drug.exp, remaining, drug.lot, STATUS_LABELS[status]];
    for (const value of values) row.insertCell().textContent = value || '—';
  }
  report.append(title, scope, table);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.textContent = '해당 품목이 없습니다.';
    report.append(empty);
  }
  document.body.append(report);
  document.body.classList.add('expiry-printing');
  const cleanup = () => {
    report.remove();
    document.body.classList.remove('expiry-printing');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  // WebView2's print dialog includes printer selection and print settings.
  try { window.print(); } catch (error) { cleanup(); throw error; }
}
