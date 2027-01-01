// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Original package author: Joow; declared license: MIT. Not original source.

import 'reflect-metadata';
import type { ToolMeta, ResourceMeta, PromptMeta } from '../types/mcp.types';

const TOOL_KEY = Symbol('MCP_TOOL');
const RESOURCE_KEY = Symbol('MCP_RESOURCE');
const PROMPT_KEY = Symbol('MCP_PROMPT');

export function McpTool(meta: ToolMeta): (target: object, key: string | symbol) => void {
  return (target, key) => {
    Reflect.defineMetadata(TOOL_KEY, meta, target, key);
  };
}
export function McpResource(meta: ResourceMeta): (target: object, key: string | symbol) => void {
  return (target, key) => {
    Reflect.defineMetadata(RESOURCE_KEY, meta, target, key);
  };
}
export function McpPrompt(meta: PromptMeta): (target: object, key: string | symbol) => void {
  return (target, key) => {
    Reflect.defineMetadata(PROMPT_KEY, meta, target, key);
  };
}

export const McpMetadataKeys = { TOOL_KEY, RESOURCE_KEY, PROMPT_KEY } as const;
