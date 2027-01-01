import { isDeepStrictEqual } from 'node:util';
import { McpServer, ResourceTemplate, isSpecType, type ServerContext, type StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import type { CapabilityRegistry } from './composition.js';
import { addResourcePattern, parseResourcePattern, type Entry } from './registry.js';
import { createProgressScope } from './progress.js';
import { boundedJson, type ExecutionLimiter } from './execution-limits.js';
import type { Observability, OperationKind, OperationObservation, OperationOutcome } from './observability.js';
import type { AuthorizationPolicy, VerifiedPrincipal } from './authorization.js';
export type ServerControls = Readonly<{limiter?:ExecutionLimiter; observability?:Observability; auth?:Readonly<{policy:AuthorizationPolicy;principal:VerifiedPrincipal}>}>;
const safe = 'Operation failed';
/** Standard Schema facade: retain the schema's advertised JSON shape while never
 * forwarding custom validator messages, paths or exceptions to the protocol. */
function sanitizedSchema<I,O>(schema: StandardSchemaWithJSON<I,O>, output=false): StandardSchemaWithJSON<I,O> {
  const standard = schema['~standard'];
  return {
    '~standard': {
      version:1,
      vendor:'petaproc',
      jsonSchema: {
        input: options => standard.jsonSchema.input(options),
        output: options => standard.jsonSchema.output(options),
      },
      async validate(value,options) {
        try {
          const result = await standard.validate(value,options);
          if (!result.issues && (!output || isDeepStrictEqual(boundedJson(value,{maxBytes:1048576,maxNodes:100000,maxDepth:64}),boundedJson(result.value,{maxBytes:1048576,maxNodes:100000,maxDepth:64})))) return {value:result.value};
        } catch { /* same public contract for validator exceptions */ }
        return {issues:[{message:output?'Invalid output':'Invalid input'}]};
      },
    },
  };
}

async function invoke(entry:Entry,input:unknown,ctx:ServerContext,controls:ServerControls){
  const op=entry.operation.kind+':'+entry.operation.options.name;
  const execute=async (signal:AbortSignal)=>{
    controls.auth?.policy.authorize(controls.auth.principal,op);
    const scope=createProgressScope({_meta:ctx.mcpReq._meta,signal,notify:ctx.mcpReq.notify.bind(ctx.mcpReq)});
    try{return await entry.invoke(input,Object.freeze({mcpReq:Object.freeze({id:ctx.mcpReq.id,method:ctx.mcpReq.method,signal}),progress:scope.context,...(controls.auth?{principal:controls.auth.principal}:{})}));}
    finally{scope.close();}
  };
  return controls.limiter?controls.limiter.run(execute,ctx.mcpReq.signal):execute(ctx.mcpReq.signal);
}
async function observed<T>(kind:OperationKind,ctx:ServerContext,controls:ServerControls,work:()=>Promise<T>):Promise<T>{
  let observation:OperationObservation|undefined;
  try {observation=controls.observability?.start(kind);}catch{}
  let outcome:OperationOutcome='error';
  try {
    const result=await work();
    outcome=typeof result==='object'&&result!==null&&'isError' in result&&result.isError===true?'error':'success';
    return result;
  }finally{
    if(ctx.mcpReq.signal.aborted)outcome='cancelled';
    try{observation?.finish(outcome);}catch{}
  }
}
export function createServer(registry: CapabilityRegistry, version: string, controls:ServerControls={}): McpServer {
  const patterns:ReturnType<typeof parseResourcePattern>[]=[];
  for(const entry of registry.entries)if(entry.operation.kind==='resource')addResourcePattern(patterns,entry.operation.options);
  const server = new McpServer({name:registry.name,version},{maxToolInputElements:1000,logger:{}});
  for (const entry of registry.entries) {
    const {operation} = entry;
    if(controls.auth){try{controls.auth.policy.authorize(controls.auth.principal,operation.kind+':'+operation.options.name);}catch{continue;}}
    if (operation.kind === 'tool') {
      const {name,inputSchema,outputSchema,title,description}=operation.options;
      const config={inputSchema:sanitizedSchema(inputSchema),title,description};
      server.registerTool(name,{...config,...(outputSchema?{outputSchema:sanitizedSchema(outputSchema,true)}:{})},(args,ctx) => observed('tool',ctx,controls,async()=>{
        try {
          const result = await invoke(entry,args,ctx,controls);
          if (!outputSchema && typeof result === 'string') return {content:[{type:'text',text:result}]};
          if (!isSpecType.CallToolResult(result)) throw new Error(safe);
          if (result.isError===true) {
            if(!Array.isArray(result.content)) throw new Error(safe);
            return {content:result.content,isError:true};
          }
          if (outputSchema) {
            const checked=await sanitizedSchema(outputSchema,true)['~standard'].validate(result.structuredContent);
            if(checked.issues)throw new Error(safe);
            const value=checked.value;
            return {structuredContent:value,content:Array.isArray(result.content)?result.content:[{type:'text',text:JSON.stringify(value)}]};
          }
          if(!Array.isArray(result.content)) throw new Error(safe);
          return {content:result.content,...(result.isError === undefined ? {} : {isError:result.isError}),...(result.structuredContent === undefined ? {} : {structuredContent:result.structuredContent})};
        } catch { return {isError:true,content:[{type:'text',text:safe}]}; }
      }));
    } else if (operation.kind === 'resource') {
      const {name,title,description,mimeType}=operation.options;
      const read=(input:unknown,ctx:ServerContext)=>observed('resource',ctx,controls,async()=>{
        try {
          const result = await invoke(entry,input,ctx,controls);
          if (!isSpecType.ReadResourceResult(result)) throw new Error(safe);
          return {contents:result.contents};
        } catch { throw new Error(safe); }
      });
      if('uri' in operation.options){
        server.registerResource(name,operation.options.uri,{title,description,mimeType},(uri,ctx)=>read(uri,ctx));
      }else{
        const pattern=parseResourcePattern(operation.options);
        if(pattern.kind!=='template')throw new Error(safe);
        const template=new ResourceTemplate(operation.options.template,{list:undefined});
        server.registerResource(name,template,{title,description,mimeType},(uri,variables,ctx)=>{
          const value=variables[pattern.variable];
          if(typeof value!=='string'||! /^[A-Za-z0-9._~-]+$/.test(value)||value==='.'||value==='..'||uri.href!==pattern.prefix+value)throw new Error(safe);
          return read({uri,variables:Object.freeze({[pattern.variable]:value})},ctx);
        });
      }
    } else {
      const {name,argsSchema,title,description}=operation.options;
      server.registerPrompt(name,{argsSchema:sanitizedSchema(argsSchema),title,description},(args,ctx) => observed('prompt',ctx,controls,async()=>{
        try {
          const result = await invoke(entry,args,ctx,controls);
          if (!isSpecType.GetPromptResult(result)) throw new Error(safe);
          return {messages:result.messages,...(result.description === undefined ? {} : {description:result.description})};
        } catch { throw new Error(safe); }
      }));
    }
  }
  return server;
}
