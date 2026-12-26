import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { app, ensurePersistenceReady } from './server/app.ts';
import { closePersistence, storageMode } from './server/persistence.ts';
import { isGeminiConfigured } from './server/agent.ts';

const PORT=Number(process.env.PORT||3000);
async function startServer(){
  await ensurePersistenceReady();
  if(process.env.NODE_ENV==='production'&&!isGeminiConfigured())console.warn('Live chat unavailable: configure GEMINI_API_KEY');
  if(process.env.NODE_ENV==='production'){
    const distPath=path.resolve(process.cwd(),'dist');
    if(fs.existsSync(distPath)){
      app.use(express.static(distPath));
      app.get(/^(?!\/api\/|\/mcp).*/,(_req,res)=>res.sendFile(path.join(distPath,'index.html')));
    }
  }else{
    const vite=await createViteServer({server:{middlewareMode:true},appType:'spa'});
    app.use(vite.middlewares);
  }
  const server=app.listen(PORT,'0.0.0.0',()=>console.log(`Twiggy Genie server running at http://localhost:${PORT} (${storageMode})`));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>void closePersistence().finally(()=>process.exit(0))));
}
startServer().catch(err=>{console.error('Failed to start server:',err instanceof Error?err.message:'unknown');process.exit(1);});
