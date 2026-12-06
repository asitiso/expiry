import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FREE_OCR_MODELS, reserveOcrQuota, pauseOcrModel, ocrQuotaSummary, pacificQuotaDay } from '../ocr-quota.mjs';
const now=Date.parse('2026-12-06T02:00:00Z');

test('rotates only through verified free image models and reserves before each call',()=>{
 let state;const picks=[];
 for(let i=0;i<3;i++){const result=reserveOcrQuota(state,now);assert.ok(result.model,'A free model should be reserved');picks.push(result.model);state=result.state;}
 assert.deepEqual(picks,['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-3.6-flash']);
 assert.equal(ocrQuotaSummary(state,now).reduce((n,m)=>n+m.used,0),3);
 assert.equal(FREE_OCR_MODELS.some(m=>/pro|carbon|neon/.test(m.id)),false);
});
test('shared reservations stop at minute caps and resume after the rolling window',()=>{
 let state,count=0,last;
 while(count<100){last=reserveOcrQuota(state,now);state=last.state;if(!last.model)break;count++;}
 assert.equal(count,30);assert.equal(last.model,null);assert.equal(last.availableAt,now+60000);
 assert.ok(reserveOcrQuota(state,now+60001).model);
});
test('daily safety budgets cap all models across simulated clients and resets use Pacific midnight',()=>{
 let state,total=0;
 for(let minute=0;minute<100;minute++){
  for(let client=0;client<40;client++){const r=reserveOcrQuota(state,now+minute*60000);state=r.state;if(r.model)total++;}
 }
 assert.equal(total,918);
 const blocked=reserveOcrQuota(state,now+101*60000);assert.equal(blocked.model,null);
 assert.equal(blocked.availableAt,Date.parse('2026-12-06T08:00:00Z'));
 assert.ok(reserveOcrQuota(state,blocked.availableAt).model);
 assert.equal(pacificQuotaDay(Date.parse('2026-12-06T07:59:59Z')),'2026-12-05');
 assert.equal(pacificQuotaDay(Date.parse('2026-12-06T08:00:00Z')),'2026-12-06');
 assert.equal(pacificQuotaDay(Date.parse('2027-07-01T06:59:59Z')),'2027-06-30');
 assert.equal(pacificQuotaDay(Date.parse('2027-07-01T07:00:00Z')),'2027-07-01');
});
test('provider daily quota errors pause the model and learn a lower nonzero cap',()=>{
 const first=reserveOcrQuota(undefined,now);
 const state=pauseOcrModel(first.state,first.model,now,{status:429,payload:{error:{details:[{violations:[{quotaId:'GenerateRequestsPerDayPerProjectPerModel-FreeTier',quotaValue:'10'}]}]}}});
 const next=reserveOcrQuota(state,now);assert.notEqual(next.model,first.model);
 const row=ocrQuotaSummary(state,now).find(m=>m.id===first.model);assert.equal(row.dailyBudget,9);assert.equal(row.pausedUntil,Date.parse('2026-12-06T08:00:00Z'));
});
test('minute retry delay and unavailable models are shared and never hot-looped',()=>{
 let r=reserveOcrQuota(undefined,now);
 let state=pauseOcrModel(r.state,r.model,now,{status:429,payload:{error:{details:[{retryDelay:'120s'}]}}});
 assert.equal(ocrQuotaSummary(state,now)[0].pausedUntil,now+120000);
 state=pauseOcrModel(state,'gemini-3.1-flash-lite',now,{status:404});
 r=reserveOcrQuota(state,now,['gemini-3.6-flash']);assert.equal(r.model,null);assert.equal(r.availableAt,now+120000);
});
test('a lower provider token cap also reduces the safe request rate',()=>{
 let state=pauseOcrModel(undefined,'gemini-3.5-flash-lite',now,{status:429,payload:{error:{details:[{violations:[{quotaId:'GenerateContentInputTokensPerMinutePerModel',quotaValue:'30000'}]}]}}});
 let count=0;
 for(let i=0;i<5;i++){const r=reserveOcrQuota(state,now+60001,['gemini-3.1-flash-lite','gemini-3.6-flash']);state=r.state;if(r.model)count++;}
 assert.equal(count,1);
});
test('corrupt state and a clock behind the shared state fail closed',()=>{
 assert.throws(()=>reserveOcrQuota({version:99},now));
 const first=reserveOcrQuota(undefined,now);
 assert.throws(()=>reserveOcrQuota(first.state,now-60000));
});

test('project-wide provider limits pause every model instead of bypassing the limit',()=>{
 const state=pauseOcrModel(undefined,FREE_OCR_MODELS[0].id,now,{status:429,payload:{error:{details:[{violations:[{quotaId:'GenerateRequestsPerDayPerProject-FreeTier',quotaValue:'1000'}]}]}}});
 const next=reserveOcrQuota(state,now);
 assert.equal(next.model,null);assert.equal(next.availableAt,Date.parse('2026-12-06T08:00:00Z'));
});
