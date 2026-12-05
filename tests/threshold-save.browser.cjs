// Run with Chrome and Playwright installed: node tests/threshold-save.browser.cjs
// PLAYWRIGHT_PACKAGE may point to an existing Playwright package directory.
// Firestore is always mocked, including when EXPIRY_LIVE=1 checks deployed assets.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const root = path.resolve(__dirname, '..');
const live = process.env.EXPIRY_LIVE === '1';
const origin = live ? 'https://asitiso.github.io' : 'https://expiry.test';
const appPath = live ? '/expiry/' : '/';
const db = `
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const addDoc=()=>{};export const deleteDoc=()=>{};export const setDoc=()=>{};export const writeBatch=()=>{};
const t=(amount,unit='days')=>({amount,unit});
const initial={Q1:{expiryThresholds:{danger:t(14),warn:t(1,'months'),ok:t(6,'months')}},Q2:{expiryThresholds:{danger:t(6,'months'),warn:t(12,'months'),ok:t(18,'months')}}};
const teams=JSON.parse(localStorage.getItem('mockTeams')||'null')||initial;
const listeners=new Map();
window.mockFirestore={teams,updates:[],delaySnapshot:false,fail:false,remote(team,value){
 teams[team].expiryThresholds=value;localStorage.setItem('mockTeams',JSON.stringify(teams));
 listeners.get(team)?.({data:()=>teams[team]});
}};
export const getDoc=async()=>({exists:()=>true});
export const updateDoc=async(ref,value)=>{
 if(window.mockFirestore.fail)throw new Error('unavailable');
 window.mockFirestore.updates.push({ref,value});Object.assign(teams[ref[1]],value);
 localStorage.setItem('mockTeams',JSON.stringify(teams));
 if(!window.mockFirestore.delaySnapshot)listeners.get(ref[1])?.({data:()=>teams[ref[1]]});
};
export const onSnapshot=(ref,opts,next)=>{
 const cb=typeof opts==='function'?opts:next;
 if(ref.length===2){listeners.set(ref[1],cb);cb({data:()=>teams[ref[1]]});}
 else cb({docs:location.search.includes('many=1') ? Array.from({length:175},(_,i)=>({id:'item-'+i,data:()=>({name:ref[1]+' 긴급 '+i,exp:'2026-12-06',loc:'A1',qty:'1통',lot:'LOT-001'})})).concat([{id:'late',data:()=>({name:'장기 품목',exp:'2031-01-01'})},{id:'unknown',data:()=>({name:'날짜 없는 품목',exp:''})}]) : [{id:'soon',data:()=>({name:ref[1]+' 10일 품목',exp:'2026-12-15'})},{id:'later',data:()=>({name:ref[1]+' 4개월 품목',exp:'2027-04-05'})}],metadata:{fromCache:false,hasPendingWrites:false}});
 return ()=>{};
};`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Seoul' });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+09:00'));
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('pharmacy_session', JSON.stringify({ team: 'Q2', user: '합성 검증' }));
      localStorage.setItem('expiry_desktop_weekly_alert', JSON.stringify({ date: '2026-12-03', slot: 0, deliveredTimes: ['09:00'] }));
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (live) return route.continue();
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
        const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
        return route.fulfill({ contentType: mime[path.extname(file)] || 'text/plain', body: fs.readFileSync(file) });
      }
      const headers = { 'access-control-allow-origin': '*' };
      if (url.pathname.endsWith('firebase-app.js')) return route.fulfill({ headers, contentType: 'application/javascript', body: 'export const initializeApp=()=>({});' });
      if (url.pathname.endsWith('firebase-firestore.js')) return route.fulfill({ headers, contentType: 'application/javascript', body: db });
      return route.abort();
    });
    const card = team => page.locator('.desktop-threshold-team[data-team="' + team + '"]');
    const feedback = team => card(team).locator('.desktop-threshold-feedback');
    const count = status => page.locator('.desktop-count[data-desktop-filter="' + status + '"] strong').textContent();
    const counts = async (danger, warn, ok) => {
      assert.deepEqual(await Promise.all(['danger', 'warn', 'ok'].map(count)), [danger, warn, ok].map(String));
    };
    const tab = name => page.locator('#tab-btn-' + name).click();
    const save = async team => {
      await card(team).locator('button[type="submit"]').click();
      await page.waitForFunction(team => document.querySelector('.desktop-threshold-team[data-team="' + team + '"] .desktop-threshold-feedback').dataset.kind === 'success', team);
    };
    await page.goto(origin + appPath + '?desktop=1');
    await page.locator('.desktop-count').first().waitFor();
    await counts(3, 0, 1);
    await tab('settings');
    await card('Q1').locator('[name="dangerAmount"]').fill('7');
    await save('Q1');
    assert.equal(await feedback('Q1').textContent(), '저장하고 적용했습니다. 긴급 7일 · 주의 1개월 · 양호 6개월');
    await tab('list');
    await counts(2, 1, 1);
    await page.reload();
    await page.locator('.desktop-count').first().waitFor();
    await counts(2, 1, 1);
    console.log('PASS saved criteria update both-team totals and survive reload.');

    await tab('settings');
    await page.evaluate(() => { window.mockFirestore.delaySnapshot = true; });
    await card('Q1').locator('[name="dangerAmount"]').fill('14');
    await save('Q1');
    await tab('list');
    await counts(3, 0, 1);
    await tab('settings');
    await card('Q2').locator('[name="dangerAmount"]').fill('1');
    await card('Q2').locator('[name="warnAmount"]').fill('6');
    await card('Q2').locator('[name="okAmount"]').fill('12');
    await save('Q2');
    assert.equal(await card('Q1').locator('[name="dangerAmount"]').inputValue(), '14');
    assert.equal(await card('Q1').locator('[name="dangerUnit"]').inputValue(), 'days');
    await tab('list');
    await counts(2, 1, 1);
    console.log('PASS both teams apply immediately when snapshot delivery is delayed; the other team stays unchanged.');

    await tab('settings');
    await page.evaluate(() => { window.mockFirestore.fail = true; });
    await card('Q1').locator('[name="dangerAmount"]').fill('7');
    await card('Q1').locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('.desktop-threshold-team[data-team="Q1"] .desktop-threshold-feedback').dataset.kind === 'error');
    assert.match(await feedback('Q1').textContent(), /저장하지 못했습니다/);
    await tab('list');
    await counts(2, 1, 1);
    console.log('PASS a failed save does not change displayed classification or report success.');

    await page.evaluate(() => window.mockFirestore.remote('Q1', {
      danger: { amount: 3, unit: 'days' }, warn: { amount: 2, unit: 'months' }, ok: { amount: 6, unit: 'months' }
    }));
    await counts(1, 2, 1);
    await tab('settings');
    assert.equal(await card('Q1').locator('[name="dangerAmount"]').inputValue(), '7', 'Keep the unsaved draft when a remote update arrives.');
    await page.reload();
    await page.locator('.desktop-count').first().waitFor();
    await tab('list');
    await counts(1, 2, 1);
    await tab('settings');
    assert.equal(await card('Q1').locator('[name="dangerAmount"]').inputValue(), '3');
    assert.equal(await card('Q2').locator('[name="dangerUnit"]').inputValue(), 'months');
    assert.equal(await card('Q2').locator('[name="okAmount"]').inputValue(), '12');
    assert.deepEqual(errors, []);
    console.log('PASS remote criteria refresh totals, preserve drafts, and restore saved units on restart.');

    await page.evaluate(() => { window.print = () => { window.printCalls = (window.printCalls || 0) + 1; }; });
    await tab('list');
    await page.locator('.desktop-count[data-desktop-filter="danger"]').click();
    await page.getByRole('button', { name: '목록 인쇄' }).click();
    assert.equal(await page.locator('#expiry-print-report tbody tr').count(), 1);
    assert.match(await page.locator('#expiry-print-report').textContent(), /긴급/);
    assert.match(await page.locator('#expiry-print-report').textContent(), /Q2 10일 품목/);
    assert.doesNotMatch(await page.locator('#expiry-print-report').textContent(), /4개월 품목/);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    assert.equal(await page.locator('#expiry-print-report').count(), 0);
    console.log('PASS printing uses the selected urgent filter and cleans up after cancel or print.');

    await page.goto(origin + appPath + '?desktop=1&many=1');
    await page.locator('.desktop-count').first().waitFor();
    await page.evaluate(() => { window.print = () => { window.printCalls = (window.printCalls || 0) + 1; }; });
    await page.locator('.desktop-count[data-desktop-filter="danger"]').click();
    assert.ok(await page.locator('#drug-list .drug-card').count() < 350, 'The screen should still be paginated.');
    await page.getByRole('button', { name: '목록 인쇄' }).click();
    assert.equal(await page.locator('#expiry-print-report tbody tr').count(), 350);
    assert.match(await page.locator('#expiry-print-report').textContent(), /LOT-001/);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('#main-app').isVisible(), false);
    assert.equal(await page.locator('#expiry-print-report').isVisible(), true);
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    await page.locator('#desktop-dashboard-teams [data-team="Q1"]').click();
    await page.getByRole('button', { name: '목록 인쇄' }).click();
    assert.equal(await page.locator('#expiry-print-report tbody tr').count(), 175);
    assert.doesNotMatch(await page.locator('#expiry-print-report').textContent(), /일반약/);
    assert.equal(await page.evaluate(() => window.printCalls), 2);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    await page.locator('.desktop-count[data-desktop-filter="all"]').click();
    await page.getByRole('button', { name: '목록 인쇄' }).click();
    assert.equal(await page.locator('#expiry-print-report tbody tr').count(), 177);
    await page.setViewportSize({width:703,height:995});
    await page.emulateMedia({ media: 'print' });
    assert.ok(await page.locator('#expiry-print-report tbody td:last-child').evaluateAll(cells => cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)), 'Long status labels must fit within the printed table.');
    assert.deepEqual(errors, []);
    console.log('PASS print includes all filtered rows beyond pagination and respects the dispensing-team filter.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
