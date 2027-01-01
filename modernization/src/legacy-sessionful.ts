// Private, unreleased JSON-only 2025-06-18 compatibility candidate.
// Never route this as the modern endpoint. No listener or production auth setup.
import { AsyncLocalStorage } from 'node:async_hooks';
import { WebStandardStreamableHTTPServerTransport, isJsonContentType } from '@modelcontextprotocol/server';
import type { AuthorizationPolicy, VerifiedPrincipal } from './authorization.js';
import type { CapabilityRegistry } from './composition.js';
import type { ExecutionLimiter } from './execution-limits.js';
import { createServer } from './factory.js';
import { SessionRegistry, SessionCapacityError } from './session-registry.js';
import type { SessionLease } from './session-registry.js';

const version='2025-06-18';
const methods=new Set(['ping','tools/list','tools/call','resources/list','resources/read','resources/templates/list','prompts/list','prompts/get','notifications/initialized']);
const positive=(n:number)=>{if(!Number.isSafeInteger(n)||n<1||n>2147483647)throw new RangeError('Invalid legacy limit');return n;};
const response=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store',...(status===401?{'WWW-Authenticate':'Bearer'}:{}),...(status===503?{'Retry-After':'1'}:{})}});

class RequestWork {
    readonly signal:AbortSignal;
    private readonly aborter=new AbortController();
    private refs=0;
    private finished=false;
    private released=false;
    private readonly timer:ReturnType<typeof setTimeout>;
    private readonly deadline:number;
    private readonly onAbort=()=>this.aborter.abort();
    lease?:SessionLease<Session>;
    postSession?:Session;
    initialSession?:Readonly<{id:string;principalKey:string}>;
    constructor(private readonly caller:AbortSignal,timeout:number,private readonly release:()=>void){
        this.signal=this.aborter.signal;this.deadline=performance.now()+timeout;
        this.timer=setTimeout(this.onAbort,timeout);
        caller.addEventListener('abort',this.onAbort,{once:true});if(caller.aborted)this.onAbort();
    }
    check(){if(performance.now()>=this.deadline)this.onAbort();if(this.signal.aborted||this.released)throw new Error('Request stopped');}
    track<T>(fn:()=>T|PromiseLike<T>):Promise<T>{
        if(this.released)return Promise.reject(new Error('Request stopped'));
        this.refs++;
        return Promise.resolve().then(fn).finally(()=>{this.refs--;this.maybeRelease();});
    }
    async wait<T>(pending:Promise<T>):Promise<T>{
        let rejectAbort!:()=>void;
        const stopped=new Promise<never>((_,reject)=>{rejectAbort=()=>reject(new Error('Request stopped'));});
        this.signal.addEventListener('abort',rejectAbort,{once:true});if(this.signal.aborted)rejectAbort();
        try {const result=await Promise.race([pending,stopped]);this.check();return result;}
        finally{this.signal.removeEventListener('abort',rejectAbort);}
    }
    stop(){this.onAbort();}
    finish(){this.finished=true;this.maybeRelease();}
    private maybeRelease(){
        if(this.refs||!this.finished||this.released)return;
        this.released=true;clearTimeout(this.timer);this.caller.removeEventListener('abort',this.onAbort);
        if(this.postSession)this.postSession.postBusy=false;
        this.lease?.release();this.release();
    }
}

