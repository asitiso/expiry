// Test the production add form with synthetic stock; never write pharmacy data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..'),live=process.env.EXPIRY_LIVE==='1';
const origin=live?'https://asitiso.github.io':'https://expiry.test';
const db=`
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const getDoc=async()=>({exists:()=>true});export const setDoc=()=>{};export const writeBatch=()=>{};
export const updateDoc=()=>{throw Error('No updates in duplicate tests');};export const deleteDoc=updateDoc;
const data={Q1:{existing:{name:'리토바젯정 10/10밀리그램',exp:'2027-03-06',gtin:'08806416075227',lot:'OLD001',loc:'A1',qty:'2통'},barcodeOnly:{name:'동일 표기 제품',exp:'2027-03-06',gtin:'08806416075227'}},Q2:{retail:{name:'일반약 전용 테스트',exp:'2027-03-06',loc:'B1',qty:'1통'}}};
const listeners=new Map();function emit(team){listeners.get(team)?.({docs:Object.entries(data[team]).map(([id,d])=>({id,data:()=>structuredClone(d)})),metadata:{fromCache:false,hasPendingWrites:false}});}
window.testDb={data,calls:[],hold:false,release:null,fail:false};
export const addDoc=async(ref,value)=>{window.testDb.calls.push({ref,value});if(window.testDb.hold)await new Promise(r=>window.testDb.release=r);if(window.testDb.fail)throw Error('unavailable');const id='added-'+window.testDb.calls.length;data[ref[1]][id]=value;emit(ref[1]);return{id};};
export const onSnapshot=(ref,opts,next)=>{const cb=typeof opts==='function'?opts:next;if(ref.length===2)cb({data:()=>({})});else{listeners.set(ref[1],cb);emit(ref[1]);}return()=>{};};`;

