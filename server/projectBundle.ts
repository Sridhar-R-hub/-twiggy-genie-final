import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
const ROOT_FILES=['START_HERE.txt','README.md','ARCHITECTURE.md','DEPLOYMENT.md','VALIDATION.md','.env.example','.gitignore','package.json','package-lock.json','index.html','metadata.json','tsconfig.json','vite.config.ts','server.ts','vercel.json','VERCEL_SUBMISSION.md','JUDGE_WALKTHROUGH.md','render.yaml','Dockerfile','compose.yaml','.dockerignore'];
const DIRS=['api','src','server','tests','scripts','migrations','.github','eval-results'];
const OMIT=new Set(['node_modules','dist','.git','.DS_Store']);
const SECRET_PATTERNS=[/AIza[0-9A-Za-z\-_]{20,}/,/postgres(?:ql)?:\/\/[^/\s:]+:[^@\s]+@/i];
export const FULL_PROJECT_ZIP_NAME='twiggy-genie-upgraded.zip';
function files(){
  const found:string[]=[];
  function walk(rel:string){
    if(OMIT.has(path.basename(rel)) || (path.basename(rel).startsWith('.env')&&path.basename(rel)!=='.env.example'))return;
    if(!fs.existsSync(rel))return;
    const stat=fs.lstatSync(rel);
    if(stat.isSymbolicLink())return;
    if(stat.isDirectory())for(const part of fs.readdirSync(rel))walk(path.join(rel,part));
    else if(stat.isFile())found.push(rel);
  }
  for(const f of [...ROOT_FILES,...DIRS])walk(f);
  return found.sort();
}
export interface ProjectBundleInfo {zip_name:string;file_count:number;total_bytes:number;top_entries:string[]}
export function getProjectBundleInfo():ProjectBundleInfo {
  const selected=files();
  return {zip_name:FULL_PROJECT_ZIP_NAME,file_count:selected.length,total_bytes:selected.reduce((t,f)=>t+fs.statSync(f).size,0),top_entries:ROOT_FILES.filter(f=>fs.existsSync(f))};
}
export function getFullProjectZipOptions(){return {type:'nodebuffer' as const,platform:'DOS' as const,compression:'DEFLATE' as const,compressionOptions:{level:6}};}
export async function generateFullProjectZip(){
  const zip=new JSZip();
  for(const file of files()){
    const buf=fs.readFileSync(file);
    if(!/\.(jpg|jpeg|png|webp|ico)$/i.test(file)&&SECRET_PATTERNS.some(rx=>rx.test(buf.toString('utf8'))))throw new Error('Potential secret detected in '+file);
    zip.file(file.split(path.sep).join('/'),buf);
  }
  return zip.generateAsync(getFullProjectZipOptions());
}
