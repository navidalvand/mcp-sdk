// Opt-in OpenTelemetry API bridge. No provider registration or exporter/network setup.
import {ROOT_CONTEXT, SpanStatusCode, type Meter, type Span, type Tracer, type Counter, type Histogram} from '@opentelemetry/api';

export type OperationKind = 'tool' | 'resource' | 'prompt' | 'unknown';
export type OperationOutcome = 'success' | 'error' | 'cancelled' | 'unknown';
export type ObservabilityOptions = Readonly<{
    tracer?: Pick<Tracer, 'startSpan'>;
    meter?: Pick<Meter, 'createCounter' | 'createHistogram'>;
}>;
export type OperationObservation = Readonly<{finish(outcome: OperationOutcome): void}>;
export type Observability = Readonly<{
    start(kind: OperationKind): OperationObservation;
    observe<T>(kind: OperationKind, work: ()=>T|Promise<T>): Promise<T>;
}>;

// Sanitize even callers using JS or casts. No operation names, URIs, user identities,
// error details, input/output, or externally supplied attributes are accepted.
const kindOf=(kind:unknown):OperationKind=>kind==='tool'||kind==='resource'||kind==='prompt'?kind:'unknown';
const outcomeOf=(outcome:unknown):OperationOutcome=>outcome==='success'||outcome==='error'||outcome==='cancelled'?outcome:'unknown';
const safe=<T>(fn:()=>T):T|undefined=>{try{return fn();}catch{return undefined;}};

/**
 * Consume only explicitly supplied OTel instruments. Calling without options is a
 * no-op. Counts/duration refer to each finished observation, including errors;
 * no exporter, global provider, log, network, or active-context configuration.
 * Spans are not made active and do not carry request-derived attributes.
 * Instrumentation failures are swallowed independently of application work.
 */
export function createObservability(options:ObservabilityOptions={}):Observability {
    const tracer=options.tracer;
    const meter=options.meter;
    const count:Counter|undefined=safe(()=>meter?.createCounter('petaproc.mcp.operation.count',{description:'Finished SDK operation observations',unit:'1'}));
    const duration:Histogram|undefined=safe(()=>meter?.createHistogram('petaproc.mcp.operation.duration',{description:'SDK operation observation latency',unit:'ms'}));
    function start(kind:OperationKind):OperationObservation {
        const boundedKind=kindOf(kind);
        const started=performance.now();
        const span:Span|undefined=safe(()=>tracer?.startSpan(`petaproc.mcp.${boundedKind}`,{attributes:{'petaproc.operation.kind':boundedKind}},ROOT_CONTEXT));
        let finished=false;
        return Object.freeze({finish(outcome:OperationOutcome){
            if(finished)return;
            finished=true;
            const boundedOutcome=outcomeOf(outcome);
            const elapsed=Math.max(0,performance.now()-started);
            const attrs={'petaproc.operation.kind':boundedKind,'petaproc.operation.outcome':boundedOutcome};
            safe(()=>count?.add(1,{...attrs},ROOT_CONTEXT));
            safe(()=>duration?.record(elapsed,{...attrs},ROOT_CONTEXT));
            safe(()=>span?.setAttribute('petaproc.operation.outcome',boundedOutcome));
            safe(()=>span?.setStatus({code:boundedOutcome==='success'?SpanStatusCode.OK:boundedOutcome==='error'?SpanStatusCode.ERROR:SpanStatusCode.UNSET}));
            safe(()=>span?.end());
        }});
    }
    async function observe<T>(kind:OperationKind, work:()=>T|Promise<T>):Promise<T>{
        const observation=start(kind);
        try{const value=await work();observation.finish('success');return value;}
        catch(error){observation.finish('error');throw error;}
    }
    return Object.freeze({start,observe});
}
