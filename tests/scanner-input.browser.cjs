// Exercise the real desktop scanner and product form without writing pharmacy data.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const root = path.resolve(__dirname, '..'), live = process.env.EXPIRY_LIVE === '1';
const origin = live ? 'https://asitiso.github.io' : 'https://expiry.test';
const db = `
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const getDoc=async()=>({exists:()=>true});
export const addDoc=()=>{throw Error('Scanner tests must not save products');};
export const updateDoc=addDoc;export const deleteDoc=addDoc;export const setDoc=addDoc;export const writeBatch=addDoc;
export const onSnapshot=(ref,opts,next)=>{const cb=typeof opts==='function'?opts:next;
 if(ref.length===2)cb({data:()=>({})});else cb({docs:[],metadata:{fromCache:false,hasPendingWrites:false}});return()=>{};};`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], timezoneId: 'Asia/Seoul' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('pharmacy_session', JSON.stringify({ team: 'Q1', user: '스캐너 합성 검증' }));
      localStorage.setItem('expiry_desktop_alert_enabled', 'false');
    });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
      if (url.origin === origin) {
        if (live) return route.continue();
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
        const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
        return route.fulfill({ contentType: mime[path.extname(file)] || 'text/plain', body: fs.readFileSync(file) });
      }
      if (url.pathname.endsWith('firebase-app.js')) return route.fulfill({ headers, contentType: 'application/javascript', body: 'export const initializeApp=()=>({});' });
      if (url.pathname.endsWith('firebase-firestore.js')) return route.fulfill({ headers, contentType: 'application/javascript', body: db });
      return route.abort();
    });
    await page.goto(origin + (live ? '/expiry/' : '/') + '?desktop=1');
    const scan = page.locator('#desktop-scan-input');
    await scan.waitFor();
    await scan.focus();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'ㅕ', selectionStart: 1, selectionEnd: 1 });
    assert.equal(await scan.inputValue(), '', 'IME composition must not insert Hangul into the scan field after session initialization.');
    const imeKey = options => scan.evaluate((input, options) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Process', keyCode: 229, isComposing: true, ...options }));
    }, options);
    const clear = async () => { await scan.focus(); await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace'); };

    await scan.focus();
    await imeKey({ key: 'ㅕ', code: 'KeyU' });
    await page.keyboard.type(']');
    await imeKey({ key: 'ㅇ', code: 'KeyD' });
    await page.keyboard.type('201088064160752271727030610');
    await imeKey({ key: 'ㄹ', code: 'KeyF', shiftKey: true });
    await page.keyboard.type('00387');
    await imeKey({ code: 'BracketRight', ctrlKey: true });
    await page.keyboard.type('21240040');
    await imeKey({ key: 'ㅁ', code: 'KeyA', shiftKey: true });
    await page.keyboard.type('15905');
    assert.equal(await scan.inputValue(), 'u]d201088064160752271727030610F00387\u001d21240040A15905', 'Korean IME must not drop lot letters or the GS separator.');
    await imeKey({ code: 'Enter' });
    await page.waitForFunction(() => document.querySelector('#inp-name').value === '리토바젯정10/10밀리그램');
    assert.equal(await page.locator('#inp-exp').inputValue(), '20270306');
    assert.equal(await page.locator('#inp-lot').inputValue(), 'F00387');
    console.log('PASS Korean Process/229 keys preserve GS1 product, expiry, lot and scanner Enter.');

    await clear();
    await imeKey({ code: 'KeyD' });
    await page.keyboard.type(']');
    await imeKey({ code: 'KeyE', shiftKey: true });
    await page.keyboard.type('08806581083928');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('#inp-name').value === '트로겐연조엑스(구풍해독탕)');
    assert.equal(await scan.inputValue(), '');
    console.log('PASS retail EAN identifiers and Tab suffix work with Korean IME keys.');

    await clear();
    await page.keyboard.type('u]d201088064160752271727030610F00387');
    await page.keyboard.press('Control+]');
    await page.keyboard.type('21240040A15905');
    await page.keyboard.press('Control+m');
    await page.waitForFunction(() => document.querySelector('#inp-name').value === '리토바젯정10/10밀리그램');
    assert.equal(await page.locator('#inp-lot').inputValue(), 'F00387');
    console.log('PASS ordinary English scanner keys and Ctrl+ASCII GS/CR remain supported.');

    await clear();
    await page.evaluate(() => navigator.clipboard.writeText('d]E08806581083928'));
    await page.keyboard.press('Control+v');
    assert.equal(await scan.inputValue(), 'd]E08806581083928');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('8');
    await page.keyboard.press('Home');
    await page.keyboard.press('Delete');
    await page.keyboard.type('d');
    assert.equal(await scan.inputValue(), 'd]E08806581083928');
    await scan.evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'End', code: 'Numpad1' })));
    assert.equal(await scan.inputValue(), 'd]E08806581083928', 'Numpad navigation with NumLock off must not insert an extra digit.');
    await page.locator('.desktop-scan-submit').click();
    await page.waitForFunction(() => document.querySelector('#inp-name').value === '트로겐연조엑스(구풍해독탕)');
    await page.locator('#inp-name').fill('한글 제품명 직접 수정');
    assert.equal(await page.locator('#inp-name').inputValue(), '한글 제품명 직접 수정');
    await page.getByTitle('나가기', { exact: true }).click();
    await page.locator('#join-code').selectOption('Q1');
    await page.locator('#join-name').fill('다시 입장 검증');
    await page.getByRole('button', { name: '팀 입장', exact: true }).click();
    await scan.waitFor();
    await scan.focus();
    await cdp.send('Input.imeSetComposition', { text: 'ㅕ', selectionStart: 1, selectionEnd: 1 });
    assert.equal(await scan.inputValue(), '', 'Changing the login session must not re-enable Hangul composition in the scanner.');
    assert.deepEqual(errors, []);
    console.log('PASS clipboard paste, editing, Read button and normal Korean product-name entry remain available.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
