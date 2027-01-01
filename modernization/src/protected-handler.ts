// Web-standard protected handler; no listener, no real IdP configured, no production claim.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createMcpHandler,isJsonContentType } from '@modelcontextprotocol/server';
import { type AuthorizationPolicy,type VerifiedPrincipal } from './authorization.js';
import type { CapabilityRegistry } from './composition.js';
import type { Observability } from './observability.js';
import type { createOAuthResourceMetadata } from './oauth-metadata.js';
type OAuthMetadata = ReturnType<typeof createOAuthResourceMetadata>;
import type { ExecutionLimiter } from './execution-limits.js';
import { createServer } from './factory.js';
const allowedMethods=new Set(['server/discover','ping','tools/list','tools/call','resources/list','resources/read','resources/templates/list','prompts/list','prompts/get','notifications/cancelled']);
const positive=(n:number)=>{if(!Number.isSafeInteger(n)||n<=0||n>2147483647)throw new RangeError('Invalid ingress limit');return n;};
class IngressStop extends Error {}
/** Request quota starts only after verified identity. Keys are never logged or evicted
 * ahead of their rate window, including inactive keys; a full table fails closed. */
class PrincipalQuota {
    private readonly keys=new Map<string,{active:number;count:number;expires:number}>();
    constructor(private readonly maxActive:number,private readonly maxRequests:number,private readonly windowMs:number,private readonly maxKeys:number){}
    admit(key:string):(()=>void)|undefined{
        const now=performance.now();
        // Sweep is bounded by the configured table cap. Never prune an active key.
        for(const [k,q] of this.keys)if(q.active===0&&q.expires<=now)this.keys.delete(k);
        let q=this.keys.get(key);
        if(!q){
            if(this.keys.size>=this.maxKeys)return undefined;
            q={active:0,count:0,expires:now+this.windowMs};
            this.keys.set(key,q);
        }
        if(q.expires<=now){q.count=0;q.expires=now+this.windowMs;}
        if(q.active>=this.maxActive||q.count>=this.maxRequests)return undefined;
        q.active++;q.count++;
        let released=false;
        return ()=>{if(released)return;released=true;q.active--;if(q.active===0&&q.expires<=performance.now())this.keys.delete(key);};
    }
}

/** Tracks real asynchronous work, independently of the caller-visible deadline. */
class Reservation {
    readonly controller=new AbortController();
    private refs=0;
    private finished=false;
    private released=false;
    private readonly timer:ReturnType<typeof setTimeout>;
    private readonly deadline:number;
    private readonly onCallerAbort=()=>this.abort();
    constructor(private readonly caller:AbortSignal,timeout:number,private readonly release:()=>void){
        this.deadline=performance.now()+timeout;
        this.timer=setTimeout(()=>this.abort(),timeout);
        caller.addEventListener('abort',this.onCallerAbort,{once:true});
        if(caller.aborted)this.abort();
    }
    get signal(){return this.controller.signal;}
    abort(){if(!this.signal.aborted)this.controller.abort(new IngressStop());}
    check(){if(performance.now()>=this.deadline)this.abort();if(this.signal.aborted||this.released)throw new IngressStop();}
    track<T>(fn:()=>T|PromiseLike<T>):Promise<T>{
        if(this.released)return Promise.reject(new IngressStop());
        this.refs++;
        return Promise.resolve().then(fn).finally(()=>{this.refs--;this.maybeRelease();});
    }
    async race<T>(pending:Promise<T>):Promise<T>{
        let rejectAbort!:()=>void;
        const stopped=new Promise<never>((_,reject)=>{rejectAbort=()=>reject(new IngressStop());});
        this.signal.addEventListener('abort',rejectAbort,{once:true});
        if(this.signal.aborted)rejectAbort();
        try{const result=await Promise.race([pending,stopped]);this.check();return result;}
        finally{this.signal.removeEventListener('abort',rejectAbort);}
    }
    finish(){this.finished=true;this.maybeRelease();}
    private maybeRelease(){
        if(!this.finished||this.refs||this.released)return;
        this.released=true;
        clearTimeout(this.timer);
        this.caller.removeEventListener('abort',this.onCallerAbort);
        this.release();
    }
}
/** Track validator and provider settlement even when SDK transport aborts first.
 * Standard Schema facade: SDK's factory only consumes the Standard Schema fields. */
