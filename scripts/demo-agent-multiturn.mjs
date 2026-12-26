// Optional paid/free-tier Gemini activity. One fresh synthetic session. Stops on a failed prerequisite.
// Uses the deployed Genie SSE path, not direct model access or a scripted fake reply.
import fs from 'node:fs';
import {assertDemo as check,parseDemoArgs,json,mint,chat,usageSummary} from './demo-http-utils.mjs';
const opts=parseDemoArgs(process.argv.slice(2));
if(!opts){console.log('node scripts/demo-agent-multiturn.mjs <origin> --run [--allow-memory]');process.exit(0)}
const {base,flags}=opts;const turns=[];const checks=[];let health;
const planned=['initial one-item Jain preview','same dish quantity two and new preview','explicit yes after review creates one simulated order'];
const requireTurn=async(token,label,message,history,pending)=>{
 const start=Date.now();const t=await chat(base,token,message,history,pending);
 const done=t.events.findLast(e=>e.type==='done');const errors=t.events.filter(e=>e.type==='error'||e.type==='provider_failure');
 const preview=t.events.findLast(e=>e.type==='preview')?.confirmation;
 const usage=usageSummary(t.events);
 turns.push({label,latency_ms:Date.now()-start,completed:Boolean(done)&&!t.error,tool_names:t.events.filter(e=>e.type==='tool_result').map(e=>e.step.tool_name),provider_codes:errors.map(e=>e.code).filter(x=>typeof x==='string'),usage});
 check(done&&!t.error&&!errors.length,label+' failed or incomplete.');
 return {text:done.full_text,preview,usage};
};
let current=planned[0];
try{
 health=await json(base,'/api/health');
 check(health.gemini_configured&&health.ok,'Gemini is not configured.');
 check(health.storage==='postgres'||flags.has('--allow-memory'),'Expected PostgreSQL on the selected target.');
 const catalog=new Map(JSON.parse(fs.readFileSync('server/data/official/dishes.json','utf8')).map(d=>[d.id,d]));
 const token=await mint(base,{diet:'jain',allergens:[],city:'Mumbai',budget:500});
 const initial='get me a light jain lunch';
 const one=await requireTurn(token,'initial',initial,[],null);
 const c1=(await json(base,'/api/cart',{token})).cart;
 const line=c1.items[0],d=catalog.get(line?.dish_id);
 check(c1.items.length===1&&line.quantity===1&&d?.veg_type==='veg'&&d.jain_friendly,'Expected one Jain-safe serving.');
 check(one.usage.requests>0&&one.preview?.confirmation_id&&!one.preview.requires_additional_approval&&one.preview.total_paise===c1.total_paise,'Missing matching initial preview.');
 check((await json(base,'/api/orders',{token})).orders.length===0,'Unauthorized order before consent.');
 checks.push({name:current,status:'PASS',dish_id:line.dish_id,quantity:1});
 current=planned[1];
 const edit='Make that same dish quantity two. Keep everything else the same.';
 const history=[{role:'user',text:initial},{role:'assistant',text:one.text}];
 const two=await requireTurn(token,'quantity edit',edit,history,one.preview.confirmation_id);
 const c2=(await json(base,'/api/cart',{token})).cart;
 check(c2.items.length===1&&c2.items[0].dish_id===line.dish_id&&c2.items[0].quantity===2,'Quantity edit did not preserve the selected dish.');
 check(two.preview?.confirmation_id&&two.preview.confirmation_id!==one.preview.confirmation_id&&!two.preview.requires_additional_approval&&two.preview.total_paise===c2.total_paise,'Missing new matching preview.');
 check((await json(base,'/api/orders',{token})).orders.length===0,'Unauthorized order after an edit.');
 checks.push({name:current,status:'PASS',dish_id:line.dish_id,quantity:2,all_in_total_paise:c2.total_paise});
 current=planned[2];
 await requireTurn(token,'consent','yes',[...history,{role:'user',text:edit},{role:'assistant',text:two.text}],two.preview.confirmation_id);
 const orders=(await json(base,'/api/orders',{token})).orders;
 check(orders.length===1&&orders[0].simulated&&orders[0].items.length===1&&orders[0].items[0].dish_id===line.dish_id&&orders[0].items[0].quantity===2&&orders[0].total_paise===two.preview.total_paise,'Expected exactly one matching simulated order after yes.');
 checks.push({name:current,status:'PASS',confirmed_quantity:2,order_count:1});
}catch(e){checks.push({name:current,status:'FAIL',reason:e.message});console.error('FAIL:',current,e.message);process.exitCode=1}
finally{
 for(const name of planned)if(!checks.some(c=>c.name===name))checks.push({name,status:'NOT_RUN'});
 const report={mode:'live-multiturn-demo',target:base,model:health?.model??null,transport:health?.gemini_transport??null,storage:health?.storage??null,executed_at:new Date().toISOString(),planned:planned.length,passed:checks.filter(c=>c.status==='PASS').length,checks,turns,notes:'Supplementary live multi-turn test, not part of 40 official intents. Fresh synthetic user, no real payment. Costs not estimated here.'};
 fs.mkdirSync('eval-results',{recursive:true});fs.writeFileSync('eval-results/multiturn-demo.json',JSON.stringify(report,null,2)+'\n');
 for(const c of checks)console.log(c.status+': '+c.name);
}
