import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { createLegacyCompatibilityHandler } from '../dist/legacy-compat.js';
import { SessionRegistry } from '../dist/session-registry.js';

// The historical SDK is installed separately using the pinned legacy lock.
// Do not install an additional old production dependency in the modern SDK.
const legacyRoot = process.env.LEGACY_SDK_ROOT;
if (!legacyRoot) throw new Error('LEGACY_SDK_ROOT must point to separate locked legacy fixture');
const legacyRequire = createRequire(legacyRoot + '/package.json');
const {Client: LegacyClient} = legacyRequire('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport: LegacyTransport} = legacyRequire('@modelcontextprotocol/sdk/client/streamableHttp.js');
assert.equal(JSON.parse(readFileSync(legacyRoot+'/node_modules/@modelcontextprotocol/sdk/package.json','utf8')).version,'1.17.2');

const endpoint = new URL('http://127.0.0.1:32199/mcp'); // in-process fetch, no listener
const factory = () => {
    const server = new McpServer({name:'legacy-compat-fixture',version:'1'},{logger:{}});
    server.registerTool('echo',{inputSchema:z.object({text:z.string()})},({text})=>({content:[{type:'text',text}]}));
    return server;
};
const fetchFor = handler => async (input,init) => handler.fetch(new Request(input,init));

test('modern default rejects actual v1.17.2 handshake and permits modern 2026 client', {timeout:5000}, async()=>{
    const handler=createLegacyCompatibilityHandler(factory);
    const old=new LegacyClient({name:'old',version:'1'});
    const modern=new Client({name:'new',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
    try {
        await assert.rejects(old.connect(new LegacyTransport(endpoint,{fetch:fetchFor(handler)})));
        await modern.connect(new StreamableHTTPClientTransport(endpoint,{fetch:fetchFor(handler)}));
        assert.deepEqual((await modern.listTools()).tools.map(t=>t.name),['echo']);
        assert.deepEqual((await modern.callTool({name:'echo',arguments:{text:'modern'}})).content,[{type:'text',text:'modern'}]);
    } finally {await old.close();await modern.close();await handler.close()}
});

test('explicit stateless opt-in supports actual v1.17.2 hello/list/call and modern 2026', {timeout:5000}, async()=>{
    const eras=[];
    const handler=createLegacyCompatibilityHandler(ctx=>{eras.push(ctx.era);return factory()},{allowLegacyStateless:true});
    const old=new LegacyClient({name:'old',version:'1'});
    const modern=new Client({name:'new',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
    const legacyTransport=new LegacyTransport(endpoint,{fetch:fetchFor(handler)});
    try {
        await old.connect(legacyTransport);
        assert.equal(legacyTransport.protocolVersion,'2025-06-18');
        assert.equal(legacyTransport.sessionId,undefined);
        assert.deepEqual((await old.listTools()).tools.map(t=>t.name),['echo']);
        assert.deepEqual((await old.callTool({name:'echo',arguments:{text:'legacy'}})).content,[{type:'text',text:'legacy'}]);
        await modern.connect(new StreamableHTTPClientTransport(endpoint,{fetch:fetchFor(handler)}));
        assert.deepEqual((await modern.callTool({name:'echo',arguments:{text:'modern'}})).content,[{type:'text',text:'modern'}]);
        for (const method of ['GET','DELETE']) {
            const response=await handler.fetch(new Request(endpoint,{method,headers:{'Mcp-Protocol-Version':'2025-06-18'}}));
            assert.equal(response.status,405);
        }
        assert.ok(eras.includes('legacy')&&eras.includes('modern'));
    } finally {await old.close();await modern.close();await handler.close()}
});

test('compatibility configuration is fail closed',()=>{
    for (const options of [{allowLegacyStateless:'true'},{maxRequestBodySize:0},{maxSubscriptions:NaN}]) {
        assert.throws(()=>createLegacyCompatibilityHandler(factory,options),RangeError);
    }
});

// Deliberately test-only stateful JSON fixture. Its identity comes from a
// trusted test harness closure, not any client-supplied header. GET streaming,
// public auth middleware, and distributed ownership are NOT implemented.
test('official v2 sessionful JSON transport can serve v1.17.2 with principal-bound leases', {timeout:5000}, async()=>{
    const sessions=new SessionRegistry({maxSessions:2,ttlMs:10000,drainTimeoutMs:1000});
    let started, release, deletionStarted;
    const deleting=new Promise(resolve=>deletionStarted=resolve);
    const began=new Promise(resolve=>started=resolve);
    const gate=new Promise(resolve=>release=resolve);
    let disposed=0;
    async function serve(request,principal) {
        const requestedId=request.headers.get('mcp-session-id');
        if (request.method==='GET') return new Response(null,{status:405});
        if (request.method==='DELETE') {
            if (!requestedId) return new Response(null,{status:404});
            const pendingClose=sessions.close(requestedId,principal);
            if (principal==='alice') deletionStarted();
            if (!await pendingClose) return new Response(null,{status:404});
            return new Response(null,{status:200});
        }
        if (request.method!=='POST') return new Response(null,{status:405});
        if (requestedId) {
            const lease=sessions.acquire(requestedId,principal);
            if (!lease) return new Response(null,{status:404});
            try {
                const response=await lease.value.handleRequest(request);
                // JSON-only fixture holds the lease through terminal response.
                // No arbitrary SSE body may escape without extending the lease.
                const bytes=await response.arrayBuffer();
                return new Response(bytes.byteLength?bytes:null,{status:response.status,headers:response.headers});
            } finally {lease.release()}
        }
        const body=await request.json(); // bounded only by fixture-controlled input
        if (body?.method!=='initialize' || body?.params?.protocolVersion!=='2025-06-18') return new Response(null,{status:400});
        const server=factory();
        server.registerTool('hold',{inputSchema:z.object({})},async()=>{started();await gate;return {content:[{type:'text',text:'done'}]}});
        let id;
        const transport=new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator:()=>id,enableJsonResponse:true,maxRequestBodySize:2048,
        });
        id=sessions.create(principal,transport,async()=>{disposed++;await server.close()});
        const lease=sessions.acquire(id,principal);
        try {
            await server.connect(transport);
            const response=await transport.handleRequest(request,{parsedBody:body});
            const bytes=await response.arrayBuffer();
            if (response.status!==200 || response.headers.get('mcp-session-id')!==id) throw new Error('Unsuccessful initialization');
            return new Response(bytes,{status:response.status,headers:response.headers});
        } catch (error) {
            lease.release();
            await sessions.close(id,principal);
            throw error;
        } finally {lease.release()}
    }
    const old=new LegacyClient({name:'old-stateful',version:'1'});
    const transport=new LegacyTransport(endpoint,{fetch:async(input,init)=>serve(new Request(input,init),'alice')});
    let active;
    try {
        await old.connect(transport);
        assert.equal(transport.protocolVersion,'2025-06-18');
        const id=transport.sessionId;
        assert.match(id,/^[A-Za-z0-9_-]{43}$/);
        assert.deepEqual((await old.listTools()).tools.map(t=>t.name).sort(),['echo','hold']);
        assert.deepEqual((await old.callTool({name:'echo',arguments:{text:'stateful'}})).content,[{type:'text',text:'stateful'}]);
        const headers={'mcp-session-id':id,'mcp-protocol-version':'2025-06-18','content-type':'application/json','accept':'application/json,text/event-stream'};
        assert.equal((await serve(new Request(endpoint,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:55,method:'tools/list'})}),'bob')).status,404);
        assert.equal((await serve(new Request(endpoint,{method:'DELETE',headers}),'bob')).status,404);
        active=old.callTool({name:'hold',arguments:{}});
        await began;
        const terminate=transport.terminateSession();
        // Wait until DELETE started; the session is hidden but disposer must wait.
        await deleting;
        assert.equal(disposed,0);
        assert.equal((await serve(new Request(endpoint,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:56,method:'tools/list'})}),'alice')).status,404);
        release();
        assert.deepEqual((await active).content,[{type:'text',text:'done'}]);
        await terminate;
        assert.equal(disposed,1);
        assert.equal(sessions.size,0);
    } finally {release();await active?.catch(()=>{});await old.close();await sessions.shutdown()}
});

