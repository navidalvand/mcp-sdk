import 'reflect-metadata';
import type { z } from 'zod';
import type { ProgressContext } from './progress.js';
import type { VerifiedPrincipal } from './authorization.js';
import type { CallToolResult, GetPromptResult, ReadResourceResult, ServerContext } from '@modelcontextprotocol/server';

export type HandlerContext = Readonly<{mcpReq:Readonly<Pick<ServerContext['mcpReq'],'id'|'method'|'signal'>>; progress:ProgressContext; principal?:VerifiedPrincipal}>;
type Common = { name: string; description?: string; title?: string };
export type ToolOptions<S extends z.ZodObject = z.ZodObject> = Common & { inputSchema: S };
export type PromptOptions<S extends z.ZodObject = z.ZodObject> = Common & { argsSchema: S };
export type ResourceOptions = Common & { uri: string; mimeType?: string };
export type Operation = { kind: 'tool'; options: ToolOptions } | { kind: 'prompt'; options: PromptOptions } | { kind: 'resource'; options: ResourceOptions };
const metadata = Symbol('petaproc.modern.operation');
type MaybePromise<T> = T | Promise<T>;
function mark(operation: Operation): MethodDecorator {
  return (_target, _key, descriptor) => {
    if (typeof descriptor?.value !== 'function') throw new TypeError('MCP decorator requires a method');
    if (Reflect.hasOwnMetadata(metadata, descriptor.value)) throw new Error('Duplicate MCP decorator');
    Reflect.defineMetadata(metadata, Object.freeze({ ...operation, options: Object.freeze({ ...operation.options }) }), descriptor.value);
  };
}
export function McpTool<S extends z.ZodObject>(options: ToolOptions<S>):
  (target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<(input: z.output<S>, context: HandlerContext) => MaybePromise<string | CallToolResult>>) => void {
  return mark({ kind: 'tool', options });
}
export function McpPrompt<S extends z.ZodObject>(options: PromptOptions<S>):
  (target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<(input: z.output<S>, context: HandlerContext) => MaybePromise<GetPromptResult>>) => void {
  return mark({ kind: 'prompt', options });
}
export function McpResource(options: ResourceOptions):
  (target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<(uri: URL, context: HandlerContext) => MaybePromise<ReadResourceResult>>) => void {
  return mark({kind:'resource', options});
}
export function operationOf(method: Function): Operation | undefined {
  return Reflect.getOwnMetadata(metadata, method) as Operation | undefined;
}
