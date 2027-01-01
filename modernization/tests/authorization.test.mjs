import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AuthorizationPolicy,AuthorizationError} from '../dist/authorization.js';
const issuer='https://id.example/';
const audience='https://mcp.example/mcp';
const now=()=>Math.floor(Date.now()/1000);
const info=(overrides={})=>({token:'test-only',clientId:'client',extra:{issuer,subject:'alice'},resource:new URL(audience),scopes:['read'],expiresAt:now()+120,...overrides});
const policy=(verifier,operations={'resource:list':['read'],'tool:write':['write'],'prompt:hello':[]})=>new AuthorizationPolicy({issuer,audience,operations,verifier:{verifyAccessToken:verifier}});
const invalid=e=>e instanceof AuthorizationError && e.code==='invalid_token' && e.message==='Authentication required';
const denied=e=>e instanceof AuthorizationError && e.code==='forbidden';

test('actual SDK verifier sees only strict bearer token and snapshot omits secret',async()=>{
    const response=info(); let seen;
    const p=policy(async t=>{seen=t;return response});
    const a=await p.authenticate('Bearer test-only');
    assert.equal(seen,'test-only');assert.equal(a.subject,'alice');assert.equal(a.issuer,issuer);
    assert.ok(Object.isFrozen(a));assert.ok(Object.isFrozen(a.scopes));assert.equal('token' in a,false);
    response.scopes.push('write');response.extra.subject='bob';
    p.authorize(a,'resource:list');p.authorize(a,'prompt:hello');
    assert.throws(()=>p.authorize(a,'tool:write'),denied);
    assert.throws(()=>p.authorize(a,'unknown'),denied);
});

test('missing, malformed, oversized and ambiguous headers never call verifier',async()=>{
    let calls=0;const p=policy(async()=>{calls++;return info()});
    for(const header of [undefined,null,'','Basic test','Bearer','Bearer x y','Bearer  x','Bearer x, Bearer y','Bearer x\r\nX: y','Bearer '+'a'.repeat(8192)])
        await assert.rejects(p.authenticate(header),invalid);
    assert.equal(calls,0);
});

test('rejects expired, malformed expiry, resource, issuer and subject even if verifier returns them',async()=>{
    for(const x of [
        {expiresAt:now()-1},{expiresAt:now()},{expiresAt:Infinity},{expiresAt:undefined},{expiresAt:3.14},
        {resource:undefined},{resource:new URL('https://other.example/mcp')},{resource:new URL(audience+'/')},
        {extra:{issuer:'https://other.example/',subject:'alice'}},{extra:{issuer,subject:''}},{extra:{issuer}},
        {clientId:''},{scopes:undefined},{scopes:['bad scope']},
    ]) await assert.rejects(policy(async()=>info(x)).authenticate('Bearer test-only'),invalid);
});

test('verifier exception redacted; no forged or cross-policy principals; owner binding separates client/subject',async()=>{
    await assert.rejects(policy(async()=>{throw new Error('SECRET_DO_NOT_LEAK')}).authenticate('Bearer test-only'),invalid);
    const p=policy(async t=>info(t==='bob'?{extra:{issuer,subject:'bob'}}:t==='other-client'?{clientId:'other'}:{}));
    const a=await p.authenticate('Bearer alice');const b=await p.authenticate('Bearer bob');
    const c=await p.authenticate('Bearer other-client');
    p.authorize(a,'resource:list',a.key);
    assert.throws(()=>p.authorize(b,'resource:list',a.key),denied);
    assert.throws(()=>p.authorize(c,'resource:list',a.key),denied);
    assert.throws(()=>p.authorize({...a},'resource:list'),invalid);
    assert.throws(()=>policy(async()=>info()).authorize(a,'resource:list'),invalid);
});

test('rules copied at construction, invalid config rejected',async()=>{
    const list=['read'];const rules={'resource:list':list};
    const p=policy(async()=>info(),rules);list[0]='write';rules.extra=[];
    const a=await p.authenticate('Bearer test-only');p.authorize(a,'resource:list');
    assert.throws(()=>p.authorize(a,'extra'),denied);
    assert.throws(()=>policy(async()=>info(),{'resource:list':['bad scope']}),TypeError);
    assert.throws(()=>new AuthorizationPolicy({issuer:'http://id.example/',audience,operations:{},verifier:{verifyAccessToken:async()=>info()}}),TypeError);
});

test('authorization rechecks expiry at use, including exact boundary',async t=>{
    t.mock.timers.enable({apis:['Date'],now:new Date('2027-01-01T00:00:00Z')});
    const p=policy(async()=>info({expiresAt:now()+1}));const a=await p.authenticate('Bearer test-only');
    p.authorize(a,'resource:list');
    t.mock.timers.tick(1000);
    assert.throws(()=>p.authorize(a,'resource:list'),invalid);
});
