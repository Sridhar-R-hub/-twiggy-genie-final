import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { store } from '../server/store.ts';
import { newId } from '../server/security.ts';
import type { StreamEvent } from '../server/agent.ts';
process.env.DATABASE_URL='';
process.env.GEMINI_API_KEY='offline-fake-key-for-regression';
process.env.GEMINI_TRANSPORT='generateContent';
const {runGenieTurn}=await import('../server/agent.ts');
const {withState}=await import('../server/persistence.ts');
const {default: handler,normalizeVercelUrl}=await import('../api/handler.ts');
test('Vercel URL adapter preserves public API and MCP routes',()=>{
 assert.equal(normalizeVercelUrl('/api/handler?__twiggy_path=/api/health'),'/api/health');
 assert.equal(normalizeVercelUrl('/api/handler?__twiggy_path=/mcp'),'/mcp');
 assert.equal(normalizeVercelUrl('/api/cart?__twiggy_path=/mcp'),'/api/cart');
 assert.equal(normalizeVercelUrl('/api/handler?__twiggy_path=/api/patch/file&path=a.ts'),'/api/patch/file?path=a.ts');
 assert.equal(normalizeVercelUrl('/api/handler?__twiggy_path=https://evil.invalid/'),'/api/handler');
});
test('serverless Node handler serves actual health and authenticated MCP list in memory',async()=>{
 const instance=createServer(handler);instance.listen(0,'127.0.0.1');await once(instance,'listening');
 const address=instance.address();assert.ok(address&&typeof address!=='string');
 const base=`http://127.0.0.1:${address.port}`;
 try{
  const health=await(await fetch(base+'/api/handler?__twiggy_path=/api/health')).json() as any;
  assert.equal(health.ok,true);assert.equal(health.restaurants,120);assert.equal(health.dishes,3000);
  const response=await fetch(base+'/api/handler?__twiggy_path=/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Mumbai',diet:'jain',allergens:[],budget:500})});
  assert.equal(response.status,201);const {token}=await response.json() as any;
  const toolList=await(await fetch(base+'/api/handler?__twiggy_path=/mcp',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})})).json() as any;
  assert.equal(toolList.result.tools.length,10);
 }finally{instance.closeAllConnections();await new Promise<void>(resolve=>instance.close(()=>resolve()));}
});
test('generateContent transport uses real MCP tools, preserves signature, finishes without a redundant model call',async()=>{
 const u=await withState(()=>store.createUser({email:newId('gen-test')+'@example.test',password:'test-only-password',display_name:'Gen test',city:'Mumbai',diet:'jain',allergens:[],default_budget_paise:50000}));
 const original=globalThis.fetch;
 let count=0,selected='';
 globalThis.fetch=async(_input,init)=>{
  count++;const payload=JSON.parse(String(init?.body));
  const result=payload.contents.at(-1);
  let call:Record<string,unknown>;
  if(count===1){
   assert.equal(payload.tools[0].functionDeclarations.some((t:any)=>t.name==='place_order'),false);
   call={name:'search_restaurants',args:{diet:'jain',city:'Mumbai',open_only:true},id:'search1'};
  }else if(count===2){
   assert.equal(payload.contents.at(-2).parts[0].thoughtSignature,'opaque-search1');
   const response=result.parts[0].functionResponse;
   assert.equal(response.id,'search1');
   selected=response.response.restaurants[0].matching_dishes[0].dish_id;
   call={name:'add_to_cart',args:{dish_id:selected,quantity:1},id:'add1'};
  }else if(count===3){
   assert.equal(result.parts[0].functionResponse.id,'add1');
   call={name:'preview_order',args:{},id:'preview1'};
  }else throw Error('Unexpected extra model request');
  return new Response(JSON.stringify({candidates:[{content:{role:'model',parts:[{functionCall:call,thoughtSignature:'opaque-'+call.id}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:10,thoughtsTokenCount:5,totalTokenCount:115}}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 try{
  const events:StreamEvent[]=[];
  await runGenieTurn({userId:u.user_id,message:'get me a light jain lunch',history:[]},e=>events.push(e));
  assert.equal(count,3);assert.ok(events.some(e=>e.type==='preview'));assert.ok(events.some(e=>e.type==='done'));assert.ok(!events.some(e=>e.type==='order'||e.type==='error'));
  assert.ok(events.some(e=>e.type==='usage'&&e.usage.requests===3&&e.usage.usage_reports===3&&e.usage.thinking_tokens===15));
  const cart=store.getOrCreateCart(u.user_id);assert.equal(cart.items[0].dish_id,selected);
  const preview=events.find(e=>e.type==='preview');assert.ok(preview);
  const confirmed:StreamEvent[]=[];
  await runGenieTurn({userId:u.user_id,message:'yes',history:[{role:'user',text:'get me a light jain lunch'}],pendingConfirmationId:preview.confirmation.confirmation_id},e=>confirmed.push(e));
  assert.equal(count,3);assert.ok(confirmed.some(e=>e.type==='order'));
 }finally{globalThis.fetch=original;}
});
