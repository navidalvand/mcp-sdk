/** Unreleased execution-control primitive: no queue, no claim of forcibly stopping providers. */
export type ExecutionCode =
  | 'OVERLOADED' | 'TIMEOUT' | 'CANCELLED' | 'SHUTTING_DOWN'
  | 'PROVIDER_FAILED' | 'INVALID_RESULT' | 'RESULT_TOO_LARGE';
export class ExecutionError extends Error {
  constructor(public readonly code: ExecutionCode) {
    super(code); this.name = 'ExecutionError';
  }
}
export type Json = null | boolean | number | string | Json[] | {[key: string]: Json};
export interface ResultLimits {
  maxBytes: number;
  maxNodes: number;
  maxDepth: number;
}
function positive(value: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new RangeError('Invalid execution limit');
  return value;
}
const fail = (code: ExecutionCode): never => { throw new ExecutionError(code); };

/**
 * Snapshot a JSON result, enforcing UTF-8 bytes of its compact JSON representation.
 * Reject accessor properties, exotic prototypes, symbols, sparse arrays, cycles,
 * undefined/functions/nonfinite numbers. Only plain JSON-like values are accepted.
 * Provider-owned proxies are outside the trust model (their traps can execute).
 */
export function boundedJson(value: unknown, limits: ResultLimits): Json {
  const maxBytes = positive(limits.maxBytes), maxNodes = positive(limits.maxNodes);
  const maxDepth = positive(limits.maxDepth, 128);
  let bytes = 0, nodes = 0;
  const seen = new Set<object>();
  function add(n: number) {
    bytes += n;
    if (bytes > maxBytes) fail('RESULT_TOO_LARGE');
  }
  function string(s: string) {
    add(2); // quotes
    for (let i=0;i<s.length;i++) {
      const c=s.charCodeAt(i);
      if (c===34 || c===92 || c===8 || c===9 || c===10 || c===12 || c===13) add(2);
      else if(c<32) add(6);
      else if(c<128) add(1);
      else if(c<2048) add(2);
      else if(c>=0xd800 && c<=0xdbff) {
        const d=s.charCodeAt(i+1);
        if(d>=0xdc00 && d<=0xdfff){add(4);i++;}
        else add(6);
      } else if(c>=0xdc00 && c<=0xdfff) add(6);
      else add(3);
    }
  }
  function own(object: object,key: string): unknown {
    const d=Object.getOwnPropertyDescriptor(object,key);
    if (!d || !d.enumerable || !('value' in d)) return fail('INVALID_RESULT');
    return d.value;
  }
  function visit(v: unknown, depth: number): Json {
    if (++nodes>maxNodes || depth>maxDepth) return fail('RESULT_TOO_LARGE');
    if(v===null){add(4);return null;}
    if(typeof v==='boolean'){add(v?4:5);return v;}
    if(typeof v==='string'){string(v);return v;}
    if(typeof v==='number'){if(!Number.isFinite(v))return fail('INVALID_RESULT');add(String(v).length);return v;}
    if(typeof v!=='object')return fail('INVALID_RESULT');
    if(seen.has(v))return fail('INVALID_RESULT');
    seen.add(v);
    try {
      if(Array.isArray(v)){
        if(Object.getPrototypeOf(v)!==Array.prototype)return fail('INVALID_RESULT');
        const length=Object.getOwnPropertyDescriptor(v,'length')?.value;
        if(!Number.isSafeInteger(length)||length<0||length>maxNodes-nodes)return fail('RESULT_TOO_LARGE');
        if(Reflect.ownKeys(v).length!==length+1)return fail('INVALID_RESULT');
        const out: Json[]=[];add(2);
        for(let i=0;i<length;i++){if(i)add(1);out.push(visit(own(v,String(i)),depth+1));}
        return out;
      }
      const proto=Object.getPrototypeOf(v);
      if(proto!==Object.prototype && proto!==null)return fail('INVALID_RESULT');
      const keys=Reflect.ownKeys(v);
      if(keys.length>maxNodes-nodes)return fail('RESULT_TOO_LARGE');
      const out: {[key:string]:Json}=Object.create(null);add(2);
      for(let i=0;i<keys.length;i++){
        const key=keys[i];
        if(typeof key!=='string')return fail('INVALID_RESULT');
        if(i)add(1);
        string(key);add(1);
        out[key]=visit(own(v,key),depth+1);
      }
      return out;
    }finally{seen.delete(v);}
  }
  try{return visit(value,0);}
  catch(e){if(e instanceof ExecutionError)throw e;return fail('INVALID_RESULT');}
}

