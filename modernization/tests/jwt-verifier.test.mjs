import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,SignJWT,UnsecuredJWT} from 'jose';
import {OAuthError,OAuthErrorCode} from '@modelcontextprotocol/server';
import {createJwtVerifier} from '../dist/jwt-verifier.js';
import {AuthorizationPolicy,AuthorizationError} from '../dist/authorization.js';

const issuer='https://issuer.example/';
const audience='https://mcp.example/mcp';
const {publicKey,privateKey}=await generateKeyPair('RS256',{extractable:true});
const rogue=await generateKeyPair('RS256');
const ec=await generateKeyPair('ES256',{extractable:true});
const key={...await exportJWK(publicKey),kid:'k1',alg:'RS256',use:'sig'};
const options={issuer,audience,clientIds:['client-a'],algorithm:'RS256',jwks:{keys:[key]}};
const now=()=>Math.floor(Date.now()/1000);
const claims=(override={})=>{
    const t=now();
    return {iss:issuer,aud:audience,sub:'alice',client_id:'client-a',iat:t,nbf:t,exp:t+300,scope:'read write',...override};
};
const sign=(c=claims(),h={alg:'RS256',kid:'k1',typ:'at+jwt'},k=privateKey)=>new SignJWT(c).setProtectedHeader(h).sign(k);
const invalid=e=>e instanceof OAuthError && e.code===OAuthErrorCode.InvalidToken &&
    e.message==='Authentication required';
const deny=e=>e instanceof AuthorizationError && e.code==='forbidden';

test('valid RSA JWT verifies through official SDK bearer policy and does not expose token',async()=>{
    const verifier=createJwtVerifier(options);
    const policy=new AuthorizationPolicy({issuer,audience,verifier,operations:{'tool:read':['read'],'tool:admin':['admin']}});
    const token=await sign();
    const principal=await policy.authenticate('Bearer '+token);
    assert.deepEqual(principal.scopes,['read','write']);
    assert.equal(principal.subject,'alice');assert.equal(principal.clientId,'client-a');
    assert.equal('token' in principal,false);assert.equal(JSON.stringify(principal).includes(token),false);
    policy.authorize(principal,'tool:read');
    assert.throws(()=>policy.authorize(principal,'tool:admin'),deny);
});

test('rejects altered signature/payload, wrong key/kid/algorithm/typ and supplied key references',async()=>{
    const v=createJwtVerifier(options);
    const good=await sign();
    const [header,payload,sig]=good.split('.');
    const altered=Buffer.from(JSON.stringify(claims({scope:'admin'}))).toString('base64url');
    const unsecured=new UnsecuredJWT(claims()).encode();
    const bad=[
        header+'.'+altered+'.'+sig,
        header+'.'+payload+'.'+(sig[0]==='A'?'B':'A')+sig.slice(1),
        await sign(claims(),undefined,rogue.privateKey),
        await sign(claims(),{alg:'RS256',kid:'unknown',typ:'at+jwt'}),
        await sign(claims(),{alg:'RS256',typ:'at+jwt'}),
        await sign(claims(),{alg:'RS256',kid:'k1',typ:'JWT'}),
        await sign(claims(),{alg:'HS256',kid:'k1',typ:'at+jwt'},new Uint8Array(32)),
        await sign(claims(),{alg:'ES256',kid:'k1',typ:'at+jwt'},ec.privateKey),
        await sign(claims(),{alg:'RS256',kid:'k1',typ:'at+jwt',jku:'https://rogue.example/jwks'}),
        await sign(claims(),{alg:'RS256',kid:'k1',typ:'at+jwt',jwk:key}),
        unsecured,'','not.a.jwt','x'.repeat(9000),
    ];
    for(const token of bad) await assert.rejects(v.verifyAccessToken(token),invalid);
});

test('exact issuer/audience/client, required claims, and temporal boundaries enforced',async()=>{
    const v=createJwtVerifier(options);const t=now();
    for(const c of [
        claims({iss:'https://other.example/'}),claims({aud:audience+'/'}),claims({aud:[audience,'other']}),
        claims({client_id:'other'}),claims({sub:''}),claims({exp:t}),claims({exp:t-1}),
        claims({iat:t+10}),claims({nbf:t+10}),claims({exp:t+901}),claims({iat:t-901}),
        claims({exp:t+300.5}),claims({nbf:t-0.5}),claims({iat:t-0.5}),
        claims({nbf:t+300}),claims({scope:['read']}),claims({scope:'read\twrite'}),
        claims({scope:' read'}),claims({scope:'read  write'}),
        ...['iss','aud','sub','client_id','scope','exp','iat','nbf'].map(k=>{const c=claims();delete c[k];return c}),
    ]) await assert.rejects(v.verifyAccessToken(await sign(c)),invalid);
});

test('valid EC JWT, one-element audience array, empty scope and snapshot isolation',async()=>{
    const ecKey={...await exportJWK(ec.publicKey),kid:'ec',alg:'ES256'};
    const cfg={...options,algorithm:'ES256',jwks:{keys:[ecKey]},clientIds:['client-a']};
    const verifier=createJwtVerifier(cfg);
    cfg.clientIds[0]='rogue';ecKey.x='altered';
    const token=await sign(claims({aud:[audience],scope:''}),{alg:'ES256',kid:'ec',typ:'at+jwt'},ec.privateKey);
    const a=await verifier.verifyAccessToken(token);
    assert.deepEqual(a.scopes,[]);assert.equal(a.resource.href,audience);
    const p=new AuthorizationPolicy({issuer,audience,verifier,operations:{'tool:read':['read'],'tool:hello':[]}});
    const principal=await p.authenticate('Bearer '+token);
    p.authorize(principal,'tool:hello');assert.throws(()=>p.authorize(principal,'tool:read'),deny);
});

test('configuration rejects duplicate, secret/private, wrong algorithm and ambiguous keys',async()=>{
    for(const o of [
        {algorithm:'HS256'}, {jwks:{keys:[key,{...key}]}},
        {jwks:{keys:[{...key,d:'private'}]}}, {jwks:{keys:[{...key,k:'secret'}]}},
        {jwks:{keys:[{...key,kid:undefined}]}}, {jwks:{keys:[{...key,alg:'ES256'}]}},
        {jwks:{keys:[{...key,use:'enc'}]}}, {jwks:{keys:[{...key,key_ops:['sign']}]}},
        {jwks:{keys:[]}}, {clientIds:[]}, {issuer:'http://issuer.example/'},
        {audience:'https://mcp.example/mcp#fragment'}, {maxTokenLifetimeSeconds:Infinity},
    ]) assert.throws(()=>createJwtVerifier({...options,...o}),TypeError);
});

test('trusted JWKS rotation supports explicit overlap and retires old key on replacement',async()=>{
    const next=await generateKeyPair('RS256',{extractable:true});
    const newKey={...await exportJWK(next.publicKey),kid:'k2',alg:'RS256'};
    const oldToken=await sign();
    const newToken=await sign(claims(),{alg:'RS256',kid:'k2',typ:'at+jwt'},next.privateKey);
    const overlap=createJwtVerifier({...options,jwks:{keys:[key,newKey]}});
    await overlap.verifyAccessToken(oldToken);await overlap.verifyAccessToken(newToken);
    const rotated=createJwtVerifier({...options,jwks:{keys:[newKey]}});
    await rotated.verifyAccessToken(newToken);
    await assert.rejects(rotated.verifyAccessToken(oldToken),invalid);
});
