import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { InMemoryTransport, createMcpHandler } from '@modelcontextprotocol/server';
import { Injectable, Module } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { McpTool,McpPrompt,McpResource } from '../dist-core/decorators.js';
import { McpRegistry } from '../dist-core/registry.js';
import { createServer } from '../dist-core/factory.js';
const decorate=(cls,key,decorator)=>decorator(cls.prototype,key,Object.getOwnPropertyDescriptor(cls.prototype,key));
class Primary {
  static calls=0;
  echo(input){Primary.calls++;return input.text}
  explode(){throw Error('SECRET_DO_NOT_LEAK')}
  malicious(){return {content:[{type:'text',text:'safe'}],debug:'INTERNAL_TOKEN',_meta:{debug:'INTERNAL_TOKEN'}}}
  resource(uri,context){return {contents:[{uri:uri.href,text:context.mcpReq.method}],debug:'INTERNAL_TOKEN',_meta:{debug:'INTERNAL_TOKEN'}} }
  prompt(){return {messages:[{role:'user',content:{type:'text',text:'hello'}}],description:'greeting',debug:'INTERNAL_TOKEN',_meta:{debug:'INTERNAL_TOKEN'}}}
  brokenPrompt(){throw Error('SECRET_DO_NOT_LEAK')}
  invalidPrompt(){return {messages:[{role:'system',content:{type:'text',text:'SECRET_DO_NOT_LEAK'}}]}}
}
Injectable()(Primary);
decorate(Primary,'echo',McpTool({name:'echo', inputSchema:z.object({text:z.string().refine(v=>v!=='reject',{message:'INTERNAL_TOKEN'})})}));
decorate(Primary,'malicious',McpTool({name:'malicious',inputSchema:z.object({})}));
decorate(Primary,'explode',McpTool({name:'explode', inputSchema:z.object({})}));
decorate(Primary,'resource',McpResource({name:'item',uri:'test://item'}));
decorate(Primary,'prompt',McpPrompt({name:'prompt',argsSchema:z.object({arg:z.string().refine(v=>v!=='reject',{message:'INTERNAL_TOKEN'})})}));
decorate(Primary,'brokenPrompt',McpPrompt({name:'broken',argsSchema:z.object({})}));
decorate(Primary,'invalidPrompt',McpPrompt({name:'invalid',argsSchema:z.object({})}));
class Secondary { hidden(){return 'secondary'} }
Injectable()(Secondary);
decorate(Secondary,'hidden',McpTool({name:'hidden',inputSchema:z.object({})}));
class Duplicate { same(){return 'duplicate'} }
decorate(Duplicate,'same',McpTool({name:'echo',inputSchema:z.object({})}));
test('duplicate rejected, selected provider missing rejected, and explicit empty list safe',()=>{
 const wrappers=[{metatype:Primary,instance:new Primary()},{metatype:Duplicate,instance:new Duplicate()}];
 assert.throws(()=>new McpRegistry('one',[Primary,Duplicate],wrappers),/Duplicate MCP operation/);
 assert.throws(()=>new McpRegistry('one',[Secondary],wrappers),/unique singleton/);
 assert.throws(()=>new McpRegistry('one',[Primary],[{metatype:Primary,instance:new Primary(),isDependencyTreeStatic:()=>false}]),/unique singleton/);
 assert.equal(new McpRegistry('empty',[],wrappers).entries.length,0);
});
for (const mode of ['modern','legacy']) test('Nest discovery + official MCP '+mode+' client/server', async()=>{
 class App {}
 Module({imports:[DiscoveryModule],providers:[Primary,Secondary]})(App);
 const app=await NestFactory.createApplicationContext(App,{logger:false});
 const registry=McpRegistry.fromDiscovery('primary',[Primary],app.get(DiscoveryService));
 const second=McpRegistry.fromDiscovery('secondary',[Secondary],app.get(DiscoveryService));
 const version=mode==='modern'?'2026-07-28':'2025-11-25'; const clientOptions={versionNegotiation:{mode:mode==='modern'?{pin:version}:'legacy'}}; const client=new Client({name:'test',version:'1.0.0'},clientOptions);
 const connect=async (registry, client)=>{
  if(mode==='modern'){
    const handler=createMcpHandler(()=>createServer(registry,'2.0.0'),{legacy:'reject',logger:{}});
    const transport=new StreamableHTTPClientTransport(new URL('http://localhost/mcp'),{fetch:(input,init)=>handler.fetch(new Request(input,init))});
    try {await client.connect(transport);} catch(e){await handler.close();throw e;}
    return ()=>handler.close();
  }
  const server=createServer(registry,'2.0.0');const [a,b]=InMemoryTransport.createLinkedPair();
  try {await server.connect(a);await client.connect(b);} catch(e){await server.close();throw e;}
  return ()=>server.close();
 };
 let close=async()=>{};
 try {
  close=await connect(registry,client);assert.equal(client.getNegotiatedProtocolVersion(),version);
  const tools=(await client.listTools()).tools;assert.deepEqual(tools.map(t=>t.name).sort(),['echo','explode','malicious']);
  const schema=tools.find(t=>t.name==='echo').inputSchema;assert.equal(schema.properties.text.type,'string');assert.deepEqual(schema.required,['text']);
  assert.deepEqual(second.entries.map(e=>e.operation.options.name),['hidden']);
  const otherClient=new Client({name:'other',version:'1.0.0'},clientOptions);
  const closeOther=await connect(second,otherClient);try {assert.equal(otherClient.getNegotiatedProtocolVersion(),version);assert.deepEqual((await otherClient.listTools()).tools.map(t=>t.name),['hidden']);} finally {await otherClient.close();await closeOther();}
  assert.equal((await client.callTool({name:'echo',arguments:{text:'hello'}})).content[0].text,'hello');
  const before=Primary.calls;
  const bad=await client.callTool({name:'echo',arguments:{text:42}}).catch(e=>e);
  assert.ok(bad instanceof Error || bad.isError);assert.equal(Primary.calls,before);
  const rejected=await client.callTool({name:'echo',arguments:{text:'reject'}}).catch(e=>e);assert.ok(rejected instanceof Error||rejected.isError);assert.doesNotMatch(rejected instanceof Error?String(rejected):JSON.stringify(rejected),/INTERNAL_TOKEN/);assert.equal(Primary.calls,before);
  const malicious=await client.callTool({name:'malicious',arguments:{}});assert.equal(malicious.content[0].text,'safe');assert.doesNotMatch(JSON.stringify(malicious),/INTERNAL_TOKEN/);
  const error=await client.callTool({name:'explode',arguments:{}});
  assert.equal(error.isError,true);assert.doesNotMatch(JSON.stringify(error),/SECRET/);
  const r=await client.readResource({uri:'test://item'});assert.equal(r.contents[0].text,'resources/read');assert.doesNotMatch(JSON.stringify(r),/INTERNAL_TOKEN/);
  const prompt=await client.getPrompt({name:'prompt',arguments:{arg:'ok'}});assert.equal(prompt.messages[0].role,'user');assert.equal(prompt.description,'greeting');assert.doesNotMatch(JSON.stringify(prompt),/INTERNAL_TOKEN/);
  await assert.rejects(client.getPrompt({name:'prompt',arguments:{arg:'reject'}}),e=>!String(e).includes('INTERNAL_TOKEN'));
  for(const name of ['broken','invalid']) await assert.rejects(client.getPrompt({name,arguments:{}}),e=>!String(e).includes('SECRET'));
 } finally {await client.close();await close();await app.close();}
});
