// Alternate transport to the same configured Gemini model. Based on the
// model's advertised generateContent capability; no silent fallback or retry.
export type GeminiPart = {
  text?:string;
  thought?:boolean;
  thoughtSignature?:string;
  functionCall?:{name:string;args?:Record<string,unknown>;id?:string};
  functionResponse?:{name:string;response:Record<string,unknown>;id?:string};
  [key:string]:unknown;
};
export type GeminiContent={role:'user'|'model';parts:GeminiPart[]};
export interface NormalizedProviderUsage {
 total_input_tokens?:number;
 total_output_tokens?:number;
 total_thought_tokens?:number;
 total_cached_tokens?:number;
 total_tokens?:number;
}
export interface GenerateStep {
 content:GeminiContent;
 calls:NonNullable<GeminiPart['functionCall']>[];
 text:string;
 usage?:NormalizedProviderUsage;
}
export async function requestGenerateContent(options:{
 model:string;apiKey:string;contents:GeminiContent[];instruction:string;
 declarations:Array<{name:string;description:string;parameters:unknown}>;
 signal:AbortSignal;
}):Promise<GenerateStep>{
 const model=options.model.replace(/^models\//,'');
 const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
  method:'POST',
  headers:{'Content-Type':'application/json','x-goog-api-key':options.apiKey},
  signal:options.signal,
  body:JSON.stringify({
   contents:options.contents,
   systemInstruction:{parts:[{text:options.instruction}]},
   tools:[{functionDeclarations:options.declarations.map(t=>({name:t.name,description:t.description,parametersJsonSchema:t.parameters}))}],
   generationConfig:{maxOutputTokens:2048,thinkingConfig:{thinkingLevel:'LOW'}},
  }),
 });
 if(!response.ok){
  // Consume the error body without logging or exposing it. Stable status is
  // sufficient for sanitized error classification. No retries.
  await response.body?.cancel().catch(()=>{});
  throw Object.assign(new Error('Gemini generateContent HTTP '+response.status),{status:response.status});
 }
 const body=await response.json() as {candidates?:Array<{content?:GeminiContent}>;usageMetadata?:{
  promptTokenCount?:number;candidatesTokenCount?:number;thoughtsTokenCount?:number;cachedContentTokenCount?:number;totalTokenCount?:number
 }};
 const content=body.candidates?.[0]?.content??{role:'model',parts:[]};
 const parts=content.parts??[];
 const calls=parts.flatMap(p=>p.functionCall?[p.functionCall]:[]);
 const u=body.usageMetadata;
 // Keep the entire original model content, including opaque thoughtSignature
 // fields on function calls. The agent appends function responses, not a
 // reconstructed function-call history.
 return {content:{...content,role:'model',parts},calls,text:parts.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('').trim(),
  usage:u?{total_input_tokens:u.promptTokenCount,total_output_tokens:u.candidatesTokenCount,total_thought_tokens:u.thoughtsTokenCount,total_cached_tokens:u.cachedContentTokenCount,total_tokens:u.totalTokenCount}:undefined};
}
