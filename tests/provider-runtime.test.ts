import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedProviderCall, classifyProviderFailure, ClientDisconnectedError, ProviderDeadlineError } from '../server/provider-runtime.ts';

test('bounded provider call returns result and passes a live signal',async()=>{
  const value=await boundedProviderCall(async signal=>{assert.equal(signal.aborted,false);return 42;},100);
  assert.equal(value,42);
});
test('provider deadline aborts a stalled request and ignores late results',async()=>{
  let signal:AbortSignal|undefined;
  const start=Date.now();
  await assert.rejects(boundedProviderCall(s=>{signal=s;return new Promise(()=>{});},20),ProviderDeadlineError);
  assert.equal(signal?.aborted,true);
  assert.ok(Date.now()-start<1000);
});
test('client disconnection interrupts provider; already disconnected never starts request',async()=>{
  const parent=new AbortController();
  let calls=0,signal:AbortSignal|undefined;
  const promise=boundedProviderCall(s=>{calls++;signal=s;return new Promise(()=>{});},1000,parent.signal);
  await Promise.resolve();parent.abort();
  await assert.rejects(promise,ClientDisconnectedError);
  assert.equal(signal?.aborted,true);
  await assert.rejects(boundedProviderCall(()=>{calls++;return Promise.resolve('bad');},100,parent.signal),ClientDisconnectedError);
  assert.equal(calls,1);
});
test('provider error classification never returns raw sensitive message',()=>{
  const bad='private-secret-example';
  for(const [error,code] of [
    [{status:429,message:bad},'PROVIDER_QUOTA'],
    [{status:403,message:bad},'PROVIDER_AUTH'],
    [{status:503,message:bad},'PROVIDER_UNAVAILABLE'],
    [{status:404,message:bad},'PROVIDER_BAD_REQUEST'],
    [new Error('fetch failed '+bad),'PROVIDER_NETWORK'],
    [new ProviderDeadlineError(),'PROVIDER_TIMEOUT'],
  ] as const){
    const result=classifyProviderFailure(error);
    assert.equal(result.code,code);
    assert.ok(!result.message.includes(bad));
  }
});
