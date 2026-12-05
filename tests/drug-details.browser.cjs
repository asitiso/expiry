// Firestore is mocked even when EXPIRY_LIVE=1 checks the deployed app.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..'),live=process.env.EXPIRY_LIVE==='1';
const origin=live?'https://asitiso.github.io':'https://expiry.test';
const db=`
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const addDoc=()=>{};export const setDoc=()=>{};export const writeBatch=()=>{};
const data={Q1:{'shared-id':{name:'조제 테스트',exp:'2026-12-20',loc:'A1',qty:'1통',lot:'Q1-001'}},Q2:{'shared-id':{name:'일반 테스트',exp:'2026-12-21',loc:'B1',qty:'3통',lot:'000123',gtin:'08806581083928'}}};
const listeners=new Map();
function emit(team){listeners.get(team)?.({docs:Object.entries(data[team]).map(([id,d])=>({id,data:()=>structuredClone(d)})),metadata:{fromCache:false,hasPendingWrites:false}});}
window.mockFirestore={data,updates:[],deletes:[],fail:false,hold:false,release:null,reject:null};
export const getDoc=async()=>({exists:()=>true});
export const updateDoc=async(ref,value)=>{if(window.mockFirestore.fail)throw Error('unavailable');if(window.mockFirestore.hold)await new Promise((resolve,reject)=>{window.mockFirestore.release=resolve;window.mockFirestore.reject=reject;});window.mockFirestore.updates.push({ref,value});Object.assign(data[ref[1]][ref[3]],value);emit(ref[1]);};
export const deleteDoc=async ref=>{if(window.mockFirestore.fail)throw Error('unavailable');window.mockFirestore.deletes.push(ref);delete data[ref[1]][ref[3]];emit(ref[1]);};
export const onSnapshot=(ref,opts,next)=>{const cb=typeof opts==='function'?opts:next;if(ref.length===2)cb({data:()=>({})});else{listeners.set(ref[1],cb);emit(ref[1]);}return()=>{};};
`;
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900},timezoneId:'Asia/Seoul'});
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+09:00'));
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    localStorage.setItem('pharmacy_session',JSON.stringify({team:'Q1',user:'합성 검증'}));
    localStorage.setItem('expiry_desktop_weekly_alert',JSON.stringify({date:'2026-12-03',slot:0,deliveredTimes:['09:00']}));
  });
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
    if(url.origin===origin){
      if(live)return route.continue();
      const file=path.join(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
      const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json'};
      return route.fulfill({contentType:mime[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
    }
    if(url.pathname.endsWith('firebase-app.js'))return route.fulfill({headers,contentType:'application/javascript',body:'export const initializeApp=()=>({});'});
    if(url.pathname.endsWith('firebase-firestore.js'))return route.fulfill({headers,contentType:'application/javascript',body:db});
    return route.abort();
  });
  await page.goto(origin+(live?'/expiry/':'/')+'?desktop=1');
  const q2=()=>page.locator('#drug-list .drug-card').filter({hasText:'일반 테스트'});
  await q2().waitFor();
  assert.equal(await q2().locator('.pin-toggle').count(),1,'The other shared team must have the First button too.');
  await q2().locator('.pin-toggle').click();
  assert.deepEqual(await page.evaluate(()=>window.mockFirestore.updates[0].ref),['teams','Q2','drugs','shared-id']);
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q1['shared-id'].pinned),undefined);
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q2['shared-id'].pinned),true);
  console.log('PASS the retail First button writes to Q2 without touching the same Q1 ID.');

  const detail=page.getByRole('dialog',{name:'품목 상세',exact:true});
  await page.locator('#drug-list').getByRole('button',{name:'일반 테스트 상세',exact:true}).click();
  await detail.waitFor();
  assert.match(await detail.textContent(),/일반약/);
  assert.match(await detail.textContent(),/000123/);
  await detail.getByRole('button',{name:'닫기',exact:true}).click();
  await page.locator('[data-desktop-queue="warn"]').getByRole('button',{name:'일반 테스트 상세',exact:true}).click();
  assert.match(await detail.textContent(),/일반약/);
  await detail.getByRole('button',{name:'닫기',exact:true}).click();
  await page.locator('#desktop-weekly-open').click();
  await page.locator('#desktop-weekly-dialog').getByRole('button',{name:'일반 테스트 상세',exact:true}).click();
  assert.match(await detail.textContent(),/000123/);
  assert.equal(await page.locator('#desktop-weekly-dialog').isVisible(),false);
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-name').fill('일반약 수정');
  await page.locator('#edit-exp').fill('20270120');
  await page.locator('#edit-lot').fill('000999');
  await page.locator('#edit-qty').fill('2통');
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.locator('#edit-modal.open').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>{
    const d=window.mockFirestore.data.Q2['shared-id'];return [d.name,d.exp,d.lot,d.qty];
  }),['일반약 수정','2027-01-20','000999','2통']);
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q1['shared-id'].name),'조제 테스트');
  console.log('PASS details edit the selected team and preserve leading zeroes and numeric dates.');

  await page.locator('#drug-list').getByRole('button',{name:'일반약 수정 상세',exact:true}).click();
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-name').fill('실패한 변경');
  await page.evaluate(()=>{window.mockFirestore.fail=true;});
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#edit-feedback').textContent.includes('수정 실패'));
  assert.equal(await page.locator('#edit-modal.open').count(),1);
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q2['shared-id'].name),'일반약 수정');
  await page.evaluate(()=>{window.mockFirestore.fail=false;});
  await page.getByRole('button',{name:'취소',exact:true}).click();
  console.log('PASS failed edits keep the form open and do not report a successful save.');

  await page.locator('#drug-list').getByRole('button',{name:'일반약 수정 상세',exact:true}).click();
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-qty').fill('5통');
  await page.evaluate(()=>{window.mockFirestore.hold=true;});
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#edit-modal.open').count(),0,'A pending save must not trap the whole application.');
  await page.locator('#drug-list').getByRole('button',{name:'일반약 수정 상세',exact:true}).click();
  assert.equal(await detail.getByRole('button',{name:'수정',exact:true}).isDisabled(),true);
  await detail.getByRole('button',{name:'닫기',exact:true}).click();
  await page.locator('#drug-list').getByRole('button',{name:'조제 테스트 상세',exact:true}).click();
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-name').fill('유지할 다른 품목의 초안');
  await page.evaluate(()=>{window.mockFirestore.hold=false;window.mockFirestore.release();});
  await page.waitForFunction(()=>window.mockFirestore.data.Q2['shared-id'].qty==='5통');
  assert.equal(await page.locator('#edit-modal.open').count(),1);
  assert.equal(await page.locator('#edit-name').inputValue(),'유지할 다른 품목의 초안');
  await page.getByRole('button',{name:'취소',exact:true}).click();
  console.log('PASS delayed saves can be dismissed, prevent duplicate writes, and leave another item’s draft intact.');

  await page.locator('#drug-list').getByRole('button',{name:'일반약 수정 상세',exact:true}).click();
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-qty').fill('6통');
  await page.evaluate(()=>{window.mockFirestore.hold=true;});
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await page.keyboard.press('Escape');
  await page.locator('#drug-list').getByRole('button',{name:'조제 테스트 상세',exact:true}).click();
  await detail.getByRole('button',{name:'수정',exact:true}).click();
  await page.locator('#edit-name').fill('실패 알림 후에도 유지할 초안');
  let detachedFailure='';
  page.once('dialog',async dialog=>{detachedFailure=dialog.message();await dialog.accept();});
  await page.evaluate(()=>{window.mockFirestore.hold=false;window.mockFirestore.reject(new Error('backend rejected'));});
  assert.match(detachedFailure,/일반약.*수정 실패/);
  assert.equal(await page.locator('#edit-name').inputValue(),'실패 알림 후에도 유지할 초안');
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q2['shared-id'].qty),'5통');
  await page.getByRole('button',{name:'취소',exact:true}).click();
  console.log('PASS a dismissed save still reports backend failure without altering another draft.');

  await page.locator('#drug-list').getByRole('button',{name:'일반약 수정 상세',exact:true}).click();
  page.once('dialog',d=>d.dismiss());
  await detail.getByRole('button',{name:'삭제',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.mockFirestore.deletes.length),0);
  await page.evaluate(()=>{window.mockFirestore.fail=true;});
  page.once('dialog',d=>d.accept());
  await detail.getByRole('button',{name:'삭제',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#drug-detail-feedback').textContent.includes('삭제 실패'));
  assert.equal(await detail.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.mockFirestore.deletes.length),0);
  await page.evaluate(()=>{window.mockFirestore.fail=false;});
  page.once('dialog',d=>d.accept());
  await detail.getByRole('button',{name:'삭제',exact:true}).click();
  await detail.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.mockFirestore.deletes),[['teams','Q2','drugs','shared-id']]);
  assert.equal(await page.evaluate(()=>window.mockFirestore.data.Q1['shared-id'].name),'조제 테스트');
  assert.equal(await page.locator('#drug-list .drug-card').count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS details require confirmation and delete only the selected team’s record.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
