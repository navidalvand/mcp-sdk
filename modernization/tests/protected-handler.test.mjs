import {test} from 'node:test';import assert from 'node:assert/strict';import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';import {z} from 'zod';
import {McpTool,McpRegistry,AuthorizationPolicy,ExecutionLimiter,createProtectedHandler} from '../dist/index.js';
const endpoint='https://mcp.example/mcp',issuer='https://id.example/';
const decorate=(c,k,d)=>d(c.prototype,k,Object.getOwnPropertyDescriptor(c.prototype,k));
function fixture(){let secretCalls=0;class Provider{async read(_input,ctx){await ctx.progress.reportProgress(1,2);await ctx.progress.reportProgress(2);return `read:${ctx.principal.subject}`;}write(_input,ctx){secretCalls++;return `write:${ctx.principal.subject}`;}huge(){return 'x'.repeat(10000);}}
 for(const name of ['read','write','huge'])decorate(Provider,name,McpTool({name,inputSchema:z.object({})}));const registry=new McpRegistry('protected',[Provider],[{metatype:Provider,instance:new Provider()}]);
 const policy=new AuthorizationPolicy({issuer,audience:endpoint,operations:{'tool:read':['read'],'tool:write':['write'],'tool:huge':['read']},verifier:{verifyAccessToken:async token=>{if(!['alice','bob','wrong'].includes(token))throw new Error('SECRET');return {token,clientId:'client',extra:{issuer,subject:token},resource:new URL(token==='wrong'?'https://other.example/mcp':endpoint),scopes:token==='bob'?['write']:['read'],expiresAt:Math.floor(Date.now()/1000)+60}}}});
 const limiter=new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:512,maxNodes:100,maxDepth:10});const h=createProtectedHandler({policy,registry,version:'2.0.0-pre',limiter,endpoint});return {h,secretCalls:()=>secretCalls};}
