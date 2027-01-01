import type { PromptMeta, ResourceMeta, ToolMeta } from '../types/mcp.types';
import type { McpContext } from '../core/mcp.ctx';
export type ToolHandler = (input: any, ctx: McpContext) => Promise<any> | any;
export type ResourceHandler = (uri: URL, args: any, ctx: McpContext) => Promise<any> | any;
export type PromptHandler = (args: any, ctx: McpContext) => {
    messages: any[];
};
type ToolDef = {
    meta: ToolMeta;
    handler: ToolHandler;
};
type ResDef = {
    meta: ResourceMeta;
    handler: ResourceHandler;
};
type PrDef = {
    meta: PromptMeta;
    handler: PromptHandler;
};
export declare class McpRegistry {
    private readonly log;
    private tools;
    private resources;
    private prompts;
    registerTool(def: ToolDef): void;
    registerResource(def: ResDef): void;
    registerPrompt(def: PrDef): void;
    getTool(name: string): ToolDef;
    listTools(): ToolDef[];
    listResources(): ResDef[];
    listPrompts(): PrDef[];
    callTool(name: string, input: any, bag?: Record<string, unknown>): Promise<any>;
}
export {};
