// Exercise real capture/registration flows with synthetic photos and OCR responses.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..'),live=process.env.EXPIRY_LIVE==='1';
const origin=live?'https://asitiso.github.io':'https://expiry.test';
const photo={name:'synthetic-label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlWQAAAAASUVORK5CYII=','base64')};
const db=`
export const initializeFirestore=()=>({});export const getFirestore=()=>({});
export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});
export const doc=(_,...a)=>a;export const collection=doc;export const query=x=>x;export const orderBy=()=>{};
export const getDoc=async()=>({exists:()=>true});export const setDoc=()=>window.clockOffline?new Promise(()=>{}):Promise.resolve();export const writeBatch=()=>{};
export const serverTimestamp=()=>({});export const getDocFromServer=async()=>({data:()=>({serverTime:{toMillis:()=>Date.now()}})});
export const updateDoc=()=>{throw Error('No updates in capture tests');};export const deleteDoc=updateDoc;
let usage,gate=Promise.resolve();export const runTransaction=(_,work)=>{const next=gate.then(()=>{if(window.quotaOffline)throw Error('offline');if(window.quotaReset){usage=undefined;window.quotaReset=false;}return work({get:async()=>({data:()=>({ocrUsage:window.quotaPreset||usage})}),set:(_,data)=>{usage=data.ocrUsage;}});});gate=next.catch(()=>{});return next;};
window.captureWrites=[];export const addDoc=async(ref,value)=>{window.captureWrites.push({ref,value});return{id:'sample'};};
export const onSnapshot=(ref,opts,next)=>{const cb=typeof opts==='function'?opts:next;
 if(ref.length===2)cb({data:()=>({geminiKey:'synthetic-local-only'})});else cb({docs:[],metadata:{fromCache:false,hasPendingWrites:false}});return()=>{};};`;

