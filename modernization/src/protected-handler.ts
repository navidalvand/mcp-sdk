// Web-standard protected handler; no listener, no real IdP configured, no production claim.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createMcpHandler,isJsonContentType,readRequestBody } from '@modelcontextprotocol/server';
import { type AuthorizationPolicy,type VerifiedPrincipal } from './authorization.js';
import type { CapabilityRegistry } from './composition.js';
import type { ExecutionLimiter } from './execution-limits.js';
import { createServer } from './factory.js';
const allowedMethods=new Set(['server/discover','ping','tools/list','tools/call','resources/list','resources/read','resources/templates/list','prompts/list','prompts/get','notifications/cancelled']);
const positive=(n:number)=>{if(!Number.isSafeInteger(n)||n<=0||n>2147483647)throw new RangeError('Invalid ingress limit');return n;};
export function createProtectedHandler(options:Readonly<{policy:AuthorizationPolicy;registry:CapabilityRegistry;version:string;limiter:ExecutionLimiter;endpoint:string;allowedOrigins?:readonly string[]; maxBodyBytes?:number;maxConcurrentRequests?:number;authTimeoutMs?:number}>){
    const endpoint=new URL(options.endpoint);
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash||endpoint.href!==options.endpoint)throw new TypeError('Canonical HTTPS endpoint required');
    const maxBodyBytes=positive(options.maxBodyBytes??1024*1024),maxConcurrent=positive(options.maxConcurrentRequests??16),authTimeoutMs=positive(options.authTimeoutMs??5000);
    const origins=new Set(options.allowedOrigins??[]);
    const requestContext=new AsyncLocalStorage<VerifiedPrincipal>();
    const handler=createMcpHandler(()=>{
        const principal=requestContext.getStore();if(!principal)throw new Error('Authentication required');
        return createServer(options.registry,options.version,{auth:{policy:options.policy,principal},limiter:options.limiter});
    },{legacy:'reject',logger:{},maxRequestBodySize:maxBodyBytes,maxSubscriptions:8});
    let active=0,closing=false;
    function busy(){return new Response('Unavailable',{status:503,headers:{'Retry-After':'1'}});}
    return Object.freeze({
        async fetch(request:Request):Promise<Response>{
            if(request.url!==endpoint.href)return new Response('Not found',{status:404});
            const host=request.headers.get('host');if(host&&host!==endpoint.host)return new Response('Forbidden',{status:403});
            const origin=request.headers.get('origin');if(origin&&!origins.has(origin))return new Response('Forbidden',{status:403});
            if(request.method!=='POST')return new Response('Method not allowed',{status:405});
            if(closing||active>=maxConcurrent)return busy();
            active++;let released=false,deferred=false;
            const release=()=>{if(!released){released=true;active--;}};
            try{
                let timer:ReturnType<typeof setTimeout>|undefined;
                const pending=options.policy.authenticate(request.headers.get('authorization')).then(principal=>({principal}),()=>({principal:null}));
                const timeout=Symbol('auth-timeout');
                const result=await Promise.race([pending,new Promise<typeof timeout>(resolve=>{timer=setTimeout(()=>resolve(timeout),authTimeoutMs)})]);
                if(timer!==undefined)clearTimeout(timer);
                if(result===timeout){deferred=true;void pending.then(release);return busy();}
                if(!result.principal)return new Response('Authentication required',{status:401,headers:{'WWW-Authenticate':'Bearer'}});
                if(closing||request.signal.aborted)return busy();
                if(!isJsonContentType(request.headers.get('content-type')))return new Response('Unsupported media type',{status:415});
                const body=await readRequestBody(request,maxBodyBytes);if(body.tooLarge)return new Response('Request too large',{status:413});
                let parsed:unknown;try{parsed=JSON.parse(body.text);}catch{return new Response('Invalid request',{status:400});}
                // Positive allowlist: subscription/event extension and batch routes are not qualified.
                if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!('method' in parsed)||typeof parsed.method!=='string'||!allowedMethods.has(parsed.method))return new Response('Method not allowed',{status:405});
                const claimedMethod=request.headers.get('mcp-method');if(claimedMethod&&(claimedMethod!==parsed.method||!allowedMethods.has(claimedMethod)))return new Response('Method not allowed',{status:405});
                if(closing||request.signal.aborted)return busy();
                const response=await requestContext.run(result.principal,()=>handler.fetch(request,{parsedBody:parsed}));
                // Keep admission reserved through response stream consumption or cancellation.
                if(!response.body)return response;
                const reader=response.body.getReader();deferred=true;
                const stream=new ReadableStream<Uint8Array>({async pull(controller){try{const next=await reader.read();if(next.done){release();controller.close();}else controller.enqueue(next.value);}catch(error){release();controller.error(error);}},async cancel(reason){try{await reader.cancel(reason);}finally{release();}}});
                return new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
            }catch{return new Response('Unavailable',{status:500});}
            finally{if(!deferred)release();}
        },
        async close(){closing=true;const [_,limiter]=await Promise.all([handler.close(),options.limiter.shutdown()]);return {drained:limiter.drained&&active===0,remainingProviders:limiter.remaining,remainingIngress:active};},
    });
}