function trackedRegistry(registry:CapabilityRegistry,reservation:Reservation):CapabilityRegistry{
    return {name:registry.name,entries:registry.entries.map(entry=>{
        const invoke:typeof entry.invoke=(input,context)=>reservation.track(()=>{reservation.check();return entry.invoke(input,context);});
        const op=entry.operation;
        if(op.kind==='resource')return {...entry,invoke};
        const wrap=<S extends {readonly '~standard':{validate:(...args:any[])=>unknown}}>(schema:S):S=>{
            const standard=schema['~standard'];
            return {'~standard':{...standard,validate:(...args:Parameters<typeof standard.validate>)=>reservation.track(()=>{reservation.check();return standard.validate(...args);})}} as S;
        };
        return op.kind==='tool'
            ? {...entry,invoke,operation:{...op,options:{...op.options,inputSchema:wrap(op.options.inputSchema),...(op.options.outputSchema?{outputSchema:wrap(op.options.outputSchema)}:{})}}}
            : {...entry,invoke,operation:{...op,options:{...op.options,argsSchema:wrap(op.options.argsSchema)}}};
    })};
}
async function boundedBody(request:Request,reservation:Reservation,maxBytes:number){
    if(Number(request.headers.get('content-length'))>maxBytes){
        if(request.body)void reservation.track(()=>request.body!.cancel()).catch(()=>{});
        return {tooLarge:true,text:''};
    }
    if(!request.body)return {tooLarge:false,text:''};
    const reader=request.body.getReader(),decoder=new TextDecoder();
    let received=0,text='',done=false,cancelled=false;
    const cancel=()=>{
        if(cancelled||done)return;
        cancelled=true;
        void reservation.track(async()=>{try{await reader.cancel();}finally{reader.releaseLock();}}).catch(()=>{});
    };
    reservation.signal.addEventListener('abort',cancel,{once:true});
    try{
        for(;;){
            reservation.check();
            const next=await reservation.race(reservation.track(()=>reader.read()));
            if(next.done){done=true;reader.releaseLock();return {tooLarge:false,text:text+decoder.decode()};}
            received+=next.value.byteLength;
            if(received>maxBytes)return {tooLarge:true,text:''};
            text+=decoder.decode(next.value,{stream:true});
        }
    }finally{
        reservation.signal.removeEventListener('abort',cancel);
        cancel();
    }
}
function boundedResponse(response:Response,reservation:Reservation,maxBytes:number){
    if(!response.body){reservation.finish();return response;}
    const reader=response.body.getReader();
    let bytes=0,ended=false,controller!:ReadableStreamDefaultController<Uint8Array>;
    const terminate=(error?:Error,cancel=true)=>{
        if(ended)return;
        ended=true;
        reservation.signal.removeEventListener('abort',onAbort);
        // Track the upstream cancellation separately; read() may settle first.
        if(cancel)void reservation.track(async()=>{try{await reader.cancel();}finally{reader.releaseLock();}}).catch(()=>{});
        try{if(error)controller.error(error);else controller.close();}catch{}
        reservation.finish();
    };
    const onAbort=()=>terminate(new IngressStop('Response interrupted'));
    const stream=new ReadableStream<Uint8Array>({
        start(c){controller=c;reservation.signal.addEventListener('abort',onAbort,{once:true});if(reservation.signal.aborted)onAbort();},
        async pull(){
            if(ended)return;
            try{
                const next=await reservation.race(reservation.track(()=>reader.read()));
                if(ended)return;
                if(next.done){reader.releaseLock();terminate(undefined,false);return;}
                bytes+=next.value.byteLength;
                if(bytes>maxBytes){reservation.abort();return;}
                controller.enqueue(next.value);
            }catch{terminate(new IngressStop('Response interrupted'));}
        },
        cancel(){reservation.abort();terminate();},
    });
    return new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
}
export function createProtectedHandler(options:Readonly<{policy:AuthorizationPolicy;registry:CapabilityRegistry;version:string;limiter:ExecutionLimiter;observability?:Observability;oauthMetadata?:OAuthMetadata;allowLegacyStateless?:boolean;endpoint:string;allowedOrigins?:readonly string[]; maxBodyBytes?:number;maxConcurrentRequests?:number;authTimeoutMs?:number;requestTimeoutMs?:number;maxResponseBytes?:number;closeTimeoutMs?:number;maxConcurrentPerPrincipal?:number;maxRequestsPerPrincipal?:number;principalWindowMs?:number;maxTrackedPrincipals?:number}>){
    const endpoint=new URL(options.endpoint);
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash||endpoint.href!==options.endpoint)throw new TypeError('Canonical HTTPS endpoint required');
    if(options.policy.audience!==endpoint.href)throw new TypeError('Authorization resource must match endpoint');
    if(options.oauthMetadata&&(options.oauthMetadata.resource!==endpoint.href||options.oauthMetadata.issuer!==options.policy.issuer))throw new TypeError('OAuth metadata must match configured resource and issuer');
    if(options.allowLegacyStateless!==undefined&&typeof options.allowLegacyStateless!=='boolean')throw new TypeError('Invalid legacy compatibility flag');
    const methods=new Set(allowedMethods);if(options.allowLegacyStateless===true){methods.add('initialize');methods.add('notifications/initialized');}
    const maxBodyBytes=positive(options.maxBodyBytes??1024*1024),maxConcurrent=positive(options.maxConcurrentRequests??16),authTimeoutMs=positive(options.authTimeoutMs??5000);
    const requestTimeoutMs=positive(options.requestTimeoutMs??15000),maxResponseBytes=positive(options.maxResponseBytes??1024*1024),closeTimeoutMs=positive(options.closeTimeoutMs??5000);
    const quota=new PrincipalQuota(positive(options.maxConcurrentPerPrincipal??Math.min(4,maxConcurrent)),
        positive(options.maxRequestsPerPrincipal??120),positive(options.principalWindowMs??60000),
        positive(options.maxTrackedPrincipals??4096));
    if((options.maxTrackedPrincipals??4096)>65536)throw new RangeError('Invalid ingress limit');
    const origins=new Set(options.allowedOrigins??[]);
    const requestContext=new AsyncLocalStorage<{principal:VerifiedPrincipal;reservation:Reservation}>();
    const handler=createMcpHandler(()=>{
        const context=requestContext.getStore();if(!context)throw new Error('Authentication required');
        context.reservation.check();
        return createServer(trackedRegistry(options.registry,context.reservation),options.version,{auth:{policy:options.policy,principal:context.principal},limiter:options.limiter,observability:options.observability});
    },{legacy:options.allowLegacyStateless===true?'stateless':'reject',logger:{},maxRequestBodySize:maxBodyBytes,maxSubscriptions:8});
    const active=new Set<Reservation>();let closing=false;
    function busy(){return new Response('Unavailable',{status:503,headers:{'Retry-After':'1'}});}
    let sdkClose:Promise<boolean>|undefined;
    return Object.freeze({
        async fetch(request:Request):Promise<Response>{
            if(closing)return busy();
            const host=request.headers.get('host');if(host&&host!==endpoint.host)return new Response('Forbidden',{status:403});
            const origin=request.headers.get('origin');if(origin&&!origins.has(origin))return new Response('Forbidden',{status:403});
            const metadata=options.oauthMetadata?.handle(request);if(metadata)return metadata;
            if(request.url!==endpoint.href)return new Response('Not found',{status:404});
            if(request.method!=='POST')return new Response('Method not allowed',{status:405});
            if(request.headers.has('mcp-session-id'))return new Response('Session not supported',{status:404});
            if(closing||active.size>=maxConcurrent)return busy();
            let releasePrincipal:(()=>void)|undefined;
            const reservation=new Reservation(request.signal,requestTimeoutMs,()=>{
                releasePrincipal?.();
                active.delete(reservation);
            });
            active.add(reservation);let streamOwned=false;let actualResponse:Response|undefined;
            try{
                reservation.check();
                const authTimer=setTimeout(()=>reservation.abort(),authTimeoutMs);
                let principal:VerifiedPrincipal|null;
                try{principal=await reservation.race(reservation.track(()=>options.policy.authenticate(request.headers.get('authorization')).catch(()=>null)));}
                finally{clearTimeout(authTimer);}
                if(!principal)return options.oauthMetadata?.challenge(request.headers.has('authorization')?'invalid_token':'missing')??new Response('Authentication required',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
                reservation.check();
                releasePrincipal=quota.admit(principal.key);
                if(!releasePrincipal)return busy();
                reservation.check();
                if(!isJsonContentType(request.headers.get('content-type')))return new Response('Unsupported media type',{status:415});
                const body=await boundedBody(request,reservation,maxBodyBytes);if(body.tooLarge)return new Response('Request too large',{status:413});
                let parsed:unknown;try{parsed=JSON.parse(body.text);}catch{return new Response('Invalid request',{status:400});}
                // Positive allowlist: subscription/event extension and batch routes are not qualified.
                if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!('method' in parsed)||typeof parsed.method!=='string'||!methods.has(parsed.method))return new Response('Method not allowed',{status:405});
                const claimedMethod=request.headers.get('mcp-method');if(claimedMethod&&(claimedMethod!==parsed.method||!methods.has(claimedMethod)))return new Response('Method not allowed',{status:405});
                reservation.check();
                // Body consumed; pass parsedBody and propagate an ingress-owned abort signal.
                const protocolHeaders=new Headers();for(const name of ['accept','content-type','mcp-protocol-version','mcp-method','mcp-name']){const value=request.headers.get(name);if(value!==null)protocolHeaders.set(name,value);}
                const forwarded=new Request(request.url,{method:request.method,headers:protocolHeaders,signal:reservation.signal});
                const pending=reservation.track(async()=>{
                    let response=await requestContext.run({principal,reservation},()=>handler.fetch(forwarded,{parsedBody:parsed}));
                    // The SDK's transport-level mismatch diagnostics may reflect raw
                    // caller header/body values. Preserve status, but never echo them.
                    // Valid JSON-RPC operation errors delivered under HTTP 200 remain
                    // handled by the SDK and the scoped generic handler errors.
                    if(response.status>=400){
                        const status=response.status;
                        if(response.body)await response.body.cancel().catch(()=>{});
                        response=new Response(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid MCP request'}}),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
                    }
                    if(reservation.signal.aborted){
                        if(response.body)await response.body.cancel().catch(()=>{});
                        throw new IngressStop();
                    }
                    actualResponse=response;
                    return response;
                });
                const response=await reservation.race(pending);
                const bounded=boundedResponse(response,reservation,maxResponseBytes);
                streamOwned=true;
                return bounded;
            }catch{return reservation.signal.aborted?busy():new Response('Unavailable',{status:500});}
            finally{if(!streamOwned){
                if(actualResponse?.body&&!actualResponse.body.locked)void reservation.track(()=>actualResponse!.body!.cancel()).catch(()=>{});
                if(request.body&&!request.body.locked)void reservation.track(()=>request.body!.cancel()).catch(()=>{});
                reservation.finish();
            }}
        },
        async close(){
            closing=true;for(const reservation of active)reservation.abort();
            sdkClose??=handler.close().then(()=>true,()=>false);
            const drain=options.limiter.shutdown();
            let timer:ReturnType<typeof setTimeout>|undefined;
            const completed=Promise.all([sdkClose,drain]).then(([sdkDrained,limiter])=>({sdkDrained,...limiter}));
            const result=await Promise.race([completed,new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),closeTimeoutMs);})]);
            if(timer!==undefined)clearTimeout(timer);
            return {drained:result!==null&&result.sdkDrained&&result.drained&&active.size===0,remainingProviders:result?.remaining??options.limiter.activeCount,remainingIngress:active.size};
        },
    });
}