function client(h,token){const c=new Client({name:'protected-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization',`Bearer ${token}`);return h.fetch(new Request(req,{headers}));}});return {c,t};}
test('protected fetch boundary rejects missing/invalid identity and foreign origin/host',async()=>{const {h}=fixture();try{assert.equal((await h.fetch(new Request(endpoint,{method:'POST'}))).status,401);assert.equal((await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer wrong'}}))).status,401);assert.equal((await h.fetch(new Request(endpoint,{method:'POST',headers:{Origin:'https://evil.example'}}))).status,403);assert.equal((await h.fetch(new Request(endpoint,{method:'POST',headers:{Host:'evil.example'}}))).status,403);assert.equal((await h.fetch(new Request(endpoint))).status,405);}finally{await h.close()}});
test('actual protected modern clients: isolated scopes, identity, progress, output limit and deny by default', {timeout:10000},async()=>{const f=fixture();const a=client(f.h,'alice'),b=client(f.h,'bob');try{await Promise.all([a.c.connect(a.t),b.c.connect(b.t)]);const [x,y]=await Promise.all([a.c.listTools(),b.c.listTools()]);assert.deepEqual(x.tools.map(t=>t.name),['read','huge']);assert.deepEqual(y.tools.map(t=>t.name),['write']);const progress=[];const [read,write]=await Promise.all([a.c.callTool({name:'read',arguments:{}},{onprogress:p=>progress.push(p.progress)}),b.c.callTool({name:'write',arguments:{}})]);assert.deepEqual(read.content,[{type:'text',text:'read:alice'}]);assert.deepEqual(write.content,[{type:'text',text:'write:bob'}]);assert.deepEqual(progress,[1,2]);assert.equal(f.secretCalls(),1);let denied;try{denied=await a.c.callTool({name:'write',arguments:{}})}catch(e){denied=e};assert.ok(denied instanceof Error||denied.isError===true);assert.equal(f.secretCalls(),1);const huge=await a.c.callTool({name:'huge',arguments:{}});assert.equal(huge.isError,true);assert.equal(huge.content[0].text,'Operation failed');}finally{await Promise.all([a.c.close(),b.c.close()]);assert.equal((await f.h.close()).drained,true)}});

test('POST subscription and event methods rejected before shared bus; admission closes immediately',async()=>{const f=fixture();try{for(const method of ['subscriptions/listen','events/stream','tasks/list','unknown']){const r=await f.h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method})}));assert.equal(r.status,405);}const mismatch=await f.h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json','mcp-method':'subscriptions/listen','MCP-Protocol-Version':'2026-07-28'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}));assert.equal(mismatch.status,405);await f.h.close();const r=await f.h.fetch(new Request(endpoint,{method:'POST'}));assert.equal(r.status,503);}finally{await f.h.close()}});
test('stalled authentication times out but reserves ingress until actual settlement', {timeout:3000},async()=>{let resolve;const pending=new Promise(r=>resolve=r);const registry=new McpRegistry('empty',[],[]);const policy=new AuthorizationPolicy({issuer,audience:endpoint,operations:{},verifier:{verifyAccessToken:async()=>{await pending;throw Error('SECRET');}}});const limiter=new ExecutionLimiter({maxConcurrent:1,timeoutMs:1000,shutdownMs:100,maxBytes:512,maxNodes:100,maxDepth:10});const h=createProtectedHandler({policy,registry,version:'2',limiter,endpoint,maxConcurrentRequests:1,authTimeoutMs:10});const req=()=>new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:'{}'});try{const first=await h.fetch(req());assert.equal(first.status,503);assert.equal((await h.fetch(req())).status,503);const close=await h.close();assert.equal(close.drained,false);assert.equal(close.remainingIngress,1);resolve();await new Promise(r=>setImmediate(r));assert.equal((await h.close()).remainingIngress,0);}finally{resolve();await h.close();}});

function gate(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const immediate=()=>new Promise(r=>setImmediate(r));
function advanced({schema=z.object({}),outputSchema,invoke=()=> 'ok',...limits}={}){
 class Provider{async work(input,ctx){return invoke(input,ctx)}}
 decorate(Provider,'work',McpTool({name:'work',inputSchema:schema,...(outputSchema?{outputSchema}:{})}));
 const registry=new McpRegistry('advanced',[Provider],[{metatype:Provider,instance:new Provider()}]);
 const policy=new AuthorizationPolicy({issuer,audience:endpoint,operations:{'tool:work':['read']},verifier:{verifyAccessToken:async token=>({token,clientId:'client',extra:{issuer,subject:token},resource:new URL(endpoint),scopes:['read'],expiresAt:Math.floor(Date.now()/1000)+60})}});
 const limiter=new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:100,maxBytes:10000,maxNodes:100,maxDepth:10});
 const h=createProtectedHandler({policy,registry,version:'2',limiter,endpoint,maxConcurrentRequests:1,requestTimeoutMs:80,closeTimeoutMs:100,...limits});return {h,limiter};
}
const authHeaders={Authorization:'Bearer alice','Content-Type':'application/json','MCP-Protocol-Version':'2026-07-28','Accept':'application/json, text/event-stream'};
const ping=()=>new Request(endpoint,{method:'POST',headers:authHeaders,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})});
test('slow body total deadline cancels stream, retaining ingress until cancel settles', {timeout:3000}, async()=>{
 const f=advanced({requestTimeoutMs:20});const cancelled=gate(),cleanup=gate();
 const body=new ReadableStream({pull(){return new Promise(()=>{})},cancel(){cancelled.resolve();return cleanup.promise;}});
 try{
  const req=new Request(endpoint,{method:'POST',headers:authHeaders,body,duplex:'half'});
  assert.equal((await f.h.fetch(req)).status,503);
  await cancelled.promise;
  assert.equal((await f.h.fetch(ping())).status,503);
  const close=await f.h.close();assert.equal(close.remainingIngress,1);assert.equal(close.drained,false);
  cleanup.resolve();await immediate();assert.equal((await f.h.close()).remainingIngress,0);
 }finally{cleanup.resolve();await f.h.close();}
});
test('async schema deadline retains real validation work after client cancellation, no provider call', {timeout:3000},async()=>{
 const validation=gate(),started=gate();let invocations=0;
 const f=advanced({schema:z.object({}).refine(async()=>{started.resolve();await validation.promise;return true;}),invoke:()=>{invocations++;return 'bad'},requestTimeoutMs:80});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);
  const call=c.callTool({name:'work',arguments:{}}).catch(e=>e);
  await started.promise;await call;
  assert.equal((await f.h.fetch(ping())).status,503);
  assert.equal((await f.h.close()).remainingIngress,1);
  validation.resolve();await immediate();await immediate();
  assert.equal(invocations,0);assert.equal((await f.h.close()).remainingIngress,0);
 }finally{validation.resolve();await c.close();await f.h.close();}
});
test('actual response stream cancellation propagates abort and retains provider ingress until real settlement', {timeout:3000},async()=>{
 const work=gate(),started=gate(),cancelled=gate();let signal;
 const f=advanced({invoke:async(_input,ctx)=>{signal=ctx.mcpReq.signal;started.resolve();await ctx.progress.reportProgress(1,2);await work.promise;return 'late'},requestTimeoutMs:1000});
 const c=new Client({name:'cancel-response',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
 const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:async(input,init)=>{
  const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization','Bearer alice');
  const response=await f.h.fetch(new Request(req,{headers}));
  if(req.headers.get('mcp-method')==='tools/call'){
   assert.ok(response.body);await response.body.cancel();cancelled.resolve();throw new Error('test disconnected');
  }
  return response;
 }});
 try{
  await c.connect(t);
  const call=c.callTool({name:'work',arguments:{}},{onprogress:()=>{}}).catch(e=>e);
  await started.promise;await cancelled.promise;await call;await immediate();
  assert.ok(signal.aborted); // no close() required to propagate caller stream cancellation
  assert.equal((await f.h.fetch(ping())).status,503);
  assert.equal((await f.h.close()).remainingIngress,1);
  work.resolve();await immediate();await immediate();
  assert.equal((await f.h.close()).remainingIngress,0);
 }finally{work.resolve();await c.close();await f.h.close();}
});
test('response byte cap terminates real client exchange, closes ingress', {timeout:3000},async()=>{
 const f=advanced({maxResponseBytes:2048,invoke:()=> 'x'.repeat(4000)});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);
  await assert.rejects(c.callTool({name:'work',arguments:{}}));
  await immediate();
  assert.equal((await f.h.close()).remainingIngress,0);
 }finally{await c.close();await f.h.close();}
});

