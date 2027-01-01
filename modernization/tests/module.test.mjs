import 'reflect-metadata';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Inject,Injectable,Module,Scope} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {z} from 'zod';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {createMcpHandler} from '@modelcontextprotocol/server';
import {McpTool} from '../dist/decorators.js';
import {McpModule,McpRegistryHandle,mcpRegistryToken} from '../dist/module.js';
const decorate=(c,k,d)=>d(c.prototype,k,Object.getOwnPropertyDescriptor(c.prototype,k));
class First {
  value(){return 'first'}
  hidden(){return 'private-to-first'}
}
Injectable()(First);
decorate(First,'value',McpTool({name:'one',inputSchema:z.object({})}));
decorate(First,'hidden',McpTool({name:'hidden',inputSchema:z.object({})}));
class Second {
  value(){return 'second'}
}
Injectable()(Second);decorate(Second,'value',McpTool({name:'two',inputSchema:z.object({})}));
class Unselected { value(){return 'never advertised'} }
Injectable()(Unselected);decorate(Unselected,'value',McpTool({name:'unselected',inputSchema:z.object({})}));
class Consumer{
  constructor(handle){this.handle=handle;this.beforeBootstrap=false}
  onModuleInit(){assert.throws(()=>this.handle.registry,/unavailable/);assert.throws(()=>this.handle.createServer(),/unavailable/);this.beforeBootstrap=true}
}
Injectable()(Consumer);Inject(mcpRegistryToken('first'))(Consumer,undefined,0);
function moduleOf(metadata){class M{};Module(metadata)(M);return M}
function boot(metadata){return NestFactory.createApplicationContext(moduleOf(metadata),{logger:false,abortOnError:false})}
async function inspectClient(handle,expected){
 const handler=createMcpHandler(()=>handle.createServer(),{legacy:'reject'});
 const client=new Client({name:'module-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'),{fetch:(input,init)=>handler.fetch(new Request(input,init))}));
  assert.equal(client.getNegotiatedProtocolVersion(),'2026-07-28');
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),expected);
  const own=await client.callTool({name:expected.includes('one')?'one':'two',arguments:{}});assert.equal(own.content[0].text,handle.label);
  const foreign=await client.callTool({name:handle.label==='first'?'two':'one',arguments:{}}).catch(e=>e);assert.ok(foreign instanceof Error||foreign.isError===true);
 }finally{await client.close();await handler.close()}
}
test('real Nest modules expose distinct named injection tokens, boot and protocol capabilities',{timeout:10000},async()=>{
 const input=[First];
 const firstModule=McpModule.register({label:'first',version:'2.0.0',include:input});
 input.push(Second); // caller mutation must not affect registration
 const secondModule=McpModule.register({label:'second',include:[Second]});
 assert.equal(firstModule.global,undefined);assert.equal(firstModule.controllers,undefined);
 const a=moduleOf({imports:[firstModule],providers:[First,Consumer],exports:[Consumer]});
 const b=moduleOf({imports:[secondModule],providers:[Second,Unselected]});
 const app=await boot({imports:[a,b]});
 let handle,second;
 try{
  const c=app.get(Consumer);
  handle=c.handle;second=app.get(mcpRegistryToken('second'));
  assert.ok(c.beforeBootstrap);assert.ok(handle instanceof McpRegistryHandle);assert.equal(handle.version,'2.0.0');
  assert.equal(handle,app.get(mcpRegistryToken('first')));
  assert.notEqual(handle,second);assert.notEqual(handle.createServer(),handle.createServer());
  await inspectClient(handle,['hidden','one']);await inspectClient(second,['two']);
 }finally{await app.close()}
 assert.throws(()=>handle.registry,/unavailable/);assert.throws(()=>second.createServer(),/unavailable/);
});
test('explicit empty registration is valid and advertises no capabilities',async()=>{
 const app=await boot({imports:[McpModule.register({label:'empty',include:[]})],providers:[First]});
 try{assert.deepEqual(app.get(mcpRegistryToken('empty')).registry.entries,[])}finally{await app.close()}
});
test('invalid inputs and duplicate provider lists rejected at registration',()=>{
 for(const bad of [{label:'.. bad',include:[]},{label:'x',version:'\n',include:[]},{label:'x'},{label:'x',include:[First,First]}])
   assert.throws(()=>McpModule.register(bad));
});
test('missing provider, scoped provider and duplicate registry names fail bootstrap',async()=>{
 await assert.rejects(boot({imports:[McpModule.register({label:'missing',include:[First]})]}),/unique singleton/);
 class Scoped {}
 Injectable({scope:Scope.REQUEST})(Scoped);
 await assert.rejects(boot({imports:[McpModule.register({label:'scoped',include:[Scoped]})],providers:[Scoped]}),/unique singleton/);
 await assert.rejects(boot({imports:[McpModule.register({label:'same',include:[First]}),McpModule.register({label:'same',include:[Second]})],providers:[First,Second]}),/Duplicate MCP registry label/);
 await assert.rejects(boot({imports:[McpModule.register({label:'same',include:[First]}),McpModule.register({label:'same',include:[First]})],providers:[First]}),/Duplicate MCP registry label/);
});
test('named registration is not global; ambiguous provider classes are rejected',async()=>{
 class WrongConsumer {constructor(handle){this.handle=handle}}
 Injectable()(WrongConsumer);Inject(mcpRegistryToken('not-global'))(WrongConsumer,undefined,0);
 const owner=moduleOf({imports:[McpModule.register({label:'not-global',include:[First]})],providers:[First]});
 const unrelated=moduleOf({providers:[WrongConsumer]});
 await assert.rejects(boot({imports:[owner,unrelated]}));
 const dupA=moduleOf({providers:[First]});const dupB=moduleOf({providers:[First]});
 await assert.rejects(boot({imports:[dupA,dupB,McpModule.register({label:'duplicate-provider',include:[First]})]}),/unique singleton/);
});