type Session={transport:WebStandardStreamableHTTPServerTransport;principal:VerifiedPrincipal;postBusy:boolean};
const context=new AsyncLocalStorage<RequestWork>();
function current():RequestWork{const work=context.getStore();if(!work)throw new Error('Missing request lease');work.check();return work;}
/** Preserve actual provider and schema settlement beyond the SDK terminal result. */
function trackedRegistry(registry:CapabilityRegistry):CapabilityRegistry{
    return {name:registry.name,entries:registry.entries.map(entry=>{
        const invoke:typeof entry.invoke=(input,ctx)=>{const work=current();return work.track(()=>{work.check();return entry.invoke(input,ctx);});};
        const op=entry.operation;
        if(op.kind==='resource')return {...entry,invoke};
        const wrap=<S extends {readonly '~standard':{validate:(...args:any[])=>unknown}}>(schema:S):S=>{
            const std=schema['~standard'];
            return {'~standard':{...std,validate:(...args:Parameters<typeof std.validate>)=>{const work=current();return work.track(()=>{work.check();return std.validate(...args);});}}} as S;
        };
        return op.kind==='tool'
          ? {...entry,invoke,operation:{...op,options:{...op.options,inputSchema:wrap(op.options.inputSchema),...(op.options.outputSchema?{outputSchema:wrap(op.options.outputSchema)}:{})}}}
          : {...entry,invoke,operation:{...op,options:{...op.options,argsSchema:wrap(op.options.argsSchema)}}};
    })};
}
function sameAuthority(a:VerifiedPrincipal,b:VerifiedPrincipal){
    return a.key===b.key&&a.expiresAt===b.expiresAt&&a.scopes.length===b.scopes.length&&a.scopes.every(scope=>b.scopes.includes(scope));
}
/** Async bounded reads. Cancellation is tracked; a hung cancellation keeps capacity reserved. */
async function readBody(body:ReadableStream<Uint8Array>|null,work:RequestWork,max:number):Promise<Uint8Array|null>{
    if(!body)return new Uint8Array();
    const reader=body.getReader(),chunks:Uint8Array[]=[];let total=0,done=false,cancelling=false;
    const cancel=()=>{
        if(done||cancelling)return;cancelling=true;
        void work.track(async()=>{try{await reader.cancel();}finally{reader.releaseLock();}}).catch(()=>{});
    };
    work.signal.addEventListener('abort',cancel,{once:true});if(work.signal.aborted)cancel();
    try{
        for(;;){
            work.check();const next=await work.wait(work.track(()=>reader.read()));
            if(next.done){done=true;reader.releaseLock();break;}
            if(next.value.byteLength===0)continue;
            total+=next.value.byteLength;if(total>max)return null;
            chunks.push(next.value);
        }
        const bytes=new Uint8Array(total);let offset=0;
        for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
        return bytes;
    }finally{work.signal.removeEventListener('abort',cancel);cancel();}
}
export type LegacySessionfulOptions=Readonly<{
    enabled:true;
    endpoint:string;
    policy:AuthorizationPolicy;
    registry:CapabilityRegistry;
    serverVersion:string;
    limiter:ExecutionLimiter;
    allowedOrigins?:readonly string[];
    maxSessions?:number;
    ttlMs?:number;
    drainTimeoutMs?:number;
    maxConcurrentRequests?:number;
    requestTimeoutMs?:number;
    maxBodyBytes?:number;
    maxResponseBytes?:number;
    now?:()=>number;
}>;
/**
 * Explicit JSON-only legacy handler. Every request is reauthenticated. Session
 * authority is pinned to exact initial scopes AND expiration: refreshed/changed
 * credentials require a new initialize. No GET/SSE/resume/modern route.
 * Caller must run reap() on a bounded timer and use the exact configured HTTPS
 * endpoint. The adapter does not establish a public listener.
 */