test('protected stateless opt-in authenticates actual v1.17.2 per request and filters capabilities, no session IDs',{timeout:10000},async()=>{
    const {McpTool,McpRegistry,AuthorizationPolicy,ExecutionLimiter,createProtectedHandler}=await import('../dist/index.js');
    const secureEndpoint=new URL('https://protected.example/mcp'),issuer='https://id.example/';
    let authCalls=0,adminCalls=0;
    class Provider {read(_args,ctx){return `read:${ctx.principal.subject}`;}admin(){adminCalls++;return 'admin';}}
    for(const name of ['read','admin'])McpTool({name,inputSchema:z.object({})})(Provider.prototype,name,Object.getOwnPropertyDescriptor(Provider.prototype,name));
    const registry=new McpRegistry('legacy-protected',[Provider],[{metatype:Provider,instance:new Provider()}]);
    const policy=new AuthorizationPolicy({issuer,audience:secureEndpoint.href,operations:{'tool:read':['read'],'tool:admin':['admin']},verifier:{verifyAccessToken:async token=>{authCalls++;if(token!=='fixture')throw Error('SECRET');return {token,clientId:'fixture',extra:{issuer,subject:'alice'},resource:secureEndpoint,scopes:['read'],expiresAt:Math.floor(Date.now()/1000)+60};}}});
    const strict=createProtectedHandler({policy,registry,version:'2.0.0-pre',limiter:new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:1024,maxNodes:100,maxDepth:10}),endpoint:secureEndpoint.href});
    const strictClient=new LegacyClient({name:'legacy-denied',version:'1'});try{const t=new LegacyTransport(secureEndpoint,{fetch:async(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization','Bearer fixture');return strict.fetch(new Request(req,{headers}));}});await assert.rejects(strictClient.connect(t));}finally{await strictClient.close();await strict.close();}
    const h=createProtectedHandler({policy,registry,version:'2.0.0-pre',limiter:new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:1024,maxNodes:100,maxDepth:10}),endpoint:secureEndpoint.href,allowLegacyStateless:true});
    const client=new LegacyClient({name:'legacy-protected-client',version:'1'});
    const transport=new LegacyTransport(secureEndpoint,{fetch:async(input,init)=>{const req=new Request(input,init);const headers=new Headers(req.headers);headers.set('Authorization','Bearer fixture');return h.fetch(new Request(req,{headers}));}});
    try{await client.connect(transport);assert.equal(transport.protocolVersion,'2025-06-18');assert.equal(transport.sessionId,undefined);assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read']);assert.deepEqual((await client.callTool({name:'read',arguments:{}})).content,[{type:'text',text:'read:alice'}]);let denied;try{denied=await client.callTool({name:'admin',arguments:{}})}catch(e){denied=e};assert.ok(denied instanceof Error||denied.isError===true);assert.equal(adminCalls,0);assert.ok(authCalls>=4);const unauthorized=await h.fetch(new Request(secureEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/list'})}));assert.equal(unauthorized.status,401);const session=await h.fetch(new Request(secureEndpoint,{method:'POST',headers:{'mcp-session-id':'fake','Content-Type':'application/json'},body:'{}'}));assert.equal(session.status,404);}finally{await client.close();await h.close();}
});
