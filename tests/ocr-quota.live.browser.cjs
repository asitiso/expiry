// Opt-in integration smoke test: isolated temporary document, no stock or Gemini calls.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.env.EXPIRY_QUOTA_LIVE!=='1'){console.log('SKIP live quota transactions (set EXPIRY_QUOTA_LIVE=1).');process.exit(0);}
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..');
const config=Function('return ('+fs.readFileSync(path.join(root,'index.html'),'utf8').match(/const firebaseConfig = (\{[\s\S]*?\});/)[1]+')')();
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();
 await page.route('**/generativelanguage.googleapis.com/**',route=>route.abort());
 await page.route('https://quota.test/**',route=>{const name=new URL(route.request().url()).pathname.slice(1);return route.fulfill({contentType:name?'application/javascript':'text/html',body:name?fs.readFileSync(path.join(root,name)):'<!doctype html><title>Isolated quota transaction check</title>'});});
 await page.goto('https://quota.test/');
 const result=await page.evaluate(async config=>{
  const {initializeApp}=await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js');
  const {getFirestore,doc,setDoc,getDocFromServer,deleteDoc,runTransaction,serverTimestamp}=await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js');
  const {reserveOcrQuota,FREE_OCR_MODELS}=await import('/ocr-quota.mjs');
  const db=getFirestore(initializeApp(config)),ref=doc(db,'teams','__codex_ocr_quota_'+crypto.randomUUID());
  try{
   await setDoc(ref,{serverTime:serverTimestamp(),synthetic:true});
   const server=(await getDocFromServer(ref)).data().serverTime.toMillis();
   const empty=reserveOcrQuota(undefined,server,FREE_OCR_MODELS.map(m=>m.id)).state;
   for(const model of Object.values(empty.models))model.limits.rpm=2;
   await setDoc(ref,{ocrUsage:empty},{merge:true});
   const outcomes=await Promise.all(Array.from({length:8},()=>runTransaction(db,async tx=>{
    const snapshot=await tx.get(ref),reserved=reserveOcrQuota(snapshot.data().ocrUsage,server);
    if(reserved.model)tx.set(ref,{ocrUsage:reserved.state},{merge:true});
    return reserved.model;
   },{maxAttempts:10})));
   const final=(await getDocFromServer(ref)).data().ocrUsage;
   return {admitted:outcomes.filter(Boolean).length,used:Object.values(final.models).reduce((n,m)=>n+m.used,0)};
  }finally{await deleteDoc(ref);if((await getDocFromServer(ref)).exists())throw Error('Temporary document cleanup failed.');}
 },config);
 assert.deepEqual(result,{admitted:3,used:3});
 console.log('PASS live Firestore: 8 concurrent clients, 3 available reservations, no lost updates; temporary document removed.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
