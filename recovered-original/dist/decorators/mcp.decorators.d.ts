import 'reflect-metadata';
import type { ToolMeta, ResourceMeta, PromptMeta } from '../types/mcp.types';
declare const TOOL_KEY: unique symbol;
declare const RESOURCE_KEY: unique symbol;
declare const PROMPT_KEY: unique symbol;
export declare function McpTool(meta: ToolMeta): (target: object, key: string | symbol) => void;
export declare function McpResource(meta: ResourceMeta): (target: object, key: string | symbol) => void;
export declare function McpPrompt(meta: PromptMeta): (target: object, key: string | symbol) => void;
export declare const McpMetadataKeys: {
    readonly TOOL_KEY: typeof TOOL_KEY;
    readonly RESOURCE_KEY: typeof RESOURCE_KEY;
    readonly PROMPT_KEY: typeof PROMPT_KEY;
};
export {};
