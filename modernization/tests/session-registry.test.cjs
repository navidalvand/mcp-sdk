const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SessionRegistry, SessionCapacityError, SessionDrainTimeoutError } = require('../src/session-registry.ts');
const noop = () => {};
const read = (registry,id,principal) => {
  const lease=registry.acquire(id,principal);
  if (!lease) return undefined;
  try { return lease.value; } finally { lease.release(); }
};

test('validates options/principal/disposer; issues opaque cryptographic IDs', async () => {
  for (const option of [{maxSessions:0, ttlMs:5},{maxSessions:1,ttlMs:Infinity},{maxSessions:1.5,ttlMs:5},{maxSessions:1,ttlMs:5,drainTimeoutMs:0},{maxSessions:1,ttlMs:5,drainTimeoutMs:2147483648},{maxSessions:1,ttlMs:5,maxLeasesPerSession:0}]) {
    assert.throws(() => new SessionRegistry(option), RangeError);
  }
  const registry = new SessionRegistry({maxSessions:2,ttlMs:100});
  assert.throws(() => registry.create('', {}, noop), TypeError);
  assert.throws(() => registry.create('   ', {}, noop), TypeError);
  assert.throws(() => registry.create('a', {}, undefined), TypeError);
  const a = registry.create('alice', 1, noop);
  const b = registry.create('alice', 2, noop);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a,b);
  assert.equal(read(registry,a,'alice'),1);
  await registry.shutdown();
});

test('wrong principal cannot read or close; owner close once', async () => {
  const registry = new SessionRegistry({maxSessions:1,ttlMs:100});
  let disposed=0;
  const id = registry.create('alice', 'secret', () => { disposed++; });
  assert.equal(read(registry,id,'bob'),undefined);
  assert.equal(await registry.close(id,'bob'),false);
  assert.equal(await registry.close('missing','alice'),false);
  assert.equal(read(registry,id,'alice'),'secret');
  assert.equal(await registry.close(id,'alice'),true);
  assert.equal(await registry.close(id,'alice'),false);
  assert.equal(disposed,1);
  assert.equal(read(registry,id,'alice'),undefined);
  await registry.shutdown();
});

test('fixed TTL, denies at expiry boundary; explicit expiration reaps only expired entries', async () => {
  let now=0;
  const registry=new SessionRegistry({maxSessions:2, ttlMs:10, now:()=>now});
  const disposed=[];
  const a=registry.create('a','first',v=>disposed.push(v));
  now=5;
  const b=registry.create('b','second',v=>disposed.push(v));
  assert.equal(read(registry,a,'a'),'first');
  now=10;
  assert.equal(read(registry,a,'a'),undefined);
  assert.equal(read(registry,b,'b'),'second');
  assert.throws(()=>registry.create('c',null,noop),SessionCapacityError);
  assert.equal(await registry.expire(),1);
  assert.deepEqual(disposed,['first']);
  assert.equal(registry.size,1);
  now=15;
  assert.equal(await registry.expire(),1);
  assert.deepEqual(disposed,['first','second']);
  assert.equal(registry.size,0);
});

test('backward or invalid injected time fails closed',async()=>{
  let now=3;
  const registry=new SessionRegistry({maxSessions:1,ttlMs:10,now:()=>now});
  const id=registry.create('a',1,noop);
  now=2;
  assert.throws(()=>read(registry,id,'a'),/clock/);
  now=NaN;
  await assert.rejects(registry.expire(),/clock/);
  await registry.shutdown();
});

test('capacity includes pending close; concurrent and reentrant close cannot dispose twice',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:10});
  let resume, count=0;
  const gate=new Promise(resolve=>{resume=resolve;});
  let id;
  id=registry.create('a',1,async()=>{
    count++;
    assert.equal(await registry.close(id,'a'),false);
    assert.equal(read(registry,id,'a'),undefined);
    assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
    await gate;
  });
  const first=registry.close(id,'a');
  assert.equal(await registry.close(id,'a'),false);
  assert.equal(registry.size,1);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  resume();
  assert.equal(await first,true);
  assert.equal(registry.size,0);
  assert.equal(count,1);
  assert.ok(registry.create('a',2,noop));
  await registry.shutdown();
});

test('disposal rejection is visible; expiry drains every candidate despite errors',async()=>{
  let now=0;
  const registry=new SessionRegistry({maxSessions:2,ttlMs:1,now:()=>now});
  const id=registry.create('a',1,()=>{throw new Error('close failed')});
  await assert.rejects(registry.close(id,'a'),/close failed/);
  assert.equal(registry.size,1);
  const expiryRegistry=new SessionRegistry({maxSessions:2,ttlMs:1,now:()=>now});
  let drained=false;
  expiryRegistry.create('a',1,()=>{throw new Error('expiry failed')});
  expiryRegistry.create('b',2,()=>{drained=true;});
  now=1;
  await assert.rejects(expiryRegistry.expire(),{name:'AggregateError'});
  assert.equal(drained,true);
  assert.equal(expiryRegistry.size,1);
  await assert.rejects(registry.shutdown(),{name:'AggregateError'});
  await assert.rejects(expiryRegistry.shutdown(),{name:'AggregateError'});
});