export function createLegacySessionfulHandler(options:LegacySessionfulOptions){
    if(options.enabled!==true)throw new TypeError('Explicit legacy session opt-in required');
    const endpoint=new URL(options.endpoint);
    if(endpoint.protocol!=='https:'||endpoint.href!==options.endpoint||endpoint.username||endpoint.password||endpoint.hash||options.policy.audience!==endpoint.href)throw new TypeError('Invalid legacy resource endpoint');
    const origins=new Set(options.allowedOrigins??[]);
    const sessions=new SessionRegistry<Session>({maxSessions:positive(options.maxSessions??16),ttlMs:positive(options.ttlMs??60000),drainTimeoutMs:positive(options.drainTimeoutMs??5000),now:options.now});
    const maxConcurrent=positive(options.maxConcurrentRequests??16),timeout=positive(options.requestTimeoutMs??15000),
        maxBody=positive(options.maxBodyBytes??1024*1024),maxResponse=positive(options.maxResponseBytes??1024*1024);
    const active=new Set<RequestWork>();let closing=false;
    let closePromise:Promise<void>|undefined;
    async function run(request:Request,work:RequestWork):Promise<Response>{
        let principal:VerifiedPrincipal;
        try{principal=await options.policy.authenticate(request.headers.get('authorization'));work.check();}
        catch{return response(401);}
        try{options.policy.authorize(principal,'legacy:session');}catch{return response(403);}
        const id=request.headers.get('mcp-session-id');
        if(id!==null&&!/^[A-Za-z0-9_-]{43}$/.test(id))return response(404);
        if(id){
            const lease=sessions.acquire(id,principal.key);
            if(!lease)return response(404);
            work.lease=lease;
            if(!sameAuthority(lease.value.principal,principal))return response(404);
            if(request.headers.get('mcp-protocol-version')!==version)return response(400);
            if(request.method==='DELETE'){
                // No self-deadlock. All other leased work must finish before close.
                lease.release();work.lease=undefined;
                return response(await sessions.close(id,principal.key)?200:404);
            }
            // v2 legacy transport keys response routing by JSON-RPC id. Do not
            // allow overlapping POSTs to one session (including notifications):
            // repeated IDs otherwise overwrite the SDK's active response map.
            if(lease.value.postBusy)return response(503);
            lease.value.postBusy=true;work.postSession=lease.value;
        }else if(request.method==='DELETE')return response(404);
        if(!isJsonContentType(request.headers.get('content-type')))return response(415);
        if(Number(request.headers.get('content-length'))>maxBody)return response(413);
        const bytes=await readBody(request.body,work,maxBody);if(bytes===null)return response(413);
        let parsed:unknown;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return response(400);}
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!('method' in parsed)||typeof parsed.method!=='string')return response(400);
        const method=parsed.method;
        if(id&&!methods.has(method))return response(405);
        if(!id&&(method!=='initialize'||!('params' in parsed)||!parsed.params||typeof parsed.params!=='object'||!('protocolVersion' in parsed.params)||parsed.params.protocolVersion!==version))return response(400);
        if(request.headers.has('mcp-method')&&request.headers.get('mcp-method')!==method)return response(400);
        if(!id&&request.headers.has('mcp-protocol-version')&&request.headers.get('mcp-protocol-version')!==version)return response(400);
        work.check();
        // Body arrival may consume much of the token lifetime. Recheck before
        // dispatch; even a discovery/list request cannot outlive this authority.
        try{options.policy.authorize(principal,'legacy:session');}catch{return response(401);}
        let initialId:string|undefined;
        if(!id){
            const server=createServer(trackedRegistry(options.registry),options.serverVersion,{auth:{policy:options.policy,principal},limiter:options.limiter});
            let newId='';
            const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:()=>newId,enableJsonResponse:true,maxRequestBodySize:maxBody,supportedProtocolVersions:[version]});
            try{newId=sessions.create(principal.key,{transport,principal,postBusy:true},()=>server.close());}
            catch(error){await server.close();if(error instanceof SessionCapacityError)return response(503);throw error;}
            initialId=newId;work.initialSession={id:newId,principalKey:principal.key};
            work.lease=sessions.acquire(newId,principal.key);
            if(!work.lease){await sessions.close(newId,principal.key);return response(503);}
            work.postSession=work.lease.value;
            try{await server.connect(transport);}catch{
                work.lease.release();work.lease=undefined;await sessions.close(newId,principal.key);return response(500);
            }
        }
        const headers=new Headers();
        for(const name of ['accept','content-type','mcp-protocol-version','mcp-session-id']){
            const value=request.headers.get(name);if(value!==null)headers.set(name,value);
        }
        // Do not feed the ingress deadline to the SDK after dispatch: an early
        // abort could otherwise return before an SDK-side operation settles.
        const forwarded=new Request(endpoint,{method:'POST',headers});
        let success=false;
        try{
            const raw=await context.run(work,()=>work.lease!.value.transport.handleRequest(forwarded,{parsedBody:parsed}));
            // Never proxy SDK transport errors: protocol header values and
            // malformed request details may be reflected by the SDK.
            if(raw.status>=400){if(raw.body)await raw.body.cancel();return response(raw.status);}
            if(raw.body&&!isJsonContentType(raw.headers.get('content-type'))){await raw.body.cancel();return response(500);}
            const body=await readBody(raw.body,work,maxResponse);
            if(body===null)return response(500);
            if(initialId){
                let result;try{result=JSON.parse(new TextDecoder().decode(body));}catch{return response(400);}
                if(raw.status!==200||raw.headers.get('mcp-session-id')!==initialId||result?.result?.protocolVersion!==version)return response(400);
            }
            work.check();success=true;
            const safeHeaders=new Headers(raw.headers);safeHeaders.set('Cache-Control','no-store');
            return new Response(body.byteLength?new Uint8Array(body):null,{status:raw.status,headers:safeHeaders});
        }finally{
            if(initialId&&!success){
                // Failed initialization closes only after all request/provider/schema
                // work has settled; never release its lease early.
                const failedId=initialId;
                // Caller-visible close can time out; the registry retains capacity.
                // Mark closing now, but don't await our own outstanding lease.
                void sessions.close(failedId,principal.key).catch(()=>{});
            }
        }
    }
    return Object.freeze({
        async fetch(request:Request){
            if(closing)return response(503);
            if(request.url!==endpoint.href)return response(404);
            const host=request.headers.get('host'),origin=request.headers.get('origin');
            if((host&&host!==endpoint.host)||(origin&&!origins.has(origin)))return response(403);
            if(request.method!=='POST'&&request.method!=='DELETE')return response(405);
            if(active.size>=maxConcurrent)return response(503);
            let work!:RequestWork;
            work=new RequestWork(request.signal,timeout,()=>active.delete(work));active.add(work);
            // The reservation is released only after the actual run AND all
            // tracked provider/schema/read/cancel work settles.
            const pending=work.track(async()=>{try{return await run(request,work);}
                finally{
                    if(request.body&&!request.body.locked)void work.track(()=>request.body!.cancel()).catch(()=>{});
                }});
            try{return await work.wait(pending);}
            catch{
                // Response may have completed just as client/ingress abort won
                // the race. Never leave an undisclosed initialized ID live.
                if(work.initialSession)void sessions.close(work.initialSession.id,work.initialSession.principalKey).catch(()=>{});
                return response(work.signal.aborted?503:500);
            }
            finally{work.finish();}
        },
        reap:()=>sessions.expire(),
        get activeRequests(){return active.size;},
        get sessionCapacityUsed(){return sessions.size;},
        close(){
            if(closePromise)return closePromise;
            closing=true;for(const work of active)work.stop();
            closePromise=(async()=>{
                const results=await Promise.allSettled([sessions.shutdown(),options.limiter.shutdown()]);
                if(results[0].status!=='fulfilled'||results[1].status!=='fulfilled'||!results[1].value.drained||active.size!==0)throw new Error('Legacy shutdown incomplete');
            })();
            return closePromise;
        },
    });
}
