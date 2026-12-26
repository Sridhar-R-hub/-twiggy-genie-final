// Transport-level safeguards shared by Gemini agent calls and offline tests.
export class ProviderDeadlineError extends Error {
  constructor() { super('Gemini request deadline exceeded'); this.name='ProviderDeadlineError'; }
}
export class ClientDisconnectedError extends Error {
  constructor() { super('Chat client disconnected'); this.name='ClientDisconnectedError'; }
}

export function providerRequestTimeoutMs() {
  const value=Number(process.env.GEMINI_REQUEST_TIMEOUT_MS??30000);
  return Number.isFinite(value)&&value>=1000&&value<=60000?Math.round(value):30000;
}

// Explicit AbortSignal for the SDK/fetch plus a hard Promise deadline in case
// the caller or SDK does not observe cancellation. Late responses are ignored.
export async function boundedProviderCall<T>(
  operation:(signal:AbortSignal)=>PromiseLike<T>,
  timeoutMs:number,
  parent?:AbortSignal
):Promise<T> {
  if(parent?.aborted)throw new ClientDisconnectedError();
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let onAbort:(()=>void)|undefined;
  const deadline=new Promise<never>((_,reject)=>{
    const stop=(error:Error)=>{
      reject(error);
      controller.abort(error);
    };
    timer=setTimeout(()=>stop(new ProviderDeadlineError()),Math.max(1,timeoutMs));
    onAbort=()=>stop(new ClientDisconnectedError());
    parent?.addEventListener('abort',onAbort,{once:true});
    if(parent?.aborted)onAbort();
  });
  try {
    return await Promise.race([deadline,Promise.resolve().then(()=>{
      if(controller.signal.aborted)throw controller.signal.reason;
      return operation(controller.signal);
    })]);
  } finally {
    if(timer!==undefined)clearTimeout(timer);
    if(onAbort)parent?.removeEventListener('abort',onAbort);
  }
}

export type ProviderFailureCode='PROVIDER_TIMEOUT'|'CLIENT_DISCONNECTED'|'PROVIDER_QUOTA'|'PROVIDER_AUTH'|'PROVIDER_UNAVAILABLE'|'PROVIDER_BAD_REQUEST'|'PROVIDER_NETWORK'|'PROVIDER_ERROR';
export function classifyProviderFailure(error:unknown):{code:ProviderFailureCode;message:string} {
  const record=error as {status?:unknown;statusCode?:unknown;name?:unknown;message?:unknown;cause?:{code?:unknown}}|null;
  const status=Number(record?.status??record?.statusCode??0);
  // Never log or return the raw SDK error: it may include credentials, request
  // URLs or user data. Inspect only to classify the failure.
  const detail=String(record?.name??'')+' '+String(record?.message??'')+' '+String(record?.cause?.code??'');
  if(error instanceof ClientDisconnectedError)return {code:'CLIENT_DISCONNECTED',message:'The chat client disconnected. No model-driven order was placed.'};
  if(error instanceof ProviderDeadlineError||status===408||/timeout|timed out|TimeoutError|deadline exceeded/i.test(detail))return {code:'PROVIDER_TIMEOUT',message:'Gemini did not respond before the request deadline. No model-driven order was placed. Inspect your cart before retrying.'};
  if(status===429||/429|RESOURCE_EXHAUSTED|RateLimitError/i.test(detail))return {code:'PROVIDER_QUOTA',message:'Gemini quota/rate limit reached. Retry later.'};
  if(status===401||status===403||/401|403|API_KEY_INVALID|AuthenticationError|PermissionDenied/i.test(detail))return {code:'PROVIDER_AUTH',message:'Gemini authentication or permission failed. Check the server key and model access privately.'};
  if(status>=500&&status<600||/503|502|504|UNAVAILABLE|InternalServerError/i.test(detail))return {code:'PROVIDER_UNAVAILABLE',message:'Gemini service is temporarily unavailable. Retry later.'};
  if(status===400||status===404||/INVALID_ARGUMENT|NOT_FOUND|BadRequestError|NotFoundError/i.test(detail))return {code:'PROVIDER_BAD_REQUEST',message:'Gemini rejected the configured model or request. Check the configured model and SDK.'};
  if(/network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|APIConnectionError|socket/i.test(detail))return {code:'PROVIDER_NETWORK',message:'The server could not reach Gemini. Check internet connectivity and retry later.'};
  return {code:'PROVIDER_ERROR',message:'Gemini request failed. Check the sanitized server diagnostic. No model-driven order was placed.'};
}
