import {test} from 'node:test';import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';import {z} from 'zod';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {McpTool,McpRegistry,AuthorizationPolicy,createJwtVerifier,ExecutionLimiter,createProtectedHandler} from '../dist/index.js';
const endpoint='https://mcp.example/mcp',issuer='https://id.example/';
const decorate=(c,k,d)=>d(c.prototype,k,Object.getOwnPropertyDescriptor(c.prototype,k));
function client(h,token){const c=new Client({name:'jwt-e2e',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization',`Bearer ${token}`);return h.fetch(new Request(req,{headers}));}});return {c,t};}
test('real signed access JWT through protected modern MCP request, isolated scopes and no token in provider context',{timeout:10000},async()=>{
 const kp=await generateKeyPair('ES256',{extractable:true}),other=await generateKeyPair('ES256',{extractable:true});const jwk=await exportJWK(kp.publicKey);jwk.kid='local-fixture';jwk.alg='ES256';
 const verifier=createJwtVerifier({issuer,audience:endpoint,clientIds:['client'],algorithm:'ES256',jwks:{keys:[jwk]}});
 const policy=new AuthorizationPolicy({issuer,audience:endpoint,verifier,operations:{'tool:greet':['read'],'tool:admin':['admin']}});
 class Service{greet(_x,ctx){assert.equal('token' in ctx.principal,false);return `hello:${ctx.principal.subject}`;}admin(){return 'admin';}}
 decorate(Service,'greet',McpTool({name:'greet',inputSchema:z.object({})}));decorate(Service,'admin',McpTool({name:'admin',inputSchema:z.object({})}));
 const registry=new McpRegistry('signed-demo',[Service],[{metatype:Service,instance:new Service()}]);const limiter=new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:1024,maxNodes:100,maxDepth:10});const h=createProtectedHandler({policy,registry,version:'2.0.0-pre',limiter,endpoint});
 const now=Math.floor(Date.now()/1000);const mint=(sub,scope,key=kp.privateKey,aud=endpoint)=>new SignJWT({client_id:'client',scope}).setProtectedHeader({alg:'ES256',kid:'local-fixture',typ:'at+jwt'}).setIssuer(issuer).setAudience(aud).setSubject(sub).setIssuedAt(now).setNotBefore(now).setExpirationTime(now+60).sign(key);
 const alice=client(h,await mint('alice','read')),bob=client(h,await mint('bob','admin'));
 try{await Promise.all([alice.c.connect(alice.t),bob.c.connect(bob.t)]);const [a,b]=await Promise.all([alice.c.listTools(),bob.c.listTools()]);assert.deepEqual(a.tools.map(t=>t.name),['greet']);assert.deepEqual(b.tools.map(t=>t.name),['admin']);assert.deepEqual((await alice.c.callTool({name:'greet',arguments:{}})).content,[{type:'text',text:'hello:alice'}]);assert.deepEqual((await bob.c.callTool({name:'admin',arguments:{}})).content,[{type:'text',text:'admin'}]);for(const token of [await mint('alice','read',other.privateKey),await mint('alice','read',kp.privateKey,'https://foreign.example/')]){const r=await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:'{}'}));assert.equal(r.status,401);assert.equal(await r.text(),'Authentication required');}}
 finally{await Promise.all([alice.c.close(),bob.c.close()]);await h.close();}
});
