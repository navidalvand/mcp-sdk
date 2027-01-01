import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {McpRegistry,McpTool,AuthorizationPolicy,ExecutionLimiter} from '../dist/index.js';
import {createLegacySessionfulHandler} from '../dist/legacy-sessionful.js';
const root=process.env.LEGACY_SDK_ROOT;
if(!root)throw new Error('Legacy fixture path required');
assert.equal(JSON.parse(readFileSync(root+'/node_modules/@modelcontextprotocol/sdk/package.json','utf8')).version,'1.17.2');
const req=createRequire(root+'/package.json');
const {Client}=req('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=req('@modelcontextprotocol/sdk/client/streamableHttp.js');
const endpoint='https://legacy.example/mcp',issuer='https://id.example/';
function fixture(options={},providerHandler=async()=> 'hello',limiterOptions={},schema=z.object({})){
    const expiresAt=Math.floor(Date.now()/1000)+3600;
    const tokens=new Map([
        ['alice',{sub:'a',scopes:['read'],expiresAt}],
        ['alice-narrow',{sub:'a',scopes:[],expiresAt}],
        ['alice-refresh',{sub:'a',scopes:['read'],expiresAt:expiresAt+100}],
        ['bob',{sub:'b',scopes:['read'],expiresAt}],
    ]);
    const policy=new AuthorizationPolicy({issuer,audience:endpoint,operations:{'legacy:session':[],'tool:echo':['read']},verifier:{async verifyAccessToken(token){
        const info=tokens.get(token);if(!info)throw new Error('INVALID');
        return {token,clientId:'client',scopes:info.scopes,expiresAt:info.expiresAt,resource:new URL(endpoint),extra:{issuer,subject:info.sub}};
    }}});
    class Service{async echo(input,ctx){assert.equal('token' in ctx.principal,false);return providerHandler(input,ctx);}}
    McpTool({name:'echo',inputSchema:schema})(Service.prototype,'echo',Object.getOwnPropertyDescriptor(Service.prototype,'echo'));
    const registry=new McpRegistry('legacy-fixture',[Service],[{metatype:Service,instance:new Service()}]);
    const limiter=new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:4096,maxDepth:20,maxNodes:1000,...limiterOptions});
    return createLegacySessionfulHandler({enabled:true,endpoint,policy,registry,serverVersion:'2-pre',limiter,...options});
}
function legacy(handler,token='alice'){
    const c=new Client({name:'legacy',version:'1'});
    const t=new StreamableHTTPClientTransport(new URL(endpoint),{fetch:(input,init)=>{
        const request=new Request(input,init);const headers=new Headers(request.headers);headers.set('Authorization','Bearer '+token);return handler.fetch(new Request(request,{headers}));
    }});
    return {c,t};
}
function request(token,id,method='tools/list',payload={},httpMethod='POST'){
    return new Request(endpoint,{method:httpMethod,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Accept':'application/json,text/event-stream',...(id?{'mcp-session-id':id,'mcp-protocol-version':'2025-06-18'}:{})},...(httpMethod==='POST'?{body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:payload})}:{})});
}

test('actual old client handshake/call, changed authority rejected and exact session termination',{timeout:5000},async()=>{
    const h=fixture(),{c,t}=legacy(h);
    try{
        await c.connect(t);assert.equal(t.protocolVersion,'2025-06-18');assert.match(t.sessionId,/^[A-Za-z0-9_-]{43}$/);
        assert.equal(h.sessionCapacityUsed,1);
        assert.deepEqual((await c.listTools()).tools.map(t=>t.name),['echo']);
        assert.deepEqual((await c.callTool({name:'echo',arguments:{}})).content,[{type:'text',text:'hello'}]);
        for(const who of ['bob','alice-narrow','alice-refresh']){
            assert.equal((await h.fetch(request(who,t.sessionId))).status,404);
            assert.equal((await h.fetch(request(who,t.sessionId,'',{},'DELETE'))).status,404);
        }
        assert.equal((await h.fetch(request('wrong',t.sessionId))).status,401);
        assert.equal((await h.fetch(request('alice','x'.repeat(43)))).status,404);
        const id=t.sessionId;await t.terminateSession();assert.equal(h.sessionCapacityUsed,0);
        assert.equal((await h.fetch(request('alice',id))).status,404);
    }finally{await c.close();await h.close()}
});

test('malformed/modern initialize, absent opt-in, GET and bounded body',{timeout:5000},async()=>{
    assert.throws(()=>fixture({enabled:false}),TypeError);
    const h=fixture({maxBodyBytes:512});
    try{
        for(const version of ['2026-07-28','2025-11-25','invalid']){
            assert.equal((await h.fetch(request('alice',undefined,'initialize',{protocolVersion:version,clientInfo:{name:'x',version:'1'},capabilities:{}}))).status,400);
        }
        assert.equal((await h.fetch(request('alice',undefined))).status,400);
        assert.equal((await h.fetch(request('alice',undefined,'initialize',{protocolVersion:'2025-06-18'}))).status,400);
        for(let i=0;i<100&&h.sessionCapacityUsed;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.sessionCapacityUsed,0);
        assert.equal((await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json'},body:'{'}))).status,400);
        assert.equal((await h.fetch(request('alice',undefined,'initialize',{protocolVersion:'2025-06-18',data:'X'.repeat(513)}))).status,413);
        assert.equal((await h.fetch(request('alice',undefined,'',{},'GET'))).status,405);
        assert.equal(h.sessionCapacityUsed,0);
    }finally{await h.close()}
});

test('fixed TTL denies expired session, bounded max sessions and explicit reaper',{timeout:5000},async()=>{
    let now=0;
    const h=fixture({ttlMs:100,maxSessions:1,now:()=>now});const {c,t}=legacy(h);
    try{
        await c.connect(t);const id=t.sessionId;now=100;
        assert.equal((await h.fetch(request('alice',id))).status,404);
        assert.equal((await h.fetch(request('alice',undefined,'initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'x',version:'1'},capabilities:{}}))).status,503);
        assert.equal(await h.reap(),1);assert.equal(h.sessionCapacityUsed,0);
        const other=legacy(h);try{await other.c.connect(other.t);assert.notEqual(other.t.sessionId,id);await other.t.terminateSession();}finally{await other.c.close();}
    }finally{await c.close();await h.close()}
});

test('owner deletion hides now, drains actual provider lease and rejects new work',{timeout:5000},async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const h=fixture({},async()=>{started();await gate;return 'done';});
    const {c,t}=legacy(h);
    let active;
    try{
        await c.connect(t);const id=t.sessionId;
        active=c.callTool({name:'echo',arguments:{}});
        await began;
        const deletion=h.fetch(request('alice',id,'',{},'DELETE'));
        // Await a request that sees deletion's synchronous state change.
        for(let i=0;i<50&&h.activeRequests<2;i++)await new Promise(r=>setImmediate(r));
        let hidden=false;
        for(let i=0;i<50;i++){
            if((await h.fetch(request('alice',id))).status===404){hidden=true;break;}
        }
        assert.equal(hidden,true);assert.equal(h.sessionCapacityUsed,1);
        release();assert.deepEqual((await active).content,[{type:'text',text:'done'}]);
        assert.equal((await deletion).status,200);assert.equal(h.sessionCapacityUsed,0);
    }finally{release();await active?.catch(()=>{});await c.close();await h.close()}
});

test('timeout keeps request and session lease until noncooperative provider actually exits',{timeout:5000},async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const h=fixture({requestTimeoutMs:100,maxConcurrentRequests:1},async()=>{started();await gate;return 'done';},{timeoutMs:25});
    const {c,t}=legacy(h);
    try{
        await c.connect(t);const id=t.sessionId;
        const running=c.callTool({name:'echo',arguments:{}});
        await began;
        const failure=await running;assert.equal(failure.isError,true);
        assert.equal(h.activeRequests,1);
        assert.equal((await h.fetch(request('alice',id))).status,503);
        release();
        for(let i=0;i<100&&h.activeRequests;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);
        await t.terminateSession();
    }finally{release();await c.close();await h.close()}
});

test('slow body times out and releases only after cancellation settles',{timeout:5000},async()=>{
    let releaseCancel;
    const cancelGate=new Promise(resolve=>releaseCancel=resolve);
    const h=fixture({requestTimeoutMs:25,maxConcurrentRequests:1});
    try{
        const stream=new ReadableStream({pull(){return new Promise(()=>{});},cancel(){return cancelGate;}});
        const r=await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json'},body:stream,duplex:'half'}));
        assert.equal(r.status,503);assert.equal(h.activeRequests,1);
        assert.equal((await h.fetch(request('alice',undefined))).status,503);
        releaseCancel();
        for(let i=0;i<100&&h.activeRequests;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);assert.equal(h.sessionCapacityUsed,0);
    }finally{releaseCancel();await h.close()}
});

test('actual signed access JWT is verified per session request, changed scope rejected and no token leaks',{timeout:5000},async()=>{
    const {generateKeyPair,exportJWK,SignJWT}=await import('jose');
    const {createJwtVerifier}=await import('../dist/jwt-verifier.js');
    const key=await generateKeyPair('ES256',{extractable:true});
    const jwk=await exportJWK(key.publicKey);jwk.kid='local';jwk.alg='ES256';
    const verifier=createJwtVerifier({issuer,audience:endpoint,clientIds:['client'],algorithm:'ES256',jwks:{keys:[jwk]}});
    const policy=new AuthorizationPolicy({issuer,audience:endpoint,verifier,operations:{'legacy:session':[],'tool:echo':['read']}});
    class Service{echo(_input,ctx){assert.equal(ctx.principal.subject,'alice');assert.equal('token' in ctx.principal,false);return 'signed';}}
    McpTool({name:'echo',inputSchema:z.object({})})(Service.prototype,'echo',Object.getOwnPropertyDescriptor(Service.prototype,'echo'));
    const registry=new McpRegistry('signed-legacy',[Service],[{metatype:Service,instance:new Service()}]);
    const limiter=new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:1000,maxBytes:4096,maxDepth:20,maxNodes:1000});
    const h=createLegacySessionfulHandler({endpoint,enabled:true,policy,registry,limiter,serverVersion:'2-pre'});
    const now=Math.floor(Date.now()/1000);
    const mint=(sub,scope)=>new SignJWT({client_id:'client',scope}).setProtectedHeader({alg:'ES256',kid:'local',typ:'at+jwt'}).setIssuer(issuer).setAudience(endpoint).setSubject(sub).setIssuedAt(now).setNotBefore(now).setExpirationTime(now+60).sign(key.privateKey);
    const {c,t}=legacy(h,await mint('alice','read'));
    try{
        await c.connect(t);
        assert.deepEqual((await c.callTool({name:'echo',arguments:{}})).content,[{type:'text',text:'signed'}]);
        assert.equal((await h.fetch(request(await mint('bob','read'),t.sessionId))).status,404);
        assert.equal((await h.fetch(request(await mint('alice','other'),t.sessionId))).status,404);
        assert.equal((await h.fetch(request('wrong',t.sessionId))).status,401);
        await t.terminateSession();assert.equal(h.sessionCapacityUsed,0);
    }finally{await c.close();await h.close()}
});

test('same principal authority does not bypass Host, Origin, endpoint and method gates',{timeout:5000},async()=>{
    const h=fixture();try{
        for(const headers of [{host:'wrong.example'},{origin:'https://foreign.example'}]){
            const r=await h.fetch(new Request(endpoint,{method:'POST',headers:{...headers,Authorization:'Bearer alice'}}));
            assert.equal(r.status,403);
        }
        assert.equal((await h.fetch(new Request(endpoint+'/other',{method:'POST'}))).status,404);
        assert.equal((await h.fetch(new Request(endpoint,{method:'PATCH'}))).status,405);
    }finally{await h.close()}
});

test('noncooperative provider retains session lease during timeout followed by shutdown',{timeout:5000},async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const h=fixture({drainTimeoutMs:20,requestTimeoutMs:100,maxConcurrentRequests:2},async()=>{started();await gate;return 'done';},{timeoutMs:15,shutdownMs:20});
    const {c,t}=legacy(h);
    try{
        await c.connect(t);
        const running=c.callTool({name:'echo',arguments:{}});
        await began;await running;
        await assert.rejects(h.close(),/shutdown incomplete/);
        assert.equal(h.activeRequests,1);
        assert.equal(h.sessionCapacityUsed,1);
        assert.equal((await h.fetch(request('alice',t.sessionId))).status,503);
        release();
        for(let i=0;i<100&&(h.activeRequests||h.sessionCapacityUsed);i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);assert.equal(h.sessionCapacityUsed,0);
    }finally{release();await c.close();}
});

test('hung token verifier timeout remains an admitted request until actual settlement',async()=>{
    let release,started;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const policy=new AuthorizationPolicy({issuer,audience:endpoint,operations:{'legacy:session':[],'tool:echo':['read']},verifier:{async verifyAccessToken(token){
        started();await gate;return {token,clientId:'client',scopes:['read'],expiresAt:Math.floor(Date.now()/1000)+60,resource:new URL(endpoint),extra:{issuer,subject:'a'}};
    }}});
    const h=fixture({policy,requestTimeoutMs:25,maxConcurrentRequests:1});
    try{
        const pending=h.fetch(request('alice',undefined,'initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'x',version:'1'},capabilities:{}}));
        await began;
        assert.equal((await pending).status,503);assert.equal(h.activeRequests,1);
        assert.equal((await h.fetch(request('alice',undefined))).status,503);
        release();
        for(let i=0;i<100&&h.activeRequests;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);assert.equal(h.sessionCapacityUsed,0);
    }finally{release();await h.close()}
});

test('async input validation retains session and request lease after ingress timeout', {timeout:5000}, async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const schema=z.object({}).refine(async()=>{started();await gate;return true;});
    let invoked=0;
    const h=fixture({requestTimeoutMs:50,maxConcurrentRequests:1},async()=>{invoked++;return 'unexpected';},{},schema);
    const {c,t}=legacy(h);
    try{
        await c.connect(t);
        const running=h.fetch(request('alice',t.sessionId,'tools/call',{name:'echo',arguments:{}}));
        await began;assert.equal((await running).status,503);
        assert.equal(h.activeRequests,1);assert.equal(h.sessionCapacityUsed,1);
        assert.equal((await h.fetch(request('alice',t.sessionId))).status,503);
        release();
        for(let i=0;i<100&&h.activeRequests;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);assert.equal(invoked,0);
        await t.terminateSession();assert.equal(h.sessionCapacityUsed,0);
    }finally{release();await c.close();await h.close()}
});

test('same JSON-RPC id and all overlapping POSTs denied without overwriting response; owner DELETE drains', {timeout:5000}, async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    let count=0;
    const h=fixture({maxConcurrentRequests:4},async()=>{count++;started();await gate;return 'first';});
    const {c,t}=legacy(h);
    let first;
    const call=(id,n=111)=>new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json','Accept':'application/json,text/event-stream','mcp-session-id':id,'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id:n,method:'tools/call',params:{name:'echo',arguments:{}}})});
    try{
        await c.connect(t);const id=t.sessionId;
        first=h.fetch(call(id));await began;
        for(const second of [call(id),call(id,112),request('alice',id,'notifications/initialized')]){
            const denied=await h.fetch(second);assert.equal(denied.status,503);assert.equal(await denied.text(),'');
        }
        assert.equal(count,1);
        release();const result=await first;assert.equal(result.status,200);assert.deepEqual((await result.json()).result.content,[{type:'text',text:'first'}]);
        assert.equal(h.activeRequests,0);
        const serial=await h.fetch(call(id));assert.equal(serial.status,200);assert.equal((await serial.json()).id,111);assert.equal(count,2);
        await t.terminateSession();assert.equal(h.sessionCapacityUsed,0);
    }finally{release();await first?.catch(()=>{});await c.close();await h.close()}
});

