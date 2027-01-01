import {z} from 'zod';
import {McpTool,McpResource,McpResourceTemplate,McpPrompt,type HandlerContext} from '../src/decorators.js';
const input=z.object({n:z.number()});
const output=z.object({doubled:z.number()});
class Fixtures {
  @McpTool({name:'typed',inputSchema:input,outputSchema:output})
  typed(value:z.output<typeof input>) { return {structuredContent:{doubled:value.n*2}} }
  @McpTool({name:'plain',inputSchema:input})
  plain(value:z.output<typeof input>) { return String(value.n) }
  @McpResource({name:'static',uri:'test://item'})
  resource(uri:URL,_ctx:HandlerContext){return {contents:[{uri:uri.href,text:'item'}]}}
  @McpResourceTemplate({name:'templated',template:'test://item/{id}'})
  template(uri:URL,vars:{readonly id:string}){return {contents:[{uri:uri.href,text:vars.id}]}}
  @McpPrompt({name:'prompt',argsSchema:input})
  prompt(value:z.output<typeof input>){return {messages:[{role:'user' as const,content:{type:'text' as const,text:String(value.n)}}]}}
  // @ts-expect-error Wrong input type must fail decorator checking.
  @McpTool({name:'bad-input',inputSchema:input})
  wrongInput(value:{n:string}){return value.n}
  // @ts-expect-error Wrong output type must fail decorator checking.
  @McpTool({name:'bad-output',inputSchema:input,outputSchema:output})
  wrongOutput(){return {structuredContent:{doubled:'wrong'}}}
  // @ts-expect-error Template variable name must correspond to pattern.
  @McpResourceTemplate({name:'bad-template',template:'test://item/{id}'})
  wrongTemplate(uri:URL,vars:{different:string}){return {contents:[{uri:uri.href,text:vars.different}]}}
  // @ts-expect-error Prompt role must be valid.
  @McpPrompt({name:'bad-prompt',argsSchema:input})
  wrongPrompt(){return {messages:[{role:'system' as const,content:{type:'text' as const,text:'bad'}}]}}
}
void Fixtures;
