// Shared helpers for isolated simulated-order demonstration scripts.
// No API keys, bearer tokens, group codes, user identities or raw chat bodies are written to reports.
export const assertDemo=(condition,message)=>{if(!condition)throw new Error(message)};
export function parseDemoArgs(args,extra=[]){
 if(args.includes('--help'))return null;
 const urlArg=args.find(a=>!a.startsWith('--'))??'http://127.0.0.1:3000';
 const target=new URL(urlArg);
 assertDemo(['http:','https:'].includes(target.protocol)&&!target.username&&!target.password&&!target.search&&!target.hash&&target.pathname.replace(/\/$/,'')==='','Supply an HTTP(S) origin only, without credentials, paths or query parameters.');
 const flags=new Set(args.filter(a=>a.startsWith('--')));
 for(const flag of flags)assertDemo(['--run','--help','--allow-memory',...extra].includes(flag),'Unknown demo option.');
 assertDemo(flags.has('--run'),'Add --run to authorize fresh synthetic users and simulated test orders on the selected target.');
 return {base:target.origin,flags};
}
export async function json(base,route,{token,method='GET',body,expected=200}={}){
 const res=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(25000)});
 assertDemo(res.status===expected,`${method} ${route.replace(/\/api\/group\/[^/]+/,'/api/group/<code>').replace(/\/api\/orders\/[^/]+\/stream/,'/api/orders/<id>/stream')} returned HTTP ${res.status}; expected ${expected}.`);
 return res.json();
}
export async function mint(base,profile){const r=await json(base,'/api/eval/token',{method:'POST',expected:201,body:profile});assertDemo(typeof r.token==='string'&&r.token.length>0,'No test token returned.');return r.token}
export async function chat(base,token,message,history=[],pending=null){
 return readSSE(base,'/api/chat/stream',{method:'POST',token,body:{message,history,pending_confirmation_id:pending},timeout:180000});
}
export async function readSSE(base,route,{method='GET',token,body,timeout=60000,stop}={}){
 const events=[];let complete=false,error=null,buffer='';
 try{
  const res=await fetch(base+route,{method,headers:{Accept:'text/event-stream','Content-Type':'application/json',Authorization:'Bearer '+token},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(timeout)});
  assertDemo(res.ok&&res.body&&res.headers.get('content-type')?.includes('text/event-stream'),'SSE unavailable (HTTP '+res.status+').');
  const decoder=new TextDecoder();
  outer:for await(const chunk of res.body){
   buffer+=(decoder.decode(chunk,{stream:true})).replace(/\r\n/g,'\n');
   let idx;
   while((idx=buffer.indexOf('\n\n'))!==-1){
    const frame=buffer.slice(0,idx);buffer=buffer.slice(idx+2);
    const lines=frame.split('\n').filter(x=>x.startsWith('data:'));
    if(!lines.length)continue;
    const ev=JSON.parse(lines.map(x=>x.slice(5).trimStart()).join('\n'));
    events.push(ev);
    if(stop?.(ev,events)){complete=true;break outer}
   }
  }
  complete=true;
 }catch(e){error=e?.name==='TimeoutError'||e?.name==='AbortError'?'SSE deadline exceeded':e?.message?.startsWith('SSE unavailable')?e.message:'SSE transport or JSON parse failure'}
 return {events,complete,error};
}
export const usageSummary=events=>{
 const usage=events.findLast(e=>e.type==='usage')?.usage;
 const attempted=Math.max(0,...events.filter(e=>e.type==='provider_request').map(e=>Number(e.request_index)||0),Number(usage?.requests)||0);
 return {requests:attempted,complete:Boolean(usage)&&usage.usage_reports===attempted&&usage.requests===attempted,input_tokens:usage?.input_tokens??null,output_tokens:usage?.output_tokens??null,thinking_tokens:usage?.thinking_tokens??null,cached_tokens:usage?.cached_tokens??null};
};