(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const desktop of [true,false]){
   const page=await browser.newPage({viewport:desktop?{width:1200,height:950}:{width:390,height:844},timezoneId:'Asia/Seoul'});
   page.setDefaultTimeout(5000);const errors=[],ocrCalls=[],ocrModels=[];let failOcr=false;
   page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
   await page.addInitScript(()=>{
    localStorage.setItem('pharmacy_session',JSON.stringify({team:'Q2',user:'촬영 합성 검증'}));localStorage.setItem('expiry_desktop_alert_enabled','false');
    window.captureOpens=0;
    window.fixtureNameBarcode=false;
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{window.captureOpens++;throw new DOMException('Synthetic file picker','NotFoundError');}}});
   });
   await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
    if(url.origin===origin&&url.pathname.endsWith('/barcode-image.mjs'))return route.fulfill({contentType:'application/javascript',body:"export const decodeBarcodePhoto=async(photo)=>photo.name==='synthetic-name-label.png'&&!window.fixtureNameBarcode?null:window.fixtureNameBarcode==='unknown'?({gtin:'04006381333931',code:'4006381333931'}):({gtin:'08806581083928',code:'8806581083928',expiry:'',lot:'',serial:''});"});
    if(url.origin===origin){if(live)return route.continue();const file=path.join(root,url.pathname==='/'?'index.html':url.pathname.slice(1));const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json'};return route.fulfill({contentType:mime[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});}
    if(url.pathname.endsWith('firebase-app.js'))return route.fulfill({headers,contentType:'application/javascript',body:'export const initializeApp=()=>({});'});
    if(url.pathname.endsWith('firebase-firestore.js'))return route.fulfill({headers,contentType:'application/javascript',body:db});
    if(url.hostname==='generativelanguage.googleapis.com'){
     const fields=Object.keys(route.request().postDataJSON().generationConfig.responseJsonSchema.properties);ocrCalls.push(fields);
     ocrModels.push(url.pathname.split('/').pop().split(':')[0]);
     if(failOcr)return route.fulfill({headers,status:503,contentType:'application/json',body:'{}'});
     const result=fields.includes('lot')?{exp:null,lot:null}:fields.includes('name')?{name:'사진 인식 약품10mg',qty:'30정'}:{exp:'2028-05-01'};
     return route.fulfill({headers,contentType:'application/json',body:JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})});
    }
    return route.abort();
   });
   await page.goto(origin+(live?'/expiry/':'/')+(desktop?'?desktop=1':''));
   await page.locator('#main-app').waitFor();await page.locator('#tab-btn-add').click();
   assert.equal(await page.locator('#barcode-start').isVisible(),true,'Barcode camera action must remain available.');
   assert.equal(await page.locator('#capture-start').isVisible(),true,'Two-photo capture must remain available alongside barcode scanning on Windows and web.');
   assert.equal(await page.evaluate(()=>window.captureOpens),0,'Opening the app must not start a camera.');
   async function takePhoto(name=photo.name){const chooser=page.waitForEvent('filechooser');await page.locator('#capture-shutter').click();await(await chooser).setFiles({...photo,name});}
   async function twoPhotos(){await page.locator('#capture-start').click();assert.match(await page.locator('#capture-title').textContent(),/1\/2/);const before=ocrCalls.length;await takePhoto('synthetic-name-label.png');assert.match(await page.locator('#capture-title').textContent(),/2\/2/);assert.equal(ocrCalls.length,before,'Read only after both photos are captured.');await takePhoto();}
   const save=page.locator('#add-drug-save');
   await twoPhotos();
   await page.waitForFunction(()=>document.querySelector('#inp-name').value==='사진 인식 약품10mg'&&document.querySelector('#inp-exp').value==='20280501');
   assert.equal(await page.locator('#inp-qty').inputValue(),'30정');assert.equal(await page.evaluate(()=>window.captureOpens),1);
   assert.equal(new Set(ocrModels).size,2,'Concurrent name/date OCR must distribute reservations across free models.');
   await save.click();await page.waitForFunction(()=>window.captureWrites.length===1);
   assert.deepEqual(await page.evaluate(()=>{const d=window.captureWrites[0].value;return[d.name,d.exp,d.qty,d.gtin||''];}),['사진 인식 약품10mg','2028-05-01','30정','']);

   await page.locator('#tab-btn-add').click();await page.evaluate(()=>window.fixtureNameBarcode=true);
   const beforeNameBarcode=ocrCalls.length;
   await twoPhotos();
   await page.waitForFunction(()=>document.querySelector('#inp-name').value==='트로겐연조엑스(구풍해독탕)'&&document.querySelector('#inp-exp').value==='20280501');
   assert.deepEqual(ocrCalls.slice(beforeNameBarcode),[['exp']],'The first name photo must use its barcode without a name OCR call.');
   await save.click();await page.waitForFunction(()=>window.captureWrites.length===2);
   assert.equal(await page.evaluate(()=>window.captureWrites[1].value.gtin),'08806581083928');

   await page.locator('#tab-btn-add').click();
   if(desktop){await page.locator('#desktop-scan-input').focus();await page.keyboard.type('d]E08806581083928');await page.keyboard.press('Enter');}
   else{await page.locator('#barcode-start').click();await takePhoto();}
   await page.waitForFunction(()=>document.querySelector('#inp-name').value==='트로겐연조엑스(구풍해독탕)'&&!document.querySelector('#analyzing').offsetHeight);
   assert.equal(await page.locator('#inp-exp').inputValue(),'');
   await page.locator('#inp-lot').fill('KEEP-001');
   await page.locator('#inp-qty').fill('2통');
   const beforeDate=ocrCalls.length;
   await page.getByRole('button',{name:'유효기간 촬영',exact:true}).click();await takePhoto();
   await page.waitForFunction(()=>document.querySelector('#inp-exp').value==='20280501');
   assert.deepEqual(ocrCalls.slice(beforeDate),[['exp']],'Barcode name needs only one expiry OCR request.');
   assert.equal(await page.locator('#inp-name').inputValue(),'트로겐연조엑스(구풍해독탕)');assert.equal(await page.locator('#inp-lot').inputValue(),'KEEP-001');

   const beforeSequence=ocrCalls.length;
   await twoPhotos();await page.waitForFunction(()=>!document.querySelector('#analyzing').offsetHeight);
   assert.equal(await page.locator('#inp-name').inputValue(),'트로겐연조엑스(구풍해독탕)','Following barcode scan with two photos must keep the known product name.');
   assert.equal(await page.locator('#inp-lot').inputValue(),'KEEP-001');
   assert.deepEqual(ocrCalls.slice(beforeSequence),[['exp']],'Do not pay for name OCR when the barcode already supplied it.');

   failOcr=true;
   await page.getByRole('button',{name:'유효기간 촬영',exact:true}).click();await takePhoto();
   await page.waitForFunction(()=>document.querySelector('#ocr-result-exp').textContent.includes('연결할 수 없습니다'));
   assert.equal(await page.locator('#inp-exp').inputValue(),'20280501','A failed rephoto must preserve the previous expiry.');
   assert.equal(await page.locator('#inp-name').inputValue(),'트로겐연조엑스(구풍해독탕)');
   await page.evaluate(async()=>{const policy=await import('./ocr-quota.mjs');const r=policy.reserveOcrQuota(undefined,Date.now(),policy.FREE_OCR_MODELS.map(m=>m.id));r.state.models['gemini-3.5-flash-lite'].used=450;r.state.models['gemini-3.1-flash-lite'].used=450;r.state.models['gemini-3.6-flash'].used=18;window.quotaPreset=r.state;});
   const beforeQuotaStop=ocrCalls.length;
   await page.getByRole('button',{name:'유효기간 촬영',exact:true}).click();await takePhoto();
   await page.waitForFunction(()=>document.querySelector('#ocr-result-exp').textContent.includes('무료 인식 한도'));
   assert.equal(ocrCalls.length,beforeQuotaStop,'No API call is allowed when all free daily budgets are used.');
   await page.evaluate(()=>{window.quotaPreset=null;window.quotaOffline=true;});
   await page.getByRole('button',{name:'유효기간 촬영',exact:true}).click();await takePhoto();
   await page.waitForFunction(()=>document.querySelector('#ocr-result-exp').textContent.includes('무료 사용량을 확인하지 못해'));
   assert.equal(ocrCalls.length,beforeQuotaStop,'A failed shared reservation must never fall back to untracked API calls.');
   assert.equal(await page.locator('#inp-exp').inputValue(),'20280501');
   await page.locator('#capture-start').click();await takePhoto();await page.locator('#capture-close').click();
   assert.equal(await page.locator('#inp-exp').inputValue(),'20280501','Cancelling after the first photo leaves registration data intact.');
   await save.click();await page.waitForFunction(()=>window.captureWrites.length===3);
   assert.deepEqual(await page.evaluate(()=>{const d=window.captureWrites[2];return[d.ref[1],d.value.name,d.value.exp,d.value.lot,d.value.gtin,d.value.qty];}),['Q2','트로겐연조엑스(구풍해독탕)','2028-05-01','KEEP-001','08806581083928','2통']);
   await page.evaluate(()=>{window.quotaOffline=false;window.quotaReset=true;window.fixtureNameBarcode='unknown';});
   await page.locator('#tab-btn-add').click();
   await page.locator('#inp-name').fill('이전 입력 약품');await page.locator('#inp-exp').fill('20280501');
   await twoPhotos();await page.waitForFunction(()=>!document.querySelector('#analyzing').offsetHeight);
   assert.equal(await page.locator('#inp-name').inputValue(),'이전 입력 약품');
   await save.click();await page.waitForFunction(()=>window.captureWrites.length===4);
   assert.equal(await page.evaluate(()=>window.captureWrites[3].value.gtin||''),'','A failed name rephoto must not attach a different product barcode to the retained name.');
   failOcr=false;await page.evaluate(()=>window.quotaReset=true);
   await page.locator('#tab-btn-add').click();await twoPhotos();
   await page.waitForFunction(()=>document.querySelector('#inp-name').value==='사진 인식 약품10mg'&&document.querySelector('#inp-exp').value==='20280501');
   await save.click();await page.waitForFunction(()=>window.captureWrites.length===5);
   assert.equal(await page.evaluate(()=>window.captureWrites[4].value.gtin),'04006381333931','An unknown barcode must remain attached when the photo supplies its name by OCR.');
   await page.reload();await page.locator('#main-app').waitFor();await page.locator('#tab-btn-add').click();
   await page.evaluate(()=>window.clockOffline=true);
   const beforeClockOffline=ocrCalls.length;
   await twoPhotos();
   await page.waitForFunction(()=>document.querySelector('#ocr-result-exp').textContent.includes('무료 사용량을 확인하지 못해'),null,{timeout:12000});
   assert.equal(ocrCalls.length,beforeClockOffline,'A pending offline server clock write must stop with an error before calling Gemini.');
   await page.waitForFunction(()=>!document.querySelector('#analyzing').offsetHeight);
   assert.deepEqual(errors,[]);
   console.log('PASS '+(desktop?'Windows':'web')+': two-photo entry, barcode + expiry photo, mixed capture preservation, retry/cancel and saved barcode identity.');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
