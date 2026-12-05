// Persistent Chrome profiles represent two independent PCs; production data is never changed.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..'),live=process.env.EXPIRY_LIVE==='1';
const origin=live?'https://asitiso.github.io':'https://expiry.test';
const profiles=fs.mkdtempSync(path.join(os.tmpdir(),'expiry-pc-preferences-'));
const db=`
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const addDoc=()=>{};export const setDoc=()=>{};export const writeBatch=()=>{};
export const getDoc=async()=>({exists:()=>true});
export const updateDoc=async()=>{throw Error('PC preferences must not be written to shared data');};export const deleteDoc=updateDoc;
export const onSnapshot=(ref,opts,next)=>{const cb=typeof opts==='function'?opts:next;
 if(ref.length===2)cb({data:()=>({})});else cb({docs:[{id:'sample',data:()=>({name:ref[1]+' 검증 품목',exp:'2026-12-15'})}],metadata:{fromCache:false,hasPendingWrites:false}});
 return()=>{};
};`;

async function start(pc){
 const context=await chromium.launchPersistentContext(path.join(profiles,pc),{channel:'chrome',headless:true,viewport:{width:1280,height:900},timezoneId:'Asia/Seoul'});
 const page=context.pages()[0];page.setDefaultTimeout(5000);
 await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+09:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{
  if(!localStorage.getItem('pharmacy_session'))localStorage.setItem('pharmacy_session',JSON.stringify({team:'Q1',user:'합성 PC 검증'}));
  if(!localStorage.getItem('expiry_desktop_weekly_alert'))localStorage.setItem('expiry_desktop_weekly_alert',JSON.stringify({date:'2026-12-03',deliveredTimes:['09:00']}));
  window.__nativeMessages=[];const listeners=[];
  window.__hostClock=()=>listeners.forEach(cb=>cb({data:{type:'expiry-clock'}}));
  window.chrome??={};window.chrome.webview={addEventListener(type,cb){listeners.push(cb);},postMessage(message){
   window.__nativeMessages.push(message);
   if(message.type==='expiry-startup-get')queueMicrotask(()=>listeners.forEach(cb=>cb({data:{type:'expiry-startup',enabled:false,managedBy:'parent'}})));
  }};
 });
 await context.route('**/*',async route=>{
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
 await page.locator('.desktop-count').first().waitFor();
 return{context,page,errors};
}
const team=(page,group,code)=>page.locator('#'+group+' [data-team="'+code+'"]');
const selected=async(page,group,code)=>assert.equal(await team(page,group,code).getAttribute('aria-pressed'),'true');
async function configure(pc,code,sound,volume,repeat,times,enabled){
 const app=await start(pc),{page}=app;
 try{
  await team(page,'desktop-dashboard-teams',code).click();
  await page.locator('#desktop-weekly-open').click();
  await team(page,'desktop-weekly-teams',code).click();
  await page.locator('#desktop-weekly-close').click();
  await page.locator('#tab-btn-settings').click();
  await page.locator('#desktop-sound').selectOption(sound);
  await page.locator('#desktop-volume').evaluate((el,value)=>{el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));},volume);
  await page.locator('#desktop-repeat').selectOption(String(repeat));
  await page.locator('#desktop-daily-count').selectOption(String(times.length));
  const inputs=page.locator('#desktop-alert-times input');
  for(let i=0;i<times.length;i++){await inputs.nth(i).fill(times[i]);await inputs.nth(i).dispatchEvent('change');}
  const toggle=page.getByRole('switch',{name:'이 PC의 주간 알림',exact:true});
  assert.equal(await toggle.isChecked(),true,'Existing installations default to enabled.');
  if(!enabled)await toggle.uncheck();
  assert.equal(await toggle.isChecked(),enabled);
  const cdp=await app.context.newCDPSession(page);await cdp.send('Network.clearBrowserCache');
  assert.deepEqual(app.errors,[]);
 }finally{await app.context.close();}
}

(async()=>{
 await configure('jv','Q1','pulse',31,4,['09:20','17:10'],false);
 await configure('main','Q2','bright',76,2,['08:15','12:05'],true);
 for(const [pc,code,sound,volume,repeat,times,enabled] of [
  ['jv','Q1','pulse',31,4,['09:20','17:10'],false],
  ['main','Q2','bright',76,2,['08:15','12:05'],true]
 ]){
  const app=await start(pc),{page}=app;
  try{
   await selected(page,'desktop-dashboard-teams',code);
   assert.equal(await page.locator('#drug-list .drug-card').count(),1);
   await page.locator('#desktop-weekly-open').click();
   await selected(page,'desktop-weekly-teams',code);
   assert.equal(await page.locator('#desktop-weekly-dialog tbody tr').count(),1);
   await page.locator('#desktop-weekly-close').click();
   await page.locator('#tab-btn-settings').click();
   assert.equal(await page.getByRole('switch',{name:'이 PC의 주간 알림',exact:true}).isChecked(),enabled);
   assert.equal(await page.locator('#desktop-sound').inputValue(),sound);
   assert.equal(await page.locator('#desktop-volume').inputValue(),String(volume));
   assert.equal(await page.locator('#desktop-repeat').inputValue(),String(repeat));
   assert.deepEqual(await page.locator('#desktop-alert-times input').evaluateAll(inputs=>inputs.map(input=>input.value)),times);
   await page.clock.setFixedTime(new Date('2026-12-10T18:00:00+09:00'));
   await page.evaluate(()=>window.__hostClock());
   const messages=await page.evaluate(()=>window.__nativeMessages);
   assert.equal(messages.filter(m=>m.type==='expiry-show-weekly').length,enabled?1:0);
   assert.equal(messages.filter(m=>m.type==='expiry-alert').length,enabled?1:0);
   assert.equal(await page.locator('#desktop-weekly-dialog').isVisible(),enabled);
   if(enabled){
    await selected(page,'desktop-weekly-teams',code);
    assert.equal(await page.locator('#desktop-weekly-dialog tbody tr').count(),1);
    await page.locator('#desktop-weekly-close').click();
    await page.getByRole('switch',{name:'이 PC의 주간 알림',exact:true}).uncheck();
    assert.ok(await page.evaluate(()=>window.__nativeMessages.some(m=>m.type==='expiry-alert-stop')));
    await page.evaluate(()=>window.__hostClock());
    assert.equal(await page.evaluate(()=>window.__nativeMessages.filter(m=>m.type==='expiry-alert').length),1);
   }else{
    await page.locator('#tab-btn-list').click();
    await page.locator('#desktop-weekly-open').click();
    await selected(page,'desktop-weekly-teams',code);
    assert.equal(await page.locator('#desktop-weekly-dialog tbody tr').count(),1,'Manual weekly lists stay available with automatic alarms off.');
   }
   assert.deepEqual(app.errors,[]);
   console.log('PASS '+pc+': own team, weekly scope, sound, volume, repeats, times and alert switch survive restart/cache refresh.');
  }finally{await app.context.close();}
 }
 console.log('PASS OFF suppresses popup/sound; ON uses the saved weekly team; turning OFF sends native stop.');
})().catch(error=>{console.error(error);process.exitCode=1;});