(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({timezoneId:'Asia/Seoul'});page.setDefaultTimeout(5000);
  const errors=[],dialogs=[];let allowDuplicate=false;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async d=>{dialogs.push({type:d.type(),message:d.message()});if(d.type()==='confirm'&&!allowDuplicate)await d.dismiss();else await d.accept();});
  await page.addInitScript(()=>{localStorage.setItem('pharmacy_session',JSON.stringify({team:'Q1',user:'중복 합성 검증'}));localStorage.setItem('expiry_desktop_alert_enabled','false');});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
   if(url.origin===origin&&url.pathname.endsWith('/barcode-image.mjs'))return route.fulfill({contentType:'application/javascript',body:"export const decodeBarcodePhoto=async()=>({gtin:'08806416075227',code:'8806416075227',expiry:'2027-03-06',lot:'F00387',serial:''});"});
   if(url.origin===origin){if(live)return route.continue();const file=path.join(root,url.pathname==='/'?'index.html':url.pathname.slice(1));const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json'};return route.fulfill({contentType:mime[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});}
   if(url.pathname.endsWith('firebase-app.js'))return route.fulfill({headers,contentType:'application/javascript',body:'export const initializeApp=()=>({});'});
   if(url.pathname.endsWith('firebase-firestore.js'))return route.fulfill({headers,contentType:'application/javascript',body:db});
   return route.abort();
  });
  await page.goto(origin+(live?'/expiry/':'/')+'?desktop=1');
  await page.locator('.desktop-count').first().waitFor();
  const save=page.getByRole('button',{name:'저장하기 (팀 공유)',exact:true});
  const fill=async(name,expiry)=>{await page.locator('#tab-btn-add').click();await page.locator('#inp-name').fill(name);await page.locator('#inp-exp').fill(expiry);await page.locator('#inp-lot').fill('NEW002');await page.locator('#inp-loc').fill('C3');await page.locator('#inp-qty').fill('1통');};
  const calls=()=>page.evaluate(()=>window.testDb.calls.length);
  const confirmations=()=>dialogs.filter(d=>d.type==='confirm');

  await fill('리토바젯정10/10밀리그램','20270306');await save.click();
  assert.equal(confirmations().length,1,'Same product and expiry must warn before any write.');
  assert.match(confirmations()[0].message,/A1/);assert.match(confirmations()[0].message,/2통/);assert.match(confirmations()[0].message,/2027-03-06/);
  assert.equal(await calls(),0);assert.equal(await page.locator('#inp-lot').inputValue(),'NEW002');
  console.log('PASS same expiry/name warns even with spacing and a different lot; cancel preserves the form without saving.');

  allowDuplicate=true;await save.click();
  await page.waitForFunction(()=>document.querySelector('#tab-list').classList.contains('active'));
  assert.equal(await calls(),1);assert.deepEqual(await page.evaluate(()=>window.testDb.calls[0].ref),['teams','Q1','drugs']);
  console.log('PASS explicit confirmation permits an intentional extra registration in the current team.');

  const before=confirmations().length;allowDuplicate=false;
  await fill('리토바젯정 10/10밀리그램','20270407');await save.click();
  await page.waitForFunction(()=>document.querySelector('#tab-list').classList.contains('active'));
  await fill('다른 제품','20270306');await save.click();
  await page.waitForFunction(()=>document.querySelector('#tab-list').classList.contains('active'));
  await fill('일반약 전용 테스트','20270306');await save.click();
  await page.waitForFunction(()=>document.querySelector('#tab-list').classList.contains('active'));
  assert.equal(confirmations().length,before);assert.equal(await calls(),4);
  console.log('PASS a different date, different product or stock only in the other classification saves without a false warning.');

  const scan=page.locator('#desktop-scan-input');await scan.focus();
  await page.keyboard.type('u]d201088064160752271727030610F00387');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#inp-name').value==='리토바젯정10/10밀리그램');
  await page.locator('#inp-name').fill('제품명 표기가 바뀐 경우');await save.click();
  assert.equal(confirmations().length,before+1);assert.equal(await calls(),4);
  console.log('PASS an identical barcode and expiry warns even when the displayed name changed.');

  await scan.focus();await page.keyboard.type('d]E08806581083928');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#inp-name').value==='트로겐연조엑스(구풍해독탕)');
  await page.locator('#inp-name').fill('동일 표기 제품');await page.locator('#inp-exp').fill('20270306');await save.click();
  await page.waitForFunction(()=>document.querySelector('#tab-list').classList.contains('active'));
  assert.equal(confirmations().length,before+1);assert.equal(await calls(),5);
  console.log('PASS two different known barcodes are distinct products despite an identical entered name.');

  await fill('새 제품 연속 저장','20280501');await page.evaluate(()=>{window.testDb.hold=true;});
  await save.click();await page.waitForFunction(()=>window.testDb.calls.length===6);
  await page.evaluate(()=>{window.addDrug();window.addDrug();});
  assert.equal(await calls(),6,'Repeated presses during the same save must not create multiple records.');
  await page.locator('#inp-name').fill('다음 제품 입력 중');
  await page.evaluate(()=>{window.testDb.hold=false;window.testDb.release();});
  await page.waitForFunction(()=>!document.querySelector('#add-drug-save').disabled);
  assert.equal(await page.locator('#inp-name').inputValue(),'다음 제품 입력 중','A delayed previous save must not erase newer input.');
  assert.equal(await page.evaluate(()=>window.testDb.calls[5].value.name),'새 제품 연속 저장');
  await fill('저장 실패 유지','20280602');await page.evaluate(()=>window.testDb.fail=true);await save.click();
  await page.waitForFunction(()=>!document.querySelector('#add-drug-save').disabled);
  assert.equal(await page.locator('#inp-name').inputValue(),'저장 실패 유지');
  assert.ok(dialogs.some(d=>d.type==='alert'&&d.message.includes('저장 실패')));
  await page.goto(origin+(live?'/expiry/':'/'));
  await fill('리토바젯정 10/10밀리그램','20270306');
  const mobileBefore=confirmations().length;await save.click();
  assert.equal(confirmations().length,mobileBefore+1);assert.equal(await calls(),0);
  await fill('이전 제품 저장 중','20290501');await page.evaluate(()=>window.testDb.hold=true);await save.click();
  await page.waitForFunction(()=>window.testDb.calls.length===1);
  await page.locator('#barcode-start').click();
  const chooser=page.waitForEvent('filechooser');await page.locator('#capture-shutter').click();
  await(await chooser).setFiles({name:'synthetic-barcode.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlWQAAAAASUVORK5CYII=','base64')});
  await page.waitForFunction(()=>document.querySelector('#inp-name').value==='리토바젯정10/10밀리그램');
  await page.evaluate(()=>{window.testDb.hold=false;window.testDb.release();});
  await page.waitForFunction(()=>!document.querySelector('#add-drug-save').disabled);
  assert.equal(await page.locator('#inp-name').inputValue(),'리토바젯정10/10밀리그램','A delayed save must not erase a newer camera-filled draft.');
  await fill('촬영 시작 전 저장','20300501');await page.evaluate(()=>window.testDb.hold=true);await save.click();
  await page.locator('#barcode-start').click();
  await page.evaluate(()=>{window.testDb.hold=false;window.testDb.release();});
  await page.waitForFunction(()=>!document.querySelector('#add-drug-save').disabled);
  assert.equal(await page.locator('dialog[open]').count(),1,'A delayed save must not close the camera while the next photo is being taken.');
  await page.locator('#capture-close').click();
  assert.deepEqual(errors,[]);
  console.log('PASS repeated saving is suppressed, delayed/failed saves preserve input, and the web form also warns.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
