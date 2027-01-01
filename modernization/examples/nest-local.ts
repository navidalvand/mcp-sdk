/** Minimal opt-in local demo. No public host, vendor, API key, or external IdP. */
import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { McpTool, McpResource, McpPrompt, McpModule, mcpRegistryToken, type McpRegistryHandle, serveLocalStdio, serveLocalHttp, type HandlerContext } from '../src/index.js';

const GreetInput = z.object({name:z.string().min(1).max(64)});
@Injectable()
class GreetingProvider {
    @McpTool({name:'greet',description:'Return a greeting using a validated name',inputSchema:GreetInput})
    greet(input:z.output<typeof GreetInput>,ctx:HandlerContext) {
        if(ctx.mcpReq.signal.aborted)throw new Error('Cancelled');
        return `Hello, ${input.name}!`;
    }
    @McpResource({name:'about',uri:'demo://info',mimeType:'text/plain'})
    about(uri:URL,_ctx:HandlerContext){return {contents:[{uri:uri.href,text:'PetaProc local demo',mimeType:'text/plain'}]};}
    @McpPrompt({name:'hello',argsSchema:GreetInput})
    hello(input:z.output<typeof GreetInput>,_ctx:HandlerContext){return {messages:[{role:'user' as const,content:{type:'text' as const,text:`Say hello to ${input.name}.`}}]};}
}
@Module({imports:[McpModule.register({label:'petaproc-demo',include:[GreetingProvider],version:'2.0.0-pre'})],providers:[GreetingProvider]})
class DemoModule{}
const app=await NestFactory.createApplicationContext(DemoModule,{logger:false});
const handle=app.get<McpRegistryHandle>(mcpRegistryToken('petaproc-demo'));
const factory=()=>handle.createServer();
if(process.argv.includes('--http')){
    const http=await serveLocalHttp(factory);
    process.stderr.write(`Local MCP endpoint: ${http.url.href}\n`);
    const stop=async()=>{await http.close();await app.close();};
    process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
}else{
    // stdout remains exclusively MCP protocol; Nest logging is disabled.
    const stdio=serveLocalStdio(factory);
    // serveStdio returns a handle, not a promise for the connection lifespan.
    // Keep Nest discovery alive until stdin ends or the owner requests shutdown.
    try{await new Promise<void>(resolve=>{
        const done=()=>{process.stdin.off('end',done);process.stdin.off('close',done);process.off('SIGINT',done);process.off('SIGTERM',done);resolve();};
        process.stdin.once('end',done);process.stdin.once('close',done);process.once('SIGINT',done);process.once('SIGTERM',done);
        if(process.stdin.readableEnded||process.stdin.destroyed)done();
    });}finally{await stdio.close();await app.close();}
}