export interface ExecutionLimits extends ResultLimits {
  maxConcurrent: number;
  timeoutMs: number;
  shutdownMs: number;
}
type Entry={abort:(code:ExecutionCode)=>void;done:Promise<void>};
export class ExecutionLimiter {
  private readonly active = new Set<Entry>();
  private closing = false;
  private readonly limits: Readonly<ExecutionLimits>;
  constructor(limits: ExecutionLimits) {
    this.limits=Object.freeze({
      maxConcurrent:positive(limits.maxConcurrent),timeoutMs:positive(limits.timeoutMs,2147483647),
      shutdownMs:positive(limits.shutdownMs,2147483647),maxBytes:positive(limits.maxBytes),
      maxNodes:positive(limits.maxNodes),maxDepth:positive(limits.maxDepth,128),
    });
  }
  get activeCount(){return this.active.size;}
  async run(provider:(signal:AbortSignal)=>unknown|Promise<unknown>, callerSignal?:AbortSignal):Promise<Json>{
    if(this.closing)throw new ExecutionError('SHUTTING_DOWN');
    if(callerSignal?.aborted)throw new ExecutionError('CANCELLED');
    if(this.active.size>=this.limits.maxConcurrent)throw new ExecutionError('OVERLOADED');
    const controller=new AbortController();
    let resultResolve!:(value:Json)=>void, resultReject!:(reason:ExecutionError)=>void;
    const result=new Promise<Json>((resolve,reject)=>{resultResolve=resolve;resultReject=reject;});
    let doneResolve!:()=>void;
    const done=new Promise<void>(resolve=>{doneResolve=resolve;});
    let settled=false;
    const abort=(code:ExecutionCode)=>{
      if(settled)return;
      settled=true;
      resultReject(new ExecutionError(code));
      controller.abort(new ExecutionError(code));
    };
    const entry:Entry={abort,done};this.active.add(entry);
    const deadline=performance.now()+this.limits.timeoutMs;
    const timer=setTimeout(()=>abort('TIMEOUT'),this.limits.timeoutMs);
    const onCancel=()=>abort('CANCELLED');
    callerSignal?.addEventListener('abort',onCancel,{once:true});
    const release=()=>{
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort',onCancel);
      this.active.delete(entry);doneResolve();
    };
    // Register the entry before invoking provider code; release only on actual settlement.
    void Promise.resolve().then(async()=>{
      if(controller.signal.aborted)return;
      const raw=await provider(controller.signal);
      if(settled)return; // late output after timeout/cancel is ignored
      if(performance.now()>=deadline){abort('TIMEOUT');return;}
      const value=boundedJson(raw,this.limits);
      if(performance.now()>=deadline){abort('TIMEOUT');return;}
      release();settled=true;resultResolve(value);
    }).catch(error=>{
      if(!settled){release();settled=true;resultReject(error instanceof ExecutionError &&
        (error.code==='INVALID_RESULT'||error.code==='RESULT_TOO_LARGE')
        ?new ExecutionError(error.code):new ExecutionError('PROVIDER_FAILED'));}
    }).finally(release);
    return result;
  }
  /** Stop new admission, abort active callers and report whether real settlement occurred. */
  async shutdown():Promise<{drained:boolean;remaining:number}>{
    this.closing=true;
    const entries=[...this.active];entries.forEach(e=>e.abort('SHUTTING_DOWN'));
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      await Promise.race([Promise.all(entries.map(e=>e.done)),
        new Promise<void>(resolve=>{timer=setTimeout(resolve,this.limits.shutdownMs);})]);
    }finally{if(timer!==undefined)clearTimeout(timer);}
    return {drained:this.active.size===0,remaining:this.active.size};
  }
}