test('busy session POST stays reserved beyond provider timeout even if global ingress admits more', {timeout:5000}, async()=>{
    let started,release;
    const began=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const h=fixture({requestTimeoutMs:100,maxConcurrentRequests:4},async()=>{started();await gate;return 'done';},{timeoutMs:20});
    const {c,t}=legacy(h);
    try{
        await c.connect(t);const id=t.sessionId;
        const running=c.callTool({name:'echo',arguments:{}});
        await began;assert.equal((await running).isError,true);
        assert.equal(h.activeRequests,1);
        assert.equal((await h.fetch(request('alice',id))).status,503);
        release();for(let i=0;i<100&&h.activeRequests;i++)await new Promise(r=>setImmediate(r));
        assert.equal(h.activeRequests,0);
        assert.equal((await h.fetch(request('alice',id))).status,200);
        await t.terminateSession();
    }finally{release();await c.close();await h.close()}
});

test('SDK raw transport HTTP errors stripped to generic status and safe headers', {timeout:5000}, async()=>{
    const h=fixture(),{c,t}=legacy(h);
    try{
        await c.connect(t);
        const bad=new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','content-type':'application/json','accept':'text/plain','mcp-session-id':t.sessionId,'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id:111,method:'tools/list'})});
        const r=await h.fetch(bad);assert.ok(r.status>=400);assert.equal(await r.text(),'');assert.equal(r.headers.get('mcp-session-id'),null);assert.equal(r.headers.get('cache-control'),'no-store');
        await t.terminateSession();
    }finally{await c.close();await h.close()}
});

test('present empty session id is denied rather than initialized; empty chunks cannot create a session',async()=>{
    const h=fixture({maxBodyBytes:512,requestTimeoutMs:100});
    try{
        const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',clientInfo:{name:'x',version:'1'},capabilities:{}}});
        const r=await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json','mcp-session-id':''},body}));
        assert.equal(r.status,404);assert.equal(h.sessionCapacityUsed,0);
        let chunks=0;
        const stream=new ReadableStream({pull(controller){if(chunks++<1000)controller.enqueue(new Uint8Array());else{controller.enqueue(new TextEncoder().encode('{'));controller.close();}}});
        assert.equal((await h.fetch(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer alice','Content-Type':'application/json'},body:stream,duplex:'half'}))).status,400);
        assert.equal(h.sessionCapacityUsed,0);
    }finally{await h.close()}
});
