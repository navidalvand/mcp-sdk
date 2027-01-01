import {test} from 'node:test';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/client';import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
test('documented decorated Nest example is a real modern stdio server',{timeout:10000},async()=>{
 const t=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist-example/examples/nest-local.js',import.meta.url))],stderr:'pipe'});
 const c=new Client({name:'example-check',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
 try{await c.connect(t);assert.equal((await c.listTools()).tools[0].name,'greet');assert.deepEqual((await c.callTool({name:'greet',arguments:{name:'Navid'}})).content,[{type:'text',text:'Hello, Navid!'}]);assert.equal((await c.readResource({uri:'demo://info'})).contents[0].text,'PetaProc local demo');assert.equal((await c.getPrompt({name:'hello',arguments:{name:'Navid'}})).messages[0].content.text,'Say hello to Navid.');}finally{await c.close();}assert.equal(t.pid,null);
});
