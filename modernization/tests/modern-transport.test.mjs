import {request} from 'node:http';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { serveLocalHttp } from '../dist-transport/transports.js';
import { fixtureFactory } from './transport-fixture.mjs';

test('actual loopback MCP modern HTTP client, guards, size limit, shutdown', async () => {
    const handle = await serveLocalHttp(fixtureFactory, {maxRequestBodySize:2048});
    const client = new Client({name:'transport-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
    try {
        await client.connect(new StreamableHTTPClientTransport(handle.url));
        assert.deepEqual((await client.listTools()).tools.map(t=>t.name), ['echo']);
        assert.deepEqual((await client.callTool({name:'echo',arguments:{text:'local'}})).content,[{type:'text',text:'local'}]);
        assert.equal((await fetch(new URL('/nope',handle.url))).status,404);
        assert.equal(await new Promise((resolve,reject)=>{const req=request(handle.url,{headers:{Host:'example.com'}},res=>{res.resume();resolve(res.statusCode)});req.on('error',reject);req.end()}),403);
        assert.equal((await fetch(handle.url,{headers:{Origin:'https://remote.example'}})).status,403);
        assert.equal((await fetch(handle.url,{method:'POST',headers:{'Content-Type':'application/json'},body:'x'.repeat(2049)})).status,413);
    } finally { await client.close(); await handle.close(); await handle.close(); }
    await assert.rejects(fetch(handle.url));
});
test('actual stdio child MCP modern client; protocol stdout parsed by SDK', async () => {
    const transport = new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./transport-stdio-child.mjs',import.meta.url))],stderr:'pipe'});
    const client = new Client({name:'stdio-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
    try {
        await client.connect(transport);
        assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['echo']);
        assert.deepEqual((await client.callTool({name:'echo',arguments:{text:'stdio'}})).content,[{type:'text',text:'stdio'}]);
    } finally { await client.close(); }
    assert.equal(transport.pid,null);
});
test('invalid resource configuration fails closed',async()=>{
    await assert.rejects(serveLocalHttp(fixtureFactory,{maxConcurrentRequests:0}), /Invalid concurrency/);
    await assert.rejects(serveLocalHttp(fixtureFactory,{maxRequestBodySize:-1}), /Invalid request size/);
});
test('bounded in-flight HTTP admission and legacy rejection', {timeout: 5000}, async () => {
    const {McpServer}=await import('@modelcontextprotocol/server');
    const {z}=await import('zod');
    let started, release;
    const began = new Promise(r=>started=r);
    const gate = new Promise(r=>release=r);
    const handle=await serveLocalHttp(()=>{
        const server=new McpServer({name:'gated',version:'1'},{logger:{}});
        server.registerTool('hold',{inputSchema:z.object({})},async()=>{started();await gate;return {content:[{type:'text',text:'done'}]}});
        return server;
    },{maxConcurrentRequests:1});
    const client=new Client({name:'bound-test',version:'1'},{versionNegotiation:{mode:{pin:'2026-07-28'}}});
    const legacy=new Client({name:'legacy',version:'1'});
    let pending;
    try {
        await assert.rejects(legacy.connect(new StreamableHTTPClientTransport(handle.url)),/Unsupported protocol version/);
        await client.connect(new StreamableHTTPClientTransport(handle.url));
        pending=client.callTool({name:'hold',arguments:{}});
        await began;
        const overflow=await fetch(handle.url);
        assert.equal(overflow.status,503);
        assert.equal(overflow.headers.get('retry-after'),'1');
        release();
        assert.deepEqual((await pending).content,[{type:'text',text:'done'}]);
    } finally {release();await pending?.catch(()=>{});await client.close();await legacy.close();await handle.close()}
});
