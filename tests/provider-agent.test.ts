import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.ts';
import { newId } from '../server/security.ts';
import type { StreamEvent } from '../server/agent.ts';

// Real installed SDK against an in-process intercepted fetch; no network,
// real key, or Neon. Node's test runner isolates files.
process.env.DATABASE_URL='';
process.env.GEMINI_API_KEY='offline-fake-key-for-regression';
process.env.GEMINI_REQUEST_TIMEOUT_MS='1000';
process.env.GEMINI_TRANSPORT='interactions';
const { runGenieTurn }=await import('../server/agent.ts');
const { withState, storageMode }=await import('../server/persistence.ts');
assert.equal(storageMode,'memory');
const user=()=>withState(()=>store.createUser({email:newId('provider-test')+'@example.test',password:'test-only-password',display_name:'Provider test',city:'Mumbai',diet:'jain',allergens:[],default_budget_paise:50000}));

test('installed Gemini SDK stalled fetch is aborted once, no cart or order mutation',async()=>{
  const original=globalThis.fetch;
  let requests=0,aborted=false;
  globalThis.fetch=async (input,init)=>{
    requests++;
    const signal=input instanceof Request?input.signal:init?.signal;
    return new Promise<Response>((_,reject)=>{
      if(!signal){reject(Error('missing signal'));return;}
      signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
      if(signal.aborted){aborted=true;reject(signal.reason);}
    });
  };
  try {
    const u=await user(), events:StreamEvent[]=[];
    const started=Date.now();
    await runGenieTurn({userId:u.user_id,message:'get me a light jain lunch',history:[]},e=>events.push(e));
    assert.equal(requests,1);
    assert.equal(aborted,true);
    assert.ok(Date.now()-started<5000);
    assert.ok(events.some(e=>e.type==='provider_request'&&e.request_index===1));
    assert.ok(events.some(e=>e.type==='provider_failure'&&e.code==='PROVIDER_TIMEOUT'));
    assert.ok(events.some(e=>e.type==='usage'&&e.usage.requests===1&&e.usage.usage_reports===0));
    assert.ok(!events.some(e=>e.type==='order'||e.type==='tool_result'));
    assert.equal(store.getOrCreateCart(u.user_id).items.length,0);
  }finally{globalThis.fetch=original;}
});

test('installed Gemini SDK 429 is classified and not automatically retried',async()=>{
  const original=globalThis.fetch;
  let requests=0;
  globalThis.fetch=async()=>{
    requests++;
    return new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'simulated provider quota'}}),{status:429,headers:{'Content-Type':'application/json','Retry-After':'1'}});
  };
  try {
    const u=await user(), events:StreamEvent[]=[];
    await runGenieTurn({userId:u.user_id,message:'get me a light jain lunch',history:[]},e=>events.push(e));
    assert.equal(requests,1);
    assert.ok(events.some(e=>e.type==='provider_failure'&&e.code==='PROVIDER_QUOTA'));
    assert.ok(events.some(e=>e.type==='usage'&&e.usage.requests===1&&e.usage.usage_reports===0));
    assert.ok(!events.some(e=>e.type==='order'));
  }finally{globalThis.fetch=original;}
});
