// Automated, quota-free (no Gemini calls expected) feature demo against the real application.
// --run authorizes only isolated synthetic users, a shared cart, and simulated checkout.
import fs from 'node:fs';
import {assertDemo as check,parseDemoArgs,json,mint,chat,readSSE,usageSummary} from './demo-http-utils.mjs';
const opts=parseDemoArgs(process.argv.slice(2),['--full-tracking']);
if(!opts){console.log('node scripts/demo-features.mjs <origin> --run [--full-tracking] [--allow-memory]');process.exit(0)}
const {base,flags}=opts;
const full=flags.has('--full-tracking');
const profile={diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500};
const results=[];
let health,host,other,groupCode,order;
const proof=async(name,fn)=>{
 const t=Date.now();
 try{const evidence=await fn();results.push({name,status:'PASS',latency_ms:Date.now()-t,evidence});console.log('PASS:',name)}
 catch(e){results.push({name,status:'FAIL',latency_ms:Date.now()-t,reason:e.message});console.error('FAIL:',name,'—',e.message);throw e}
};
const planned=['target health and context','group link and safe guest contribution','blocked guest diet/allergen additions','isolated carts and verified preview','simulated checkout and favorite memory','cross-user tracking rejection','live tracking SSE','ProofLedger integrity','counterfactual no-match and locked cart'];
try{
 await proof(planned[0],async()=>{
  health=await json(base,'/api/health');
  check(health.ok&&health.restaurants===120&&health.dishes===3000&&health.mcp_endpoint==='/mcp','Unexpected service or catalog.');
  check(health.storage==='postgres'||flags.has('--allow-memory'),'Expected PostgreSQL; use --allow-memory only for local development.');
  host=await mint(base,profile);other=await mint(base,profile);
  const p=await json(base,'/api/profile',{token:host});
  check(p.context?.meal_window&&p.context?.weather,'Missing time/weather sample context.');
  return {storage:health.storage,cities:health.cities,restaurants:health.restaurants,dishes:health.dishes,meal_window:p.context.meal_window,weather_context:'sample, not live forecast'};
 });
 await proof(planned[1],async()=>{
  const g=await json(base,'/api/group',{token:host,method:'POST',expected:201});
  groupCode=g.group.share_code;
  const guest=await json(base,'/api/group/'+encodeURIComponent(groupCode));
  check(guest.group.diet_lock==='veg'&&guest.group.allergens_lock.includes('peanut'),'Group safety locks missing.');
  check(guest.safe_dishes.some(d=>d.id==='D0001'),'Known safe demo dish missing from guest catalog.');
  await json(base,'/api/group/'+encodeURIComponent(groupCode)+'/add',{method:'POST',body:{name:'Demo friend',dish_id:'D0001',quantity:1}});
  const c=(await json(base,'/api/cart',{token:host})).cart;
  check(c.items.length===1&&c.items[0].dish_id==='D0001'&&c.items[0].quantity===1,'Host cart did not receive the guest contribution.');
  return {guest_contribution:'D0001',quantity:1,host_cart_updated:true};
 });
 await proof(planned[2],async()=>{
  for(const id of ['D0002','D0010'])await json(base,'/api/group/'+encodeURIComponent(groupCode)+'/add',{method:'POST',expected:400,body:{name:'Demo friend',dish_id:id,quantity:1}});
  const c=(await json(base,'/api/cart',{token:host})).cart;
  check(c.items.length===1&&c.items[0].dish_id==='D0001'&&c.items[0].quantity===1,'Unsafe contribution changed cart.');
  return {blocked_dish_ids:['D0002','D0010'],cart_unchanged:true};
 });
 let conf;
 await proof(planned[3],async()=>{
  check((await json(base,'/api/cart',{token:other})).cart.items.length===0,'Second account cart not isolated.');
  conf=(await json(base,'/api/orders/preview',{token:host,method:'POST'})).confirmation;
  check(conf.confirmation_id&&conf.items.length===1&&!conf.requires_additional_approval,'Safe single-item preview unavailable.');
  check((await json(base,'/api/orders',{token:host})).orders.length===0,'Order exists before checkout.');
  return {all_in_total_paise:conf.total_paise,eta_minutes:conf.eta_minutes,orders_before_checkout:0};
 });
 await proof(planned[4],async()=>{
  order=(await json(base,'/api/orders/place',{token:host,method:'POST',expected:201,body:{confirmation_id:conf.confirmation_id}})).order;
  check(order.simulated===true&&order.total_paise===conf.total_paise,'Checkout did not create the matching simulated order.');
  const p=await json(base,'/api/profile',{token:host});
  check(p.favorites.some(d=>d.id==='D0001'),'Placed dish was not saved to preference memory.');
  return {simulated:true,quote_matched:true,favorite_dish:'D0001'};
 });
 await proof(planned[5],async()=>{
  const r=await fetch(base+'/api/orders/'+encodeURIComponent(order.order_id)+'/stream',{headers:{Authorization:'Bearer '+other},signal:AbortSignal.timeout(15000)});
  await r.body?.cancel().catch(()=>{});
  check(r.status===404,'Order stream should reject the second account with HTTP 404.');
  return {cross_user_http_status:r.status};
 });
 await proof(planned[6],async()=>{
  const seq=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
  const stream=await readSSE(base,'/api/orders/'+encodeURIComponent(order.order_id)+'/stream',{token:host,timeout:full?70000:25000,stop:(e,evs)=>full?e.status==='DELIVERED':new Set(evs.map(x=>x.status)).size>=2});
  const observed=[...new Set(stream.events.map(e=>e.status).filter(Boolean))];
  check(!stream.error&&observed.length>=2,'Did not observe live status progression: '+(stream.error??observed.join(', ')));
  const last=stream.events.at(-1);
  const lifecycle=last?.events?.map(e=>e.new_status)??[];
  if(full)check(last.status==='DELIVERED'&&seq.every((s,i)=>lifecycle[i]===s),'Full lifecycle not observed.');
  return {stream_statuses:observed,lifecycle_events:lifecycle,full_delivery_verified:full&&last.status==='DELIVERED'};
 });
 await proof(planned[7],async()=>{
  const l=await json(base,'/api/proof/ledger',{token:host});
  check(l.verification.valid&&l.entries.some(e=>e.tool_name==='place_order'),'Proof chain or checkout receipt missing.');
  return {chain_valid:true,receipt_count:l.entries.length};
 });
 await proof(planned[8],async()=>{
  const fresh=await mint(base,{...profile,budget:300});
  const t=await chat(base,fresh,'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian');
  const u=usageSummary(t.events);
  check(!t.error&&t.events.some(e=>e.type==='done'),'Counterfactual turn did not complete.');
  check(t.events.some(e=>e.type==='no_match')&&t.events.some(e=>e.type==='counterfactuals'&&e.items?.length),'No verified alternatives returned.');
  check(u.requests===0&&u.complete,'Preflight did not remain deterministic.');
  check((await json(base,'/api/cart',{token:fresh})).cart.items.length===0&&(await json(base,'/api/orders',{token:fresh})).orders.length===0,'No-match flow mutated state.');
  return {exact_match:false,alternative_count:t.events.findLast(e=>e.type==='counterfactuals').items.length,provider_requests:0,no_cart_or_order:true,strict_eval_credit:false};
 });
}catch{process.exitCode=1}
finally{
 for(const name of planned)if(!results.some(r=>r.name===name))results.push({name,status:'NOT_RUN',reason:'Earlier prerequisite failed.'});
 const report={mode:'deterministic-feature-demo',target:base,storage:health?.storage??null,executed_at:new Date().toISOString(),full_tracking:full,passed:results.filter(r=>r.status==='PASS').length,planned:planned.length,checks:results,notes:'Fresh synthetic users and simulated orders; no real food/payment. Speech/Hinglish not covered. Counterfactual test expects a deterministic no-match and is not an official strict task pass.'};
 fs.mkdirSync('eval-results',{recursive:true});fs.writeFileSync('eval-results/feature-demo.json',JSON.stringify(report,null,2)+'\n');
 console.log('Feature evidence:',report.passed+'/'+report.planned,'— eval-results/feature-demo.json');
}
