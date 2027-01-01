import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionLimiter,boundedJson} from '../dist/execution-limits.js';
const config={maxConcurrent:1,timeoutMs:1000,shutdownMs:20,maxBytes:100,maxNodes:20,maxDepth:4};
const code=(name)=>e=>e.code===name&&e.message===name;
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject}}
const tick=()=>new Promise(r=>setImmediate(r));
test('successful work releases immediately; provider exception redacted',async()=>{
 const limiter=new ExecutionLimiter(config);
 assert.equal(JSON.stringify(await limiter.run(()=>({ok:true}))), '{"ok":true}');
 assert.equal(limiter.activeCount,0);
 await assert.rejects(limiter.run(()=>{throw Error('SECRET');}),code('PROVIDER_FAILED'));
 assert.equal(limiter.activeCount,0);
});
test('timeout signals provider but ignored work keeps its slot; late rejection handled',async()=>{
 const limiter=new ExecutionLimiter({...config,timeoutMs:15});
 const pending=deferred();let signal;
 await assert.rejects(limiter.run(s=>{signal=s;return pending.promise}),code('TIMEOUT'));
 assert.equal(signal.aborted,true);assert.equal(limiter.activeCount,1);
 await assert.rejects(limiter.run(()=>null),code('OVERLOADED'));
 pending.reject(Error('LATE SECRET'));await tick();assert.equal(limiter.activeCount,0);
 assert.equal(await limiter.run(()=>17),17);
});
test('caller cancellation before admission and during work; no queued provider',async()=>{
 const limiter=new ExecutionLimiter(config);
 const c=new AbortController();let invoked=false;
 c.abort();await assert.rejects(limiter.run(()=>{invoked=true;},c.signal),code('CANCELLED'));assert.equal(invoked,false);
 const d=new AbortController(),pending=deferred();let providerSignal;
 const task=limiter.run(s=>{providerSignal=s;return pending.promise},d.signal);
 await tick();d.abort();await assert.rejects(task,code('CANCELLED'));assert.equal(providerSignal.aborted,true);
 await assert.rejects(limiter.run(()=>null),code('OVERLOADED'));
 pending.resolve('late');await tick();assert.equal(limiter.activeCount,0);
});
test('shutdown blocks admission, aborts callers, reports lingering task honestly',async()=>{
 const limiter=new ExecutionLimiter(config);const pending=deferred();let providerSignal;
 const task=limiter.run(s=>{providerSignal=s;return pending.promise});
 const check=assert.rejects(task,code('SHUTTING_DOWN'));await tick();
 assert.deepEqual(await limiter.shutdown(),{drained:false,remaining:1});await check;
 assert.equal(providerSignal.aborted,true);assert.equal(limiter.activeCount,1);
 await assert.rejects(limiter.run(()=>null),code('SHUTTING_DOWN'));
 pending.resolve('late');await tick();assert.deepEqual(await limiter.shutdown(),{drained:true,remaining:0});
});
test('UTF-8 JSON bytes exact for unicode, escapes and numbers; oversized results rejected',async()=>{
 const v={s:'é😀\ud800\n"\\',n:-1e-7,a:[true,null]};
 const json=JSON.stringify(v),bytes=Buffer.byteLength(json);
 assert.equal(JSON.stringify(boundedJson(v,{...config,maxBytes:bytes})),json);
 assert.throws(()=>boundedJson(v,{...config,maxBytes:bytes-1}),code('RESULT_TOO_LARGE'));
 const limiter=new ExecutionLimiter({...config,maxBytes:8});
 await assert.rejects(limiter.run(()=>({s:'a'.repeat(100)})),code('RESULT_TOO_LARGE'));assert.equal(limiter.activeCount,0);
});
test('invalid/cyclic/deep/wide result rejects without accessor execution',()=>{
 let called=false;const getter={get secret(){called=true;return 'SECRET';}};
 const cyclic={};cyclic.self=cyclic;
 for(const invalid of [getter, cyclic, [,,], {n:NaN}, new Date(), {s:undefined}, {f(){}}])
  assert.throws(()=>boundedJson(invalid,config),code('INVALID_RESULT'));
 assert.equal(called,false);
 assert.throws(()=>boundedJson({a:{b:{c:{d:{e:1}}}}},config),code('RESULT_TOO_LARGE'));
 assert.throws(()=>boundedJson(Array.from({length:20},()=>1),config),code('RESULT_TOO_LARGE'));
 const proto=JSON.parse('{"__proto__":{"bad":true}}');
 const result=boundedJson(proto,config);assert.equal(Object.getPrototypeOf(result),null);assert.equal(result.__proto__.bad,true);
});
test('CPU blocking cannot be preempted but elapsed deadline still fails closed',async()=>{
 const limiter=new ExecutionLimiter({...config,timeoutMs:10});
 let signal;
 await assert.rejects(limiter.run(s=>{signal=s;const end=performance.now()+20;while(performance.now()<end){};return 'late';}),code('TIMEOUT'));
 assert.equal(signal.aborted,true);await tick();assert.equal(limiter.activeCount,0);
});
