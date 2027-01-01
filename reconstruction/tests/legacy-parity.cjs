// Private recovery qualification, synthetic fixtures only. Same tests for original and reconstructed entrypoint.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const lib = require(path.resolve(process.env.MCP_TEST_ENTRY));
const {Mcp, McpRegistry, McpTool, McpResource, McpPrompt, McpMetadataKeys, McpServerFactory, McpLoggerService} = lib;
const {z} = require('zod');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {InMemoryTransport} = require('@modelcontextprotocol/sdk/inMemory.js');

test('export surface and original result helpers', () => {
  assert.deepEqual(Object.keys(lib).sort(), ['MCP_OPTIONS','Mcp','McpController','McpHttpGateway','McpLoggerService','McpMetadataKeys','McpModule','McpPrompt','McpRegistry','McpResource','McpScanner','McpServerFactory','McpTool'].sort());
  assert.deepEqual(Mcp.text('hello'), {content:[{type:'text',text:'hello'}]});
  assert.deepEqual(Mcp.json({a:1}),Mcp.text('{"a":1}'));
  assert.deepEqual(Mcp.kv({a:1,b:false}),Mcp.text('a: 1\nb: false'));
  assert.deepEqual(Mcp.errors.tooManyRequests(), {isError:true,content:[{type:'text',text:'TOO_MANY_REQUESTS: Rate limited'}],meta:{code:'TOO_MANY_REQUESTS',retryable:true,retry_after_ms:1000}});
  assert.deepEqual(Mcp.resource.json('test://item',{a:1}),{contents:[{uri:'test://item',text:'{"a":1}',mimeType:'application/json'}]});
});
test('decorators attach exact metadata on methods', () => {
  class Service { tool(){} resource(){} prompt(){} }
  const t={name:'echo'}, r={name:'item',uri:'test://item'}, p={name:'hello'};
  McpTool(t)(Service.prototype,'tool'); McpResource(r)(Service.prototype,'resource'); McpPrompt(p)(Service.prototype,'prompt');
  assert.equal(Reflect.getMetadata(McpMetadataKeys.TOOL_KEY,Service.prototype,'tool'),t);
  assert.equal(Reflect.getMetadata(McpMetadataKeys.RESOURCE_KEY,Service.prototype,'resource'),r);
  assert.equal(Reflect.getMetadata(McpMetadataKeys.PROMPT_KEY,Service.prototype,'prompt'),p);
});
test('registry rejects duplicate definitions, calls exact handler and passes context', async () => {
  const reg=new McpRegistry();const d={meta:{name:'echo'},handler:(input,ctx)=>[input,ctx.bag,ctx.registry===reg]};reg.registerTool(d);
  assert.throws(()=>reg.registerTool(d),/Duplicate tool/);
  assert.equal(reg.getTool('missing'),undefined); await assert.rejects(reg.callTool('missing',{}),/Tool not found/);
  assert.deepEqual(await reg.callTool('echo',{a:1},{b:2}),[{a:1},{b:2},true]);
  const r={meta:{name:'item',uri:'test://item'},handler:()=>Mcp.resource.text('test://item','hello')};reg.registerResource(r);assert.throws(()=>reg.registerResource(r),/Duplicate resource/);
  const p={meta:{name:'hello'},handler:()=>Mcp.prompt.of([])};reg.registerPrompt(p);assert.throws(()=>reg.registerPrompt(p),/Duplicate prompt/);
});
test('SDK client/server actual in-memory protocol tools/resources/prompts and invalid input', async () => {
  const reg=new McpRegistry();reg.registerTool({meta:{name:'echo',inputSchema:{text:z.string()}},handler:input=>Mcp.text(input.text)});
  reg.registerResource({meta:{name:'item',uri:'test://item',mimeType:'text/plain'},handler:(uri)=>Mcp.resource.text(uri.toString(),'hello','text/plain')});
  reg.registerPrompt({meta:{name:'hello',argsSchema:{name:z.string()}},handler:args=>Mcp.prompt.of([{role:'user',content:{type:'text',text:`Hello ${args.name}`}}])});
  const server=new McpServerFactory(reg,new McpLoggerService(),{label:'recovery-test'}).create();
  const client=new Client({name:'recovery-client',version:'1.0.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();try {await server.connect(a);await client.connect(b);
    assert.equal((await client.listTools()).tools[0].name,'echo');
    const result=await client.callTool({name:'echo',arguments:{text:'hi'}});assert.deepEqual(result.content,[{type:'text',text:'hi'}]);
    let invalid;try {invalid=await client.callTool({name:'echo',arguments:{text:123}})} catch(e){invalid=e};assert.ok(invalid.isError===true||invalid instanceof Error);
    assert.equal((await client.listResources()).resources[0].uri,'test://item');assert.equal((await client.readResource({uri:'test://item'})).contents[0].text,'hello');
    assert.equal((await client.listPrompts()).prompts[0].name,'hello');assert.equal((await client.getPrompt({name:'hello',arguments:{name:'Navid'}})).messages[0].content.text,'Hello Navid');
  } finally {await client.close();await server.close()}
});

test('Nest provider discovery and MCP Streamable HTTP over loopback', {timeout: 10000}, async () => {
  const {NestFactory}=require('@nestjs/core');
  const {Module,Injectable}=require('@nestjs/common');
  const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
  class Service { echo(input) { return Mcp.text(input.value); } }
  Injectable()(Service);McpTool({name:'nest_echo',inputSchema:{value:z.string()}})(Service.prototype,'echo');
  class AppModule{};Module({imports:[lib.McpModule.register({label:'local-recovery',basePath:'mcp',include:[Service]})],providers:[Service]})(AppModule);
  const app=await NestFactory.create(AppModule,{logger:false});
  const client=new Client({name:'http-recovery-client',version:'1.0.0'});
  let transport;
  try {await app.listen(0,'127.0.0.1'); const port=app.getHttpServer().address().port;
    transport=new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const invalid=await fetch(`http://127.0.0.1:${port}/mcp`,{method:'DELETE'});assert.equal(invalid.status,400);
    await client.connect(transport);
    assert.equal((await client.listTools()).tools[0].name,'nest_echo');assert.deepEqual((await client.callTool({name:'nest_echo',arguments:{value:'local'}})).content,[{type:'text',text:'local'}]);
    assert.ok(transport.sessionId);await transport.terminateSession();
  } finally {await client.close();await app.close()}
});
