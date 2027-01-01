import { McpServer, isSpecType, type ServerContext, type StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import type { McpRegistry } from './registry.js';
const safe = 'Operation failed';
/** Standard Schema facade: retain the schema's advertised JSON shape while never
 * forwarding custom validator messages, paths or exceptions to the protocol. */
function sanitizedSchema<I,O>(schema: StandardSchemaWithJSON<I,O>): StandardSchemaWithJSON<I,O> {
  const standard = schema['~standard'];
  return {
    '~standard': {
      version:1,
      vendor:'petaproc',
      jsonSchema: {
        input: options => standard.jsonSchema.input(options),
        output: options => standard.jsonSchema.output(options),
      },
      async validate(value,options) {
        try {
          const result = await standard.validate(value,options);
          if (!result.issues) return {value:result.value};
        } catch { /* same public contract for validator exceptions */ }
        return {issues:[{message:'Invalid input'}]};
      },
    },
  };
}

function context(ctx: ServerContext) { return Object.freeze({mcpReq:Object.freeze({id:ctx.mcpReq.id,method:ctx.mcpReq.method,signal:ctx.mcpReq.signal})}); }
export function createServer(registry: McpRegistry, version: string): McpServer {
  const server = new McpServer({name:registry.name,version},{maxToolInputElements:1000,logger:{}});
  for (const entry of registry.entries) {
    const {operation} = entry;
    if (operation.kind === 'tool') {
      const {name,inputSchema,title,description}=operation.options;
      server.registerTool(name,{inputSchema:sanitizedSchema(inputSchema),title,description},async (args,ctx) => {
        try {
          const result = await entry.invoke(args,context(ctx));
          if (typeof result === 'string') return {content:[{type:'text',text:result}]};
          if (!isSpecType.CallToolResult(result) || !Array.isArray(result.content)) throw new Error(safe);
          return {content:result.content,...(result.isError === undefined ? {} : {isError:result.isError}),...(result.structuredContent === undefined ? {} : {structuredContent:result.structuredContent})};
        } catch { return {isError:true,content:[{type:'text',text:safe}]}; }
      });
    } else if (operation.kind === 'resource') {
      const {name,uri,title,description,mimeType}=operation.options;
      server.registerResource(name,uri,{title,description,mimeType},async (uri,ctx) => {
        try {
          const result = await entry.invoke(uri,context(ctx));
          if (!isSpecType.ReadResourceResult(result)) throw new Error(safe);
          return {contents:result.contents};
        } catch { throw new Error(safe); }
      });
    } else {
      const {name,argsSchema,title,description}=operation.options;
      server.registerPrompt(name,{argsSchema:sanitizedSchema(argsSchema),title,description},async (args,ctx) => {
        try {
          const result = await entry.invoke(args,context(ctx));
          if (!isSpecType.GetPromptResult(result)) throw new Error(safe);
          return {messages:result.messages,...(result.description === undefined ? {} : {description:result.description})};
        } catch { throw new Error(safe); }
      });
    }
  }
  return server;
}
