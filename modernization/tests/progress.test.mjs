import {test} from 'node:test';
import assert from 'node:assert/strict';
import {McpServer, InMemoryTransport, createMcpHandler} from '@modelcontextprotocol/server';
import {Client, StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {z} from 'zod';
import {createProgressScope} from '../dist/progress.js';

test('request token, monotonic values, fixed total, numeric-only notifications and close',async()=>{
 const sent=[];const abort=new AbortController();
 const scope=createProgressScope({_meta:{progressToken:0},signal:abort.signal,notify:async p=>{sent.push(p)}});
 assert.equal(scope.context.hasProgressToken,true);
 assert.equal(await scope.context.reportProgress(0,3),true);
 await assert.rejects(scope.context.reportProgress(0),RangeError);
 await assert.rejects(scope.context.reportProgress(NaN),RangeError);
 await assert.rejects(scope.context.reportProgress(4),RangeError);
 await assert.rejects(scope.context.reportProgress(1,4),RangeError);
 assert.deepEqual(await Promise.all([scope.context.reportProgress(1),scope.context.reportProgress(2)]),[true,true]);
 assert.deepEqual(sent,[0,1,2].map(progress=>({method:'notifications/progress',params:{progressToken:0,progress,total:3}})));
 scope.close();assert.equal(await scope.context.reportProgress(3),false);assert.equal(sent.length,3);
});
test('absent/invalid progress token, aborted and queued requests do not emit',async()=>{
 let sends=0;const ac=new AbortController();
 for(const _meta of [undefined,{}, {progressToken:{}},{progressToken:Infinity}]){
  const scope=createProgressScope({_meta,signal:ac.signal,notify:async()=>{sends++}});
  assert.equal(scope.context.hasProgressToken,false);assert.equal(await scope.context.reportProgress(1),false);
 }
 let release,started;const gate=new Promise(r=>release=r);const began=new Promise(r=>started=r);
 const scope=createProgressScope({_meta:{progressToken:'opaque'},signal:ac.signal,notify:async()=>{sends++;started();await gate}});
 const first=scope.context.reportProgress(1);await began;const second=scope.context.reportProgress(2);
 ac.abort();release();assert.equal(await first,true);assert.equal(await second,false);assert.equal(sends,1);
});
test('bounded sends and failed notification closes scope without leaking exception',async()=>{
 const ac=new AbortController();let sends=0;
 const scope=createProgressScope({_meta:{progressToken:42},signal:ac.signal,notify:async()=>{sends++}});
 for(let n=0;n<1000;n++)assert.equal(await scope.context.reportProgress(n),true);
 await assert.rejects(scope.context.reportProgress(1000),/limit/);assert.equal(sends,1000);
 const fail=createProgressScope({_meta:{progressToken:'x'},signal:ac.signal,notify:async()=>{throw Error('SECRET')}});
 await assert.rejects(fail.context.reportProgress(1),e=>e.message==='Progress notification failed');
 assert.equal(await fail.context.reportProgress(2),false);
});
function factory(){
 const server=new McpServer({name:'progress',version:'1'},{logger:{}});
 server.registerTool('count',{inputSchema:z.object({})},async(_,ctx)=>{
  const scope=createProgressScope(ctx.mcpReq);
  try{
   assert.equal(await scope.context.reportProgress(1,2),scope.context.hasProgressToken);
   assert.equal(await scope.context.reportProgress(2),scope.context.hasProgressToken);
   return {content:[{type:'text',text:scope.context.hasProgressToken?'progress':'no-progress'}]};
  }finally{scope.close();}
 });
 return server;
}
for(const protocol of ['2026-07-28','2025-11-25'])test('actual '+protocol+' MCP progress callbacks', {timeout:10000},async()=>{
 const modern=protocol==='2026-07-28';
 const client=new Client({name:'progress-test',version:'1'},{versionNegotiation:{mode:modern?{pin:protocol}:'legacy'}});
 let close=async()=>{};
 try{
  if(modern){ const handler=createMcpHandler(factory,{legacy:'reject',logger:{}});close=()=>handler.close();
   await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'),{fetch:(input,init)=>handler.fetch(new Request(input,init))}));}
  else {const server=factory();close=()=>server.close();const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);}
  assert.equal(client.getNegotiatedProtocolVersion(),protocol);
  const steps=[];const result=await client.callTool({name:'count',arguments:{}},{onprogress:p=>steps.push(p)});
  assert.equal(result.content[0].text,'progress');assert.deepEqual(steps.map(p=>({progress:p.progress,total:p.total})),[{progress:1,total:2},{progress:2,total:2}]);assert.ok(steps.every(p=>p.message===undefined));
  const noToken=await client.callTool({name:'count',arguments:{}});assert.equal(noToken.content[0].text,'no-progress');
 }finally{await client.close();await close();}
});
for(const protocol of ['2026-07-28','2025-11-25'])test('actual '+protocol+' cancellation suppresses later progress',{timeout:5000},async()=>{
 const modern=protocol==='2026-07-28';const ac=new AbortController();
 let enter,finish;
 const entered=new Promise(r=>enter=r),finished=new Promise(r=>finish=r);
 const makeServer=()=>{
  const server=new McpServer({name:'cancel',version:'1'},{logger:{}});
  server.registerTool('hold',{inputSchema:z.object({})},async(_,ctx)=>{
   const scope=createProgressScope(ctx.mcpReq);
   try {
    enter();if(!scope.context.signal.aborted)await new Promise(r=>scope.context.signal.addEventListener('abort',r,{once:true}));
    finish({aborted:scope.context.signal.aborted,sent:await scope.context.reportProgress(1)});
    return {content:[{type:'text',text:'cancelled'}]};
   }finally{scope.close();}
  });return server;
 };
 const client=new Client({name:'cancel-test',version:'1'},{versionNegotiation:{mode:modern?{pin:protocol}:'legacy'}});
 let close=async()=>{};
 try{
  if(modern){const h=createMcpHandler(makeServer,{legacy:'reject',logger:{}});close=()=>h.close();await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'),{fetch:(input,init)=>h.fetch(new Request(input,init))}));}
  else {const s=makeServer();close=()=>s.close();const [a,b]=InMemoryTransport.createLinkedPair();await s.connect(a);await client.connect(b);}
  const progress=[];const pending=client.callTool({name:'hold',arguments:{}},{signal:ac.signal,onprogress:p=>progress.push(p)}).catch(e=>e);
  await entered;ac.abort();
  assert.ok(await pending instanceof Error);
  assert.deepEqual(await finished,{aborted:true,sent:false});assert.deepEqual(progress,[]);
 }finally{await client.close();await close();}
});
