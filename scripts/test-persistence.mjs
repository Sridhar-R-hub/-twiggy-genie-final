import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
if(!process.env.TEST_DATABASE_URL)throw Error('Set TEST_DATABASE_URL to a dedicated test database; do not use production.');
const secret='integration-test-only-'+Math.random().toString(36).repeat(4);
const ports=[3161,3162];
const running=new Set();
async function start(port){
 const proc=spawn(process.execPath,['--import','tsx','server.ts'],{env:{...process.env,DATABASE_URL:process.env.TEST_DATABASE_URL,JWT_SECRET_KEY:secret,NODE_ENV:'production',PORT:String(port),APP_URL:'http://127.0.0.1:'+port},stdio:['ignore','inherit','inherit']});
 running.add(proc);proc.once('exit',()=>running.delete(proc));
 for(let i=0;i<60;i++){
  if(proc.exitCode!==null)throw Error('Server exited during startup');
  try{const r=await fetch('http://127.0.0.1:'+port+'/api/health');if(r.ok){assert.equal((await r.json()).storage,'postgres');return proc;}}catch{}
  await new Promise(r=>setTimeout(r,300));
 }
 throw Error('Postgres server startup timeout');
}
async function stop(proc){if(proc.exitCode===null){proc.kill('SIGTERM');await once(proc,'exit');}}
const request=async(port,url,token,body)=>{
 const r=await fetch('http://127.0.0.1:'+port+url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 assert.ok(r.ok,`HTTP ${r.status}: ${url}`);return r.json();
};
const rpc=async(port,token,name,args={})=>{
 const result=await request(port,'/mcp',token,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
 return {error:!!result.result.isError,data:result.result.structuredContent??JSON.parse(result.result.content[0].text)};
};
try{
 const a=await start(ports[0]),b=await start(ports[1]);
 const {token,user}=await request(ports[0],'/api/eval/token',null,{diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500});
 assert.equal((await rpc(ports[0],token,'add_to_cart',{dish_id:'D0001',quantity:1})).error,false);
 assert.equal((await rpc(ports[1],token,'view_cart')).data.items.length,1);
 const preview=await rpc(ports[0],token,'preview_order');
 assert.equal(preview.error,false);
 await stop(a);
 const restarted=await start(ports[0]);
 assert.equal((await request(ports[0],'/api/profile',token)).user.user_id,user.user_id);
 assert.equal((await rpc(ports[0],token,'view_cart')).data.items.length,1);
 const id=preview.data.confirmation_id;
 const out=await Promise.all([rpc(ports[0],token,'place_order',{confirmation_id:id,idempotency_key:'first'}),rpc(ports[1],token,'place_order',{confirmation_id:id,idempotency_key:'second'})]);
 assert.equal(out.filter(r=>!r.error).length,1);
 const order=out.find(r=>!r.error).data.order_id;
 await stop(restarted);await stop(b);
 await start(ports[0]);
 const orders=await request(ports[0],'/api/orders',token);
 assert.equal(orders.orders.filter(x=>x.order_id===order).length,1);
 assert.equal((await request(ports[0],'/api/cart',token)).cart.items.length,0);
 const proof=await request(ports[0],'/api/proof/ledger',token);
 assert.ok(proof.verification.valid);assert.ok(proof.entries.length>2);
 console.log('PASS: PostgreSQL persistence across app restarts, two independent workers, persisted bearer/profile/cart/confirmation/order/proofs, atomic cross-worker checkout.');
}finally{await Promise.all([...running].map(stop));}
