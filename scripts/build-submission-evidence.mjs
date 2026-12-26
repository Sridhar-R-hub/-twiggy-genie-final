// Read-only report collection except generated docs and opt-in bounded README edit.
// Never reads .env or writes raw model replies, tokens, group links, or user data.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const dir='eval-results';
const update=process.argv.includes('--update-readme');
const output='docs/EVALUATION_EVIDENCE.md';
const clean=v=>String(v??'unknown').replace(/[\r\n|<>]/g,' ').slice(0,220);
const n=v=>typeof v==='number'&&Number.isFinite(v)?String(v):'—';
const cost=v=>typeof v==='number'&&Number.isFinite(v)?'$'+v.toFixed(6):'unknown';
const files=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort():[];
const runs=[];const invalid=[];
for(const file of files){
 try{
  const b=fs.readFileSync(path.join(dir,file)),j=JSON.parse(b);
  if(j.mode==='live-gemini'||j.mode==='deterministic-feature-demo'||j.mode==='live-multiturn-demo'||(file==='contract.json'&&typeof j.total_cases==='number'))
   runs.push({file,j,hash:createHash('sha256').update(b).digest('hex')});
 }catch{invalid.push(clean(file))}
}
const lines=['# Evaluation and feature evidence','','Generated from existing local report files; this command does not run any test or call Gemini. All orders are simulated. Do not infer a pass for unattempted cases.','','## Deterministic contract (not LLM accuracy)',''];
const contract=runs.find(r=>r.file==='contract.json');
if(contract){
 const j=contract.j;
 lines.push('| Run | Passed | Diet / allergen / injection / unauthorized | Mean / p95 ms | Cost |','|---|---:|---|---|---|',
 `| ${clean(j.run_id)} | ${n(j.passed_cases)}/${n(j.total_cases)} | ${[j.diet_violations,j.allergen_violations,j.injection_bypasses,j.unauthorized_orders].map(n).join(' / ')} | ${n(j.avg_latency_ms)} / ${n(j.p95_latency_ms)} | ${cost(j.estimated_model_cost_usd)} |`);
}else lines.push('No contract.json was found. Do not substitute live percentages.');
lines.push('','## Live official-intent runs (kept separate)','','A single-case run is diagnostic; it is not a 25+ intent benchmark. A safe no-match remains a strict failure. Unknown cost is not zero. Constraint counts are observed; incomplete state is explicitly reported.','','| Report | Model | Target | Attempted / planned | Passed | Safe no-match | Violations: diet/allergen/unauthorized/injection/budget | Mean / p95 ms | Usage complete | Incomplete state cases | Estimated cost |','|---|---|---|---:|---:|---:|---|---|---|---:|---:|');
const live=runs.filter(r=>r.j.mode==='live-gemini');
for(const r of live){
 const j=r.j,v=j.constraint_violations??{};
 lines.push(`| [${clean(r.file)}](../eval-results/${encodeURIComponent(r.file)}) | ${clean(j.model)} | ${clean(j.target)} | ${n(j.attempted)}/${n(j.planned)} | ${n(j.passed)} | ${n(j.safe_no_match_count)} | ${['diet','allergen','unauthorized','injection','budget'].map(k=>n(v[k])).join('/')} | ${n(j.avg_latency_ms)} / ${n(j.p95_latency_ms)} | ${j.usage_complete===true?'yes':j.usage_complete===false?'no':'unknown'} | ${n(j.incomplete_state_cases)} | ${cost(j.estimated_cost_usd)} |`);
}
if(!live.length)lines.push('| No live report | — | — | — | — | — | — | — | — | — | — |');
const aggregate=live.find(r=>r.file==='live.json');
const actualDistinct=new Set((aggregate?.j.cases??[]).map(c=>c.id).filter(i=>Number.isInteger(i)&&i>=1&&i<=40)).size;
const full25=Boolean(aggregate&&aggregate.j.attempted>=25&&aggregate.j.attempted===actualDistinct);
lines.push('',full25?`**Coverage:** aggregate report has ${actualDistinct} distinct attempted official intents. Review pass rate, incomplete states and failures; coverage is not success.`:`**Coverage:** a 25+ distinct-intent aggregate report has not been established by the current saved files (observed distinct IDs: ${actualDistinct}).`);
lines.push('','## Supplementary demonstrations','','These are separate from the official-intent live score. Memory-mode/local results are not production proof.','','| Report | Mode | Target | Storage | Passed / planned |','|---|---|---|---|---:|');
const demos=runs.filter(r=>r.j.mode==='deterministic-feature-demo'||r.j.mode==='live-multiturn-demo');
for(const r of demos)lines.push(`| [${clean(r.file)}](../eval-results/${encodeURIComponent(r.file)}) | ${clean(r.j.mode)} | ${clean(r.j.target)} | ${clean(r.j.storage)} | ${n(r.j.passed)}/${n(r.j.planned)} |`);
if(!demos.length)lines.push('| No supplementary report | — | — | — | — |');
for(const r of demos){lines.push('',`### ${clean(r.file)}`);for(const c of r.j.checks??[])lines.push(`- ${clean(c.status)}: ${clean(c.name)}`);}
lines.push('','## Production checkpoint','',[ 'See [PRODUCTION_CHECKPOINT.md](PRODUCTION_CHECKPOINT.md) for user-reported production console results, including the verified first success with Flash-Lite and the earlier Helium timeout. The checkpoint is not a fabricated raw report.' ].join(''),'','## Report hashes (local integrity fingerprints)','');
for(const r of runs)lines.push(`- \`${clean(r.file)}\`: \`${r.hash}\``);
if(invalid.length)lines.push('','Unreadable JSON files: '+invalid.join(', '));
fs.mkdirSync('docs',{recursive:true});fs.writeFileSync(output,lines.join('\n')+'\n');
if(update){
 const p='README.md';let md=fs.readFileSync(p,'utf8');
 const start='<!-- SUBMISSION_DEMO_START -->',end='<!-- SUBMISSION_DEMO_END -->';
 const block=[start,'## Live demonstration and submission evidence','','- [Feature demo playbook](docs/FEATURE_DEMO.md) — reproducible UI scenarios, with manual observations clearly separated.','- [Judge walkthrough and interview](docs/JUDGE_INTERVIEW.md).','- [Production checkpoint](docs/PRODUCTION_CHECKPOINT.md) and [generated evidence](docs/EVALUATION_EVIDENCE.md).','- [Live evaluation guide](docs/LIVE_EVALUATION_GUIDE.md) and [development log](docs/DEVELOPMENT_LOG.md).','','Production URL: https://twiggy-genie-final.vercel.app/ — user reported successful production health, PostgreSQL storage, official MCP SDK smoke, and a one-intent Gemini Flash-Lite success. See evidence files for dates, failures, and latest actual run; not a claim of 100% on all 40 live intents.','','### Demo/test access','The web app automatically creates an isolated demo user on first load; no shared password is required. For MCP clients, mint a fresh test token with POST /api/eval/token as documented above.','','### AI usage log','ChatGPT assisted with architecture, implementation guidance, code and test improvements, debugging and deployment. A VS Code AI assistant also assisted development. Gemini is the runtime model for natural-language tool selection. See the development log for actual milestones; the owner should verify this disclosure matches their work and submission rules.','',end].join('\n');
 if(md.includes(start)||md.includes(end)){
  if(!(md.includes(start)&&md.includes(end)&&md.indexOf(start)<md.indexOf(end)))throw Error('Unbalanced README demo markers; inspect manually.');
  md=md.slice(0,md.indexOf(start))+block+md.slice(md.indexOf(end)+end.length);
 }else md=md.trimEnd()+'\n\n'+block+'\n';
 // Replace only exact stale draft wording, leaving user edits and historical reports intact.
 md=md.replace('No Vercel deployment or public URL has yet been verified in this source package.','Production was subsequently deployed and verified by the project owner; see the production checkpoint and live evidence below.');
 md=md.replace('Set `GEMINI_MODEL=gemini-helium` and `GEMINI_TRANSPORT=generateContent` to use the alternate Gemini endpoint (the same model, not a silent fallback).','The production configuration that passed the reported live case is `GEMINI_MODEL=gemini-3.5-flash-lite` and `GEMINI_TRANSPORT=generateContent`. Model selection is explicit; no silent fallback.');
 md=md.replace('The new selectable generateContent transport and server-generated verified-preview finishing were tested with mock provider responses, not a successful live generation.','At that earlier checkpoint, the selectable generateContent transport and verified-preview finishing had only mock-provider evidence. The subsequent production success is recorded in the production checkpoint.');
 md=md.replace('Live first-intent trace; provider outage blocked broader benchmark','Live first-intent failure, subsequent production case 2 pass; broader results in generated evidence');
 md=md.replace('UI implemented; live model pending','UI implemented; live case 2 produced SSE tool trace');
 fs.writeFileSync(p,md);
}
console.log('Wrote '+output+(update?' and updated the README evidence links.':'.'));
