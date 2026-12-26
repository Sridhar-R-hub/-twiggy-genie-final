import test from 'node:test';
import assert from 'node:assert/strict';
import { store, dishMap, restaurantMap } from '../server/store.ts';
import { executeMcpTool } from '../server/mcp.ts';
import { turnRestrictions } from '../server/agent.ts';
import { withState } from '../server/persistence.ts';
import { signToken,verifyToken,newId } from '../server/security.ts';
const fresh=()=>store.createUser({email:newId('test')+'@example.test',password:'test-only-password',display_name:'Test',city:'Bengaluru',diet:'veg',allergens:[],default_budget_paise:50000});
const add=(u:string,id='D0001',quantity=1)=>executeMcpTool(u,'add_to_cart',{dish_id:id,quantity});
const preview=(u:string)=>executeMcpTool(u,'preview_order',{}).data;
test('expired and cross-user confirmations fail; stale quotes fail',()=>{
 const a=fresh(),b=fresh();assert.equal(add(a.user_id).isError,false);
 const p=preview(a.user_id),id=String(p.confirmation_id);
 assert.equal(executeMcpTool(b.user_id,'place_order',{confirmation_id:id}).data.error,'CONFIRMATION_FORBIDDEN');
 store.confirmations.get(id)!.expires_at=new Date(Date.now()-1).toISOString();
 assert.equal(executeMcpTool(a.user_id,'place_order',{confirmation_id:id}).data.error,'CONFIRMATION_EXPIRED');
 const newId=String(preview(a.user_id).confirmation_id);
 store.confirmations.get(newId)!.quote_hash='altered';
 assert.equal(executeMcpTool(a.user_id,'place_order',{confirmation_id:newId}).data.error,'QUOTE_MISMATCH');
});
test('order-time closure blocks an otherwise valid preview',()=>{
 const u=fresh();add(u.user_id);
 const p=preview(u.user_id),r=restaurantMap.get(dishMap.get('D0001')!.restaurant_id)!;
 const open=r.is_open;r.is_open=false;
 try{assert.equal(executeMcpTool(u.user_id,'place_order',{confirmation_id:p.confirmation_id}).data.error,'RESTAURANT_CLOSED');}finally{r.is_open=open;}
});
test('same idempotency key returns original order only for its exact confirmation',()=>{
 const u=fresh();add(u.user_id);const p=preview(u.user_id);
 const first=executeMcpTool(u.user_id,'place_order',{confirmation_id:p.confirmation_id,idempotency_key:'same'});
 assert.equal(first.isError,false);
 const repeat=executeMcpTool(u.user_id,'place_order',{confirmation_id:p.confirmation_id,idempotency_key:'same'});
 assert.equal(repeat.data.order_id,first.data.order_id);
 assert.equal(executeMcpTool(u.user_id,'place_order',{confirmation_id:'fake',idempotency_key:'same'}).data.error,'IDEMPOTENCY_CONFLICT');
});
test('profile diet change removes unsafe items and invalidates preview',()=>{
 const u=fresh();add(u.user_id);const p=preview(u.user_id);
 store.updateProfile(u.user_id,{diet:'jain'});
 assert.equal(store.getOrCreateCart(u.user_id).items.length,0);
 assert.equal(executeMcpTool(u.user_id,'place_order',{confirmation_id:p.confirmation_id}).data.error,'CONFIRMATION_INVALIDATED');
});
test('group link expiry prevents writes',()=>{
 const u=fresh(),g=store.createGroupOrder(u.user_id);g.expires_at=new Date(0).toISOString();
 assert.equal(store.addGroupOrderItem(g.share_code,'Friend','D0001').ok,false);
});
test('proof receipt summary tampering is detected',()=>{
 const u=fresh();add(u.user_id);const last=store.proofLedger.at(-1)!;
 const summary=last.summary;last.summary='tampered';
 assert.equal(store.verifyProofChain().valid,false);last.summary=summary;assert.equal(store.verifyProofChain().valid,true);
});
test('JWT expiry and tampering are rejected',()=>{
 const u=fresh();const token=signToken(u.user_id,u.email,false,30);
 assert.equal(verifyToken(token)?.sub,u.user_id);
 assert.equal(verifyToken(token+'x'),null);assert.equal(verifyToken(signToken(u.user_id,u.email,false,-1)),null);
});
test('natural-language restriction extraction separates budget and ETA',()=>{
 let p=turnRestrictions({userId:'x',history:[],message:'something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian'});
 assert.equal(p.maxTotal,30000);assert.equal(p.maxEta,30);assert.equal(p.diet,'veg');assert.ok(p.allergens.includes('peanut'));
 p=turnRestrictions({userId:'x',history:[],message:'arrive within 25 minutes'});assert.equal(p.maxTotal,undefined);assert.equal(p.maxEta,25);
});
test('transaction failure rolls back memory operation',async()=>{
 if(process.env.DATABASE_URL)return;
 const before=store.users.size;
 await assert.rejects(withState(()=>{fresh();throw Error('rollback');}));
 assert.equal(store.users.size,before);
});
