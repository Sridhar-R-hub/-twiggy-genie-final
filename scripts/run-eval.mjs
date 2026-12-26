import fs from 'node:fs';
const base=(process.argv[2]||'http://127.0.0.1:3000').replace(/\/$/,'');
const response=await fetch(base+'/api/eval/run',{method:'POST'});
if(!response.ok)throw Error('Evaluation HTTP '+response.status);
const result=await response.json();
fs.mkdirSync('eval-results',{recursive:true});
fs.writeFileSync('eval-results/contract.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(result).filter(([k])=>k!=='cases')),null,2));
if(result.passed_cases!==result.total_cases)process.exitCode=1;