test('stalled output refinement retains ingress after deadline; late settlement releases', {timeout:3000},async()=>{
 const validation=gate(),started=gate();let invocations=0;
 const f=advanced({outputSchema:z.object({value:z.string()}).refine(async()=>{started.resolve();await validation.promise;return true;}),invoke:()=>{invocations++;return {content:[],structuredContent:{value:'ok'}}},requestTimeoutMs:80});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);
  const call=c.callTool({name:'work',arguments:{}}).catch(e=>e);
  await started.promise;await call;
  assert.equal(invocations,1);
  assert.equal((await f.h.fetch(ping())).status,503);
  assert.equal((await f.h.close()).remainingIngress,1);
  validation.resolve();await immediate();await immediate();
  assert.equal((await f.h.close()).remainingIngress,0);
 }finally{validation.resolve();await c.close();await f.h.close();}
});
test('optional protected-handler observability reaches actual operation, not identity or payload', {timeout:3000},async()=>{
 const observations=[];
 const f=advanced({observability:{start(kind){observations.push(['start',kind]);return{finish(outcome){observations.push(['finish',outcome])}}},async observe(_kind,work){return work()}}});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);assert.equal((await c.callTool({name:'work',arguments:{}})).content[0].text,'ok');
  assert.deepEqual(observations,[['start','tool'],['finish','success']]);
 }finally{await c.close();await f.h.close();}
});
const pingAs=token=>new Request(endpoint,{method:'POST',headers:{...authHeaders,Authorization:'Bearer '+token,'mcp-method':'server/discover'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'server/discover',params:{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'quota-test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
const consumed=async response=>{await response.text();return response.status;};
test('per-principal concurrency denies same identity and retains lease while other identity admitted', {timeout:3000},async()=>{
 const work=gate(),started=gate();
 const f=advanced({invoke:async()=>{started.resolve();await work.promise;return 'ok'},maxConcurrentRequests:3,maxConcurrentPerPrincipal:1,requestTimeoutMs:200});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);
  const pending=c.callTool({name:'work',arguments:{}}).catch(e=>e);
  await started.promise;
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),503);
  assert.equal(await consumed(await f.h.fetch(pingAs('bob'))),200);
  await pending; // caller deadline; ignored provider still owns real admission
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),503);
  work.resolve();await immediate();await immediate();
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),200);
 }finally{work.resolve();await c.close();await f.h.close();}
});
test('fixed-window rate and principal table cap never silently evict unexpired idle keys', {timeout:3000},async()=>{
 const f=advanced({maxConcurrentRequests:2,maxConcurrentPerPrincipal:1,maxRequestsPerPrincipal:2,principalWindowMs:500,maxTrackedPrincipals:2,requestTimeoutMs:1000});
 try{
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),200);
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),200);
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),503);
  assert.equal(await consumed(await f.h.fetch(pingAs('bob'))),200);
  assert.equal(await consumed(await f.h.fetch(pingAs('charlie'))),503);
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),503);
  await new Promise(r=>setTimeout(r,550));
  assert.equal(await consumed(await f.h.fetch(pingAs('charlie'))),200);
  assert.equal(await consumed(await f.h.fetch(pingAs('alice'))),200);
 }finally{await f.h.close();}
});

