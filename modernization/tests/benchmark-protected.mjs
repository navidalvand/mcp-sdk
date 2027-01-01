// Bounded synthetic protected Fetch benchmark. No live listener, provider, credentials or capacity claim.
import {performance} from 'node:perf_hooks';import {cpus,totalmem} from 'node:os';import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';import {z} from 'zod';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {McpTool,McpRegistry,AuthorizationPolicy,createJwtVerifier,ExecutionLimiter,createProtectedHandler} from '../dist/index.js';
const endpoint='https://benchmark.example/mcp',issuer='https://id.example/';
const kp=await generateKeyPair('ES256',{extractable:true});const jwk=await exportJWK(kp.publicKey);jwk.kid='bench';
const policy=new AuthorizationPolicy({issuer,audience:endpoint,verifier:createJwtVerifier({issuer,audience:endpoint,clientIds:['client'],algorithm:'ES256',jwks:{keys:[jwk]}}),operations:{'tool:echo':['read']}});
class Provider{ echo(input,ctx){return `${ctx.principal.subject}:${input.text}`;} }
McpTool({name:'echo',inputSchema:z.object({text:z.string().max(64)})})(Provider.prototype,'echo',Object.getOwnPropertyDescriptor(Provider.prototype,'echo'));
const registry=new McpRegistry('protected-benchmark',[Provider],[{metatype:Provider,instance:new Provider()}]);const limiter=new ExecutionLimiter({maxConcurrent:16,timeoutMs:1000,shutdownMs:1000,maxBytes:1024,maxNodes:100,maxDepth:10});const h=createProtectedHandler({policy,registry,version:'2.0.0-pre',limiter,endpoint,maxConcurrentRequests:16,maxConcurrentPerPrincipal:2,maxRequestsPerPrincipal:120});
const now=Math.floor(Date.now()/1000),clients=[];const percentile=(xs,p)=>xs[Math.max(0,Math.ceil(xs.length*p)-1)];
try{
 for(let i=0;i<32;i++){const subject=`fixture-${i}`;const token=await new SignJWT({client_id:'client',scope:'read'}).setProtectedHeader({alg:'ES256',kid:'bench',typ:'at+jwt'}).setIssuer(issuer).setAudience(endpoint).setSubject(subject).setIssuedAt(now).setNotBefore(now).setExpirationTime(now+300).sign(kp.privateKey);const c=new Client({name:'benchmark',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization',`Bearer ${token}`);return h.fetch(new Request(req,{headers}));}});await c.connect(t);clients.push({c,subject});}
 const call=async ({c,subject})=>{const start=performance.now();const result=await c.callTool({name:'echo',arguments:{text:'bench'}});assert.deepEqual(result.content,[{type:'text',text:`${subject}:bench`}]);return performance.now()-start;};
 for(const c of clients)await call(c);
 const samples=[];const rssBefore=process.memoryUsage().rss;const started=performance.now();for(let round=0;round<20;round++)for(let i=0;i<clients.length;i+=8)samples.push(...await Promise.all(clients.slice(i,i+8).map(call)));const elapsed=performance.now()-started;samples.sort((a,b)=>a-b);
 const result={scope:'same-process protected Fetch, ES256 verification per request, synthetic 32 principals; no network or production capacity claim',node:process.version,logical_cpus:cpus().length,total_memory_bytes:totalmem(),principals:32,concurrency:8,warmup:32,successes:samples.length,failures:0,elapsed_ms:elapsed,p50_ms:percentile(samples,.5),p95_ms:percentile(samples,.95),p99_ms:percentile(samples,.99),requests_per_second:samples.length/(elapsed/1000),rss_before_bytes:rssBefore,rss_after_bytes:process.memoryUsage().rss};
 await Promise.all(clients.map(({c})=>c.close()));const drained=await h.close();assert.equal(drained.drained,true);assert.equal(drained.remainingProviders,0);assert.equal(drained.remainingIngress,0);console.log(JSON.stringify({...result,drained},null,2));
}finally{await Promise.allSettled(clients.map(({c})=>c.close()));await h.close();}
