import { Injectable, Module } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, NestFactory } from '@nestjs/core';
import {z} from 'zod';
import { McpTool, McpResource, McpPrompt, McpRegistry, createServer } from '../dist/index.js';
const decorate=(c,k,d)=>d(c.prototype,k,Object.getOwnPropertyDescriptor(c.prototype,k));
class Provider {
  echo(input){return `echo:${input.text}`;}
  item(uri,ctx){return {contents:[{uri:uri.href,text:`${ctx.mcpReq.method}:item`}]};}
  hello(input){return {messages:[{role:'user',content:{type:'text',text:`hello:${input.name}`}}]};}
}
Injectable()(Provider);
decorate(Provider,'echo',McpTool({name:'echo',inputSchema:z.object({text:z.string()})}));decorate(Provider,'item',McpResource({name:'item',uri:'test://item'}));decorate(Provider,'hello',McpPrompt({name:'hello',argsSchema:z.object({name:z.string()})}));
class App{};Module({imports:[DiscoveryModule],providers:[Provider]})(App);
export async function makeFixture(){const app=await NestFactory.createApplicationContext(App,{logger:false});const registry=McpRegistry.fromDiscovery('integrated',[Provider],app.get(DiscoveryService));return {factory:()=>createServer(registry,'2.0.0-pre'),close:()=>app.close()};}