test('shutdown idempotent, drains pending closure and live entries; rejects all new admission',async()=>{
  const registry=new SessionRegistry({maxSessions:2,ttlMs:100});
  let release, count=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const a=registry.create('a',1,async()=>{ count++; await gate; });
  const b=registry.create('b',2,()=>{count++;});
  const close=registry.close(a,'a');
  const stop=registry.shutdown();
  assert.equal(stop,registry.shutdown());
  assert.equal(read(registry,b,'b'),undefined);
  assert.equal(await registry.close(b,'b'),false);
  assert.throws(()=>registry.create('c',3,noop),/stopped/);
  assert.equal(await registry.expire(),0);
  release();
  await close;
  await stop;
  assert.equal(count,2);
  assert.equal(registry.size,0);
});

test('shutdown collects failures and drains every disposer',async()=>{
  const registry=new SessionRegistry({maxSessions:2,ttlMs:100});
  let second=false;
  registry.create('a',1,()=>{throw new Error('failure');});
  registry.create('b',2,()=>{second=true;});
  const p=registry.shutdown();
  await assert.rejects(p,{name:'AggregateError'});
  assert.equal(registry.shutdown(),p);
  assert.equal(second,true);
  assert.equal(registry.size,1);
});

test('failed cleanup reserves capacity so repeated teardown failures cannot create unbounded sessions',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100});
  const id=registry.create('a',1,()=>{throw new Error('uncertain cleanup')});
  await assert.rejects(registry.close(id,'a'),/uncertain cleanup/);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  assert.equal(read(registry,id,'a'),undefined);
  await assert.rejects(registry.shutdown(),{name:'AggregateError'});
});

test('disposer cannot deadlock registry by awaiting reentrant shutdown',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100});
  registry.create('a',1,async()=>{
    await assert.rejects(registry.shutdown(),/Cannot shut down from a session disposer/);
  });
  await registry.shutdown();
  assert.equal(registry.size,0);
});

test('leases keep resources alive through close, deny new acquisition, release exactly once',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100,maxLeasesPerSession:2});
  let disposed=0;
  const id=registry.create('a',1,()=>{disposed++;});
  const first=registry.acquire(id,'a');
  const second=registry.acquire(id,'a');
  assert.equal(first.value,1);
  assert.equal(registry.acquire(id,'a'),undefined);
  assert.equal(registry.acquire(id,'b'),undefined);
  const closed=registry.close(id,'a');
  assert.equal(registry.acquire(id,'a'),undefined);
  first.release();
  first.release(); // must not decrement second lease
  await Promise.resolve();
  assert.equal(disposed,0);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  second.release();
  await closed;
  assert.equal(disposed,1);
  assert.equal(registry.size,0);
});

test('expired session rejects every new lease but waits for existing lease',async()=>{
  let now=0;
  const registry=new SessionRegistry({maxSessions:1,ttlMs:10,now:()=>now});
  let disposed=false;
  const id=registry.create('a',1,()=>{disposed=true;});
  const lease=registry.acquire(id,'a');
  now=10;
  assert.equal(registry.acquire(id,'a'),undefined);
  const expired=registry.expire();
  assert.equal(registry.acquire(id,'a'),undefined);
  await Promise.resolve();
  assert.equal(disposed,false);
  lease.release();
  assert.equal(await expired,1);
  assert.equal(disposed,true);
});

test('close deadline does not dispose active lease or free capacity; late release reaps once',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100,drainTimeoutMs:15});
  let disposed=0;
  const id=registry.create('a',1,()=>{disposed++;});
  const lease=registry.acquire(id,'a');
  await assert.rejects(registry.close(id,'a'),SessionDrainTimeoutError);
  assert.equal(disposed,0);
  assert.equal(registry.acquire(id,'a'),undefined);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  lease.release();
  await registry.shutdown();
  assert.equal(disposed,1);
  assert.equal(registry.size,0);
});

test('shutdown deadline also bounds pending disposer; capacity retained until true settlement',async()=>{
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100,drainTimeoutMs:15});
  let resume, count=0;
  const gate=new Promise(resolve=>{resume=resolve;});
  registry.create('a',1,async()=>{ count++; await gate; });
  const stop=registry.shutdown();
  await assert.rejects(stop,SessionDrainTimeoutError);
  assert.equal(registry.shutdown(),stop);
  assert.equal(count,1);
  assert.equal(registry.size,1);
  assert.throws(()=>registry.create('a',2,noop),/stopped/);
  resume();
  // Wait for underlying disposal rather than treating timed out shutdown as success.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(registry.size,0);
  assert.equal(count,1);
});

test('expiry deadline with late disposer settlement keeps capacity reserved',async()=>{
  let now=0, resume;
  const gate=new Promise(resolve=>{resume=resolve;});
  const registry=new SessionRegistry({maxSessions:1,ttlMs:1,drainTimeoutMs:15,now:()=>now});
  const id=registry.create('a',1,()=>gate);
  now=1;
  await assert.rejects(registry.expire(),SessionDrainTimeoutError);
  assert.equal(registry.acquire(id,'a'),undefined);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  resume();
  await registry.shutdown();
  assert.equal(registry.size,0);
});

test('late cleanup rejection after timeout remains reserved and reported on shutdown',async()=>{
  let rejectLate;
  const gate=new Promise((_,reject)=>{rejectLate=reject;});
  const registry=new SessionRegistry({maxSessions:1,ttlMs:100,drainTimeoutMs:15});
  const id=registry.create('a',1,()=>gate);
  await assert.rejects(registry.close(id,'a'),SessionDrainTimeoutError);
  rejectLate(new Error('late uncertain cleanup'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(registry.size,1);
  assert.throws(()=>registry.create('a',2,noop),SessionCapacityError);
  await assert.rejects(registry.shutdown(),error=>error instanceof AggregateError && error.errors[0].message==='late uncertain cleanup');
});
