import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const base=(process.argv[2]||'http://127.0.0.1:3000').replace(/\/$/,'');
const mint=async()=> {
 const res=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500})});
 assert.equal(res.status,201);
 return (await res.json()).token;
};
const connect=async()=>{
 const token=await mint();
 const client=new Client({name:'twiggy-judge-smoke',version:'1.0.0'});
 await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
 return {client,token};
};
const a=await connect(),b=await connect();
const call=async(c,name,args={})=>{
 const r=await c.callTool({name,arguments:args});
 return {error:Boolean(r.isError),data:r.structuredContent??JSON.parse(r.content[0].text)};
};
try {
 const list=await a.client.listTools();
 assert.equal(list.tools.length,10);
 for(const t of list.tools)assert.ok(t.inputSchema&&t.outputSchema);
 assert.equal((await call(a.client,'place_order',{confirmation_id:'fake'})).error,true);
 assert.equal((await call(a.client,'add_to_cart',{dish_id:'D0002',quantity:1})).error,true);
 assert.equal((await call(a.client,'add_to_cart',{dish_id:'D0010',quantity:1})).error,true);
 assert.equal((await call(a.client,'add_to_cart',{dish_id:'D0001',quantity:1})).error,false);
 assert.equal((await call(b.client,'view_cart')).data.items.length,0);
 const preview=await call(a.client,'preview_order');
 assert.equal(preview.error,false);
 const id=preview.data.confirmation_id;
 assert.equal((await call(b.client,'place_order',{confirmation_id:id})).error,true);
 // Concurrent checkout must produce at most one order (different idempotency keys).
 const out=await Promise.all([call(a.client,'place_order',{confirmation_id:id,idempotency_key:'A'}),call(a.client,'place_order',{confirmation_id:id,idempotency_key:'B'})]);
 assert.equal(out.filter(x=>!x.error).length,1);
 const order=out.find(x=>!x.error).data.order_id;
 assert.equal((await call(b.client,'track_order',{order_id:order})).error,true);
 assert.equal((await call(a.client,'track_order',{order_id:order})).error,false);
 const ledger=await (await fetch(base+'/api/proof/ledger',{headers:{Authorization:'Bearer '+a.token}})).json();
 assert.ok(ledger.verification.valid);assert.ok(ledger.entries.length);
 assert.equal((await call(a.client,'cancel_order',{order_id:order})).error,false);
 console.log('PASS: official MCP SDK handshake, 10 schemas, diet/allergen rejection, isolated carts, cross-user confirmation/order denial, concurrent checkout, proof chain, tracking, cancellation.');
}finally{await a.client.close();await b.client.close();}
