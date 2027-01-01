import 'reflect-metadata';
import type { z } from 'zod';
import type { ProgressContext } from './progress.js';
import type { VerifiedPrincipal } from './authorization.js';
import type { CallToolResult, GetPromptResult, ReadResourceResult, ServerContext, ToolResultFor } from '@modelcontextprotocol/server';

export type HandlerContext = Readonly<{mcpReq:Readonly<Pick<ServerContext['mcpReq'],'id'|'method'|'signal'>>; progress:ProgressContext; principal?:VerifiedPrincipal}>;
type Common = { name: string; description?: string; title?: string };
export type ToolOptions<S extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> = Common & { inputSchema: S; outputSchema?: O };
export type PromptOptions<S extends z.ZodObject = z.ZodObject> = Common & { argsSchema: S };
export type ResourceOptions = Common & { uri: string; mimeType?: string };
export type ResourceTemplateOptions<T extends string = string> = Common & { template: T; mimeType?: string };
type TemplateVariable<T extends string> = T extends `${string}{${infer V}}` ? V : string;
export type Operation = { kind: 'tool'; options: ToolOptions } | { kind: 'prompt'; options: PromptOptions } | { kind: 'resource'; options: ResourceOptions | ResourceTemplateOptions };
const metadata = Symbol('petaproc.modern.operation');
type MaybePromise<T> = T | Promise<T>;
function mark(operation: Operation): MethodDecorator {
  return (_target, _key, descriptor) => {
    if (typeof descriptor?.value !== 'function') throw new TypeError('MCP decorator requires a method');
    if (Reflect.hasOwnMetadata(metadata, descriptor.value)) throw new Error('Duplicate MCP decorator');
    Reflect.defineMetadata(metadata, Object.freeze({ ...operation, options: Object.freeze({ ...operation.options }) }), descriptor.value);
  };
}
export function McpTool<S extends z.ZodObject,O extends z.ZodObject>(options: ToolOptions<S,O> & {outputSchema:O}):
  <F extends (input: z.output<S>, context: HandlerContext) => MaybePromise<ToolResultFor<O>>>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<F>) => void;
export function McpTool<S extends z.ZodObject>(options: ToolOptions<S> & {outputSchema?:undefined}):
  <F extends (input: z.output<S>, context: HandlerContext) => MaybePromise<string | CallToolResult>>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<F>) => void;
export function McpTool(options: ToolOptions): MethodDecorator {
  return mark({ kind: 'tool', options });
}
export function McpPrompt<S extends z.ZodObject>(options: PromptOptions<S>):
  <F extends (input: z.output<S>, context: HandlerContext) => MaybePromise<GetPromptResult>>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<F>) => void {
  return mark({ kind: 'prompt', options });
}
export function McpResource(options: ResourceOptions):
  <F extends (uri: URL, context: HandlerContext) => MaybePromise<ReadResourceResult>>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<F>) => void {
  return mark({kind:'resource', options});
}
export function McpResourceTemplate<T extends string>(options: ResourceTemplateOptions<T>):
  <F extends (uri: URL, variables: Readonly<Record<TemplateVariable<T>,string>>, context: HandlerContext) => MaybePromise<ReadResourceResult>>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<F>) => void {
  return mark({kind:'resource',options});
}
export function operationOf(method: Function): Operation | undefined {
  return Reflect.getOwnMetadata(metadata, method) as Operation | undefined;
}