test('expired but active principal key is not evicted while late provider remains', {timeout:3000},async()=>{
 const work=gate(),started=gate();
 const f=advanced({invoke:async()=>{started.resolve();await work.promise;return 'ok'},maxConcurrentRequests:2,maxConcurrentPerPrincipal:1,maxTrackedPrincipals:1,principalWindowMs:20,requestTimeoutMs:150});
 const {c,t}=client(f.h,'alice');
 try{
  await c.connect(t);const pending=c.callTool({name:'work',arguments:{}}).catch(e=>e);
  await started.promise;await pending;
  assert.equal(await consumed(await f.h.fetch(pingAs('bob'))),503);
  work.resolve();await immediate();await immediate();
  assert.equal(await consumed(await f.h.fetch(pingAs('bob'))),200);
 }finally{work.resolve();await c.close();await f.h.close();}
});

test('actual MCP transport mismatch redacts caller name and credential headers', {timeout:10000},async()=>{
 const f=fixture();const c=new Client({name:'mismatch-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});let seen;
 const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:async(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization','Bearer alice');headers.set('Cookie','SECRET_COOKIE');if(headers.get('mcp-method')==='tools/call')headers.set('mcp-name','SECRET_NAME');const r=await f.h.fetch(new Request(req,{headers}));if(headers.get('mcp-method')==='tools/call')seen={status:r.status,text:await r.clone().text()};return r;}});
 try{await c.connect(t);await assert.rejects(c.callTool({name:'read',arguments:{}}));assert.ok(seen.status>=400);assert.ok(!seen.text.includes('SECRET_NAME')&&!seen.text.includes('SECRET_COOKIE')&&!seen.text.includes('Bearer alice'));assert.equal(JSON.parse(seen.text).error.message,'Invalid MCP request');}finally{await c.close();await f.h.close();}
});
