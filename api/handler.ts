// Vercel's Node.js handler adapts the entire Express API without starting a
// long-lived port listener or importing the Vite development server.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { app, ensurePersistenceReady } from '../server/app.ts';

// Rewrites may provide the destination path or original pathname depending on
// the hosting runtime. Accept both, and constrain the internal path to API/MCP.
export function normalizeVercelUrl(input:string){
  const url=new URL(input,'http://localhost');
  const target=url.searchParams.get('__twiggy_path');
  url.searchParams.delete('__twiggy_path');
  if(url.pathname==='/api/handler'&&target&&(/^\/api\/[a-zA-Z0-9_./-]+$/.test(target)||target==='/mcp')&&!target.includes('..')){
    url.pathname=target;
  }
  return url.pathname+url.search;
}
export default async function handler(req:IncomingMessage,res:ServerResponse){
  try{
    await ensurePersistenceReady();
    req.url=normalizeVercelUrl(req.url||'/');
    app(req,res);
  }catch(error){
    console.error('Serverless initialization failed:',error instanceof Error?error.name:'unknown');
    if(!res.headersSent){res.statusCode=503;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:'SERVICE_UNAVAILABLE'}));}
    else res.end();
  }
}
