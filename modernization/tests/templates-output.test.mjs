import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {InMemoryTransport,createMcpHandler} from '@modelcontextprotocol/server';
import {z} from 'zod';
import {McpTool,McpResource,McpResourceTemplate,McpRegistry,composeRegistries,createServer,ExecutionLimiter} from '../dist/index.js';
const decorate=(c,k,d)=>d(c.prototype,k,Object.getOwnPropertyDescriptor(c.prototype,k));
const registry=(name,...providers)=>new McpRegistry(name,providers,providers.map(metatype=>({metatype,instance:new metatype()})));
class A {
  get(uri,vars,ctx){return {contents:[{uri:uri.href,text:vars.id+':'+ctx.mcpReq.method}]}}
  output({n}){return {structuredContent:{n}}}
  bad(){return {structuredContent:{n:-1}}}
  extra(){return {structuredContent:{n:2,debug:'PRIVATE_TOKEN'}}}
}
decorate(A,'get',McpResourceTemplate({name:'items',template:'test://items/records/{id}'}));
const outputSchema=z.object({n:z.number().refine(n=>n>0,{message:'PRIVATE_TOKEN'})});
decorate(A,'output',McpTool({name:'output',inputSchema:z.object({n:z.number()}),outputSchema}));
decorate(A,'bad',McpTool({name:'bad',inputSchema:z.object({}),outputSchema}));
decorate(A,'extra',McpTool({name:'extra',inputSchema:z.object({}),outputSchema}));
class Static {read(uri){return {contents:[{uri:uri.href,text:'static'}]}}}
decorate(Static,'read',McpResource({name:'static',uri:'test://items/records/fixed'}));
class Ambiguous {read(uri){return {contents:[{uri:uri.href,text:'ambiguous'}]}}}
decorate(Ambiguous,'read',McpResourceTemplate({name:'ambiguous',template:'test://items/records/{other}'}));
class Invalid {read(uri){return {contents:[{uri:uri.href,text:'invalid'}]}}}
decorate(Invalid,'read',McpResourceTemplate({name:'invalid',template:'test://items/{id}/suffix'}));
class Credentials {read(uri){return {contents:[{uri:uri.href,text:'invalid'}]}}}
decorate(Credentials,'read',McpResource({name:'credential',uri:'https://synthetic:secret@example.invalid/item'}));
test('resource userinfo is prohibited in registries, structural composition, and factory',()=>{
 assert.throws(()=>registry('credential',Credentials),/userinfo/);
 const forged={name:'forged',entries:[{operation:{kind:'resource',options:{name:'credential',uri:'https://synthetic:secret@example.invalid/item'}},invoke(){}}]};
 assert.throws(()=>composeRegistries('composite',[{registry:forged,include:['resource:credential']}]),/userinfo/);
 assert.throws(()=>createServer(forged,'2.0.0'),/userinfo/);
});
test('single canonical trailing segment restriction and no ambiguous overlaps',()=>{
 assert.throws(()=>registry('both',A,Static),/Overlapping/);
 assert.throws(()=>registry('both',Static,A),/Overlapping/);
 assert.throws(()=>registry('both',A,Ambiguous),/Overlapping/);
 assert.throws(()=>registry('invalid',Invalid),/Unsupported/);
 const a=registry('a',A),b=registry('b',Static),c=registry('c',Ambiguous);
 assert.throws(()=>composeRegistries('ab',[{registry:a,include:['resource:items']},{registry:b,include:['resource:static']}]),/Overlapping/);
 assert.throws(()=>composeRegistries('ac',[{registry:a,include:['resource:items']},{registry:c,include:['resource:ambiguous']}]),/Overlapping/);
});
for (const mode of ['modern','legacy']) test('typed outputs and static-safe templates in '+mode,{timeout:10000},async()=>{
 const observations=[];
 const controls={limiter:new ExecutionLimiter({maxConcurrent:2,timeoutMs:1000,shutdownMs:100,maxBytes:65536,maxNodes:2048,maxDepth:32}),observability:{start(kind){return {finish(outcome){observations.push([kind,outcome])}}}}};
 const reg=registry('a',A);
 const version=mode==='modern'?'2026-07-28':'2025-11-25';
 const client=new Client({name:'test',version:'1'},{versionNegotiation:{mode:mode==='modern'?{pin:version}:'legacy'}});
 let close=async()=>{};
 try{
  if(mode==='modern'){
    const handler=createMcpHandler(()=>createServer(reg,'2.0.0',controls),{legacy:'reject'});
    close=()=>handler.close();
    await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'),{fetch:(input,init)=>handler.fetch(new Request(input,init))}));
  }else{
    const server=createServer(reg,'2.0.0',controls);close=()=>server.close();const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
  }
  assert.equal(client.getNegotiatedProtocolVersion(),version);
  const templates=await client.listResourceTemplates();assert.equal(templates.resourceTemplates[0].uriTemplate,'test://items/records/{id}');
  const resource=await client.readResource({uri:'test://items/records/abc123'});assert.equal(resource.contents[0].text,'abc123:resources/read');
  for(const uri of ['test://items/records/a%2Fb','test://items/records/a/b','test://items/records/a?x=1'])await assert.rejects(client.readResource({uri}));
  const output=(await client.listTools()).tools.find(t=>t.name==='output');assert.equal(output.outputSchema.properties.n.type,'number');
  const result=await client.callTool({name:'output',arguments:{n:3}});assert.deepEqual(result.structuredContent,{n:3});assert.equal(result.content[0].text,'{"n":3}');
  for(const name of ['bad','extra']){const result=await client.callTool({name,arguments:{}});assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_TOKEN/)}
  assert.equal(observations.filter(([k,v])=>k==='tool'&&v==='success').length,1);assert.equal(observations.filter(([k,v])=>k==='tool'&&v==='error').length,2);
  assert.equal(observations.filter(([k,v])=>k==='resource'&&v==='success').length,1);
 }finally{await client.close();await close();await controls.limiter.shutdown();}
});
