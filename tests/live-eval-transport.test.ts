import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { mkdtemp, cp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('live eval preserves partial SSE evidence and marks unknown provider usage/cost',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twiggy-live-eval-'));
  const root=process.cwd();
  await cp(resolve(root,'server/data/official'),join(dir,'server/data/official'),{recursive:true});
  let chats=0;
  const server=createServer((req,res)=>{
    const json=(v:unknown)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(v));};
    switch(req.url){
      case '/api/health':return json({gemini_configured:true,model:'mock-model'});
      case '/api/eval/token':return json({token:'synthetic-test-token',user:{latitude:19.076,longitude:72.8777,address:'Mumbai'}});
      case '/api/cart':return json({cart:{items:[],total_paise:0}});
      case '/api/orders':return json({orders:[]});
      case '/api/chat/stream':{
        chats++;
        req.resume();
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        const event=(v:unknown)=>res.write(`data: ${JSON.stringify(v)}\n\n`);
        event({type:'provider_request',request_index:1,timeout_ms:1000});
        event({type:'provider_usage',usage:{requests:1,input_tokens:100,output_tokens:10,thinking_tokens:0,cached_tokens:0,total_tokens:110,usage_reports:1}});
        event({type:'tool_result',step:{tool_name:'search_restaurants',is_error:false}});
        event({type:'provider_request',request_index:2,timeout_ms:1000});
        // Simulate abrupt interrupted stream after receiving real partial evidence.
        setTimeout(()=>res.destroy(),100);
        return;
      }
      default:res.writeHead(404).end();
    }
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address!=='string');
  try{
    const result=await new Promise<{code:number|null;stdout:string}>((ok,reject)=>{
      execFile(process.execPath,[resolve(root,'scripts/run-live-eval.mjs'),`http://127.0.0.1:${address.port}`,'--case=2'],{cwd:dir,timeout:15000,env:{...process.env,GEMINI_PRICING_MODEL:'mock-model',GEMINI_INPUT_USD_PER_MTOK:'1.5',GEMINI_OUTPUT_USD_PER_MTOK:'7.5',GEMINI_CACHED_INPUT_USD_PER_MTOK:'0.075'}},(err,stdout)=>{
        if(err&&typeof err.code!=='number'){reject(err);return;}
        ok({code:err?.code as number??0,stdout});
      });
    });
    const report=JSON.parse(await readFile(join(dir,'eval-results/live-case-2.json'),'utf8'));
    assert.equal(result.code,1);
    assert.equal(chats,1);
    assert.equal(report.passed,0);
    assert.equal(report.usage_complete,false);
    assert.equal(report.estimated_cost_usd,null);
    assert.equal(report.usage.requests,2);
    assert.equal(report.usage.input_tokens,100);
    assert.equal(report.cases[0].tool_calls,1);
    assert.equal(report.cases[0].state_observed,true);
    assert.ok(report.cases[0].diagnostic_codes.includes('CHAT_TRANSPORT_ERROR'));
  }finally{
    server.closeAllConnections();
    await new Promise<void>(r=>server.close(()=>r()));
    await rm(dir,{recursive:true,force:true});
  }
});
