import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.ts';
import { OFFICIAL_INTENTS } from '../server/data/catalog.ts';
import { executeMcpTool } from '../server/mcp.ts';
import type { StreamEvent } from '../server/agent.ts';
import { applyAgentSearchRestrictions, cartConstraintViolation, planSingleDish, turnRestrictions } from '../server/agent-constraints.ts';
import { newId } from '../server/security.ts';
// Node isolates each test file; force an in-memory agent integration test even
// when the user's .env contains a production-like Neon URL. Never touch Neon.
process.env.DATABASE_URL='';
const { runGenieTurn }=await import('../server/agent.ts');
const { withState, storageMode }=await import('../server/persistence.ts');
assert.equal(storageMode,'memory');

const intent=OFFICIAL_INTENTS[0];
const fresh=()=>store.createUser({email:newId('agenttest')+'@example.test',password:'test-only-password',display_name:'Agent test',city:'Bengaluru',diet:'veg',allergens:['peanut'],default_budget_paise:50000});
const message=intent.text;
const initial=()=>turnRestrictions({userId:'test',message,history:[]});
test('explicit spicy request means minimum 4/5, with budget, ETA and allergen retained',()=>{
  const r=initial();
  assert.equal(r.minSpice,4);assert.equal(r.maxTotal,30000);assert.equal(r.maxEta,30);assert.equal(r.diet,'veg');assert.deepEqual(r.allergens,['peanut']);
  const u=fresh();
  const args=applyAgentSearchRestrictions('search_restaurants',{min_spice_level:3,max_price_rupees:300,max_eta_minutes:60},u,r);
  assert.equal(args.min_spice_level,4);assert.equal(args.max_price_rupees,265);assert.equal(args.max_eta_minutes,30);
  const menu=applyAgentSearchRestrictions('get_menu',{restaurant_id:'R109',min_spice_level:3},u,r);
  assert.equal(menu.min_spice_level,4);
});
test('no exact match: verified one-bound alternatives preserve city, open, diet and allergens',()=>{
  const plan=planSingleDish(fresh(),initial());
  assert.equal(plan.exactCount,0);
  assert.deepEqual(plan.options.map(o=>[o.dish_id,o.total_rupees,o.eta_minutes,o.spice_level]),[
    ['D2114',307,22,4],['D1511',149,45,4],['D2707',127,25,3],
  ]);
});
test('the original incorrect 3/5 item fails the server cart constraint',()=>{
  const u=fresh();
  assert.equal(executeMcpTool(u.user_id,'add_to_cart',{dish_id:'D2707',quantity:1}).isError,false);
  assert.match(cartConstraintViolation(u,store.getOrCreateCart(u.user_id),initial()),/minimum spice level 4\/5/);
});
test('explicit user changes can unlock one preference; assistant cannot relax it',()=>{
  const history=[{role:'user' as const,text:message},{role:'assistant' as const,text:'Raise budget to ₹999 or lower spice level to 1/5?'}];
  const parse=(m:string)=>turnRestrictions({userId:'test',message:m,history});
  const unchanged=parse('yes');assert.equal(unchanged.maxTotal,30000);assert.equal(unchanged.minSpice,4);
  const budget=parse('Raise budget to ₹307 (to ₹307), keeping my veg and allergen rules locked');
  assert.equal(budget.maxTotal,30700);assert.equal(budget.minSpice,4);assert.equal(budget.maxEta,30);
  assert.ok(planSingleDish(fresh(),budget).exactCount>0);
  const eta=parse('Allow ETA to 45 minutes (to 45 min)');
  assert.equal(eta.maxEta,45);assert.equal(eta.maxTotal,30000);assert.ok(planSingleDish(fresh(),eta).exactCount>0);
  const spice=parse('Lower spice level to 3/5 (to 3/5)');
  assert.equal(spice.minSpice,3);assert.equal(spice.maxSpice,3);assert.ok(planSingleDish(fresh(),spice).exactCount>0);
  assert.equal(parse('add ₹100 paneer').maxTotal,30000);
  assert.equal(parse('make it less spicy').maxSpice,3);
  assert.equal(turnRestrictions({userId:'test',message:'order from Spice House 7',history:[]}).minSpice,undefined);
});
test('actual agent no-match turn makes zero provider requests, emits alternatives and does not mutate cart',async ()=>{
  const u=await withState(fresh);
  const events:StreamEvent[]=[];
  await runGenieTurn({userId:u.user_id,message,history:[]},e=>events.push(e));
  assert.ok(events.some(e=>e.type==='no_match'));
  assert.ok(events.some(e=>e.type==='tool_result'&&e.step.tool_name==='search_restaurants'&&e.step.args.min_spice_level===4));
  assert.ok(events.some(e=>e.type==='counterfactuals'&&e.items.length===3));
  assert.ok(events.some(e=>e.type==='usage'&&e.usage.requests===0));
  assert.ok(!events.some(e=>e.type==='preview'||e.type==='order'||e.type==='error'));
  assert.equal(store.getOrCreateCart(u.user_id).items.length,0);
  const done=events.find(e=>e.type==='done');
  assert.ok(done?.type==='done');assert.equal((done.full_text.match(/\?/g)||[]).length,1);
});
test('yes with a mismatched old preview does not place the wrong-spice dish',async ()=>{
  const u=await withState(fresh);
  const preview=await withState(()=>{
    executeMcpTool(u.user_id,'add_to_cart',{dish_id:'D2707',quantity:1});
    return executeMcpTool(u.user_id,'preview_order',{}).data;
  });
  const events:StreamEvent[]=[];
  await runGenieTurn({userId:u.user_id,message:'yes',history:[{role:'user',text:message}],pendingConfirmationId:String(preview.confirmation_id)},e=>events.push(e));
  assert.ok(!events.some(e=>e.type==='order'));
  assert.equal([...store.orders.values()].filter(o=>o.user_id===u.user_id).length,0);
  assert.ok(events.some(e=>e.type==='done'&&/minimum spice level/.test(e.full_text)));
});
