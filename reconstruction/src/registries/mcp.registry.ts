// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Original package author: Joow; declared license: MIT. Not original source.

import { Injectable, Logger } from '@nestjs/common';
import type { PromptMeta, ResourceMeta, ToolMeta } from '../types/mcp.types';
import type { McpContext } from '../core/mcp.ctx';

export type ToolHandler = (input: any, ctx: McpContext) => Promise<any> | any;
export type ResourceHandler = (uri: URL, args: any, ctx: McpContext) => Promise<any> | any;
export type PromptHandler = (args: any, ctx: McpContext) => { messages: any[] };

type ToolDef = { meta: ToolMeta; handler: ToolHandler };
type ResDef = { meta: ResourceMeta; handler: ResourceHandler };
type PrDef = { meta: PromptMeta; handler: PromptHandler };

@Injectable()
export class McpRegistry {
  private readonly log = new Logger(McpRegistry.name);
  private tools = new Map<string, ToolDef>();
  private resources = new Map<string, ResDef>();
  private prompts = new Map<string, PrDef>();

  registerTool(def: ToolDef): void {
    if (this.tools.has(def.meta.name)) throw new Error(`Duplicate tool: ${def.meta.name}`);
    this.tools.set(def.meta.name, def);
  }
  registerResource(def: ResDef): void {
    if (this.resources.has(def.meta.name)) throw new Error(`Duplicate resource: ${def.meta.name}`);
    this.resources.set(def.meta.name, def);
  }
  registerPrompt(def: PrDef): void {
    if (this.prompts.has(def.meta.name)) throw new Error(`Duplicate prompt: ${def.meta.name}`);
    this.prompts.set(def.meta.name, def);
  }
  getTool(name: string): ToolDef {
    // v1.0.0 declared a non-optional return, but returns undefined if absent.
    // Preserve that published declaration and runtime behavior for recovery.
    return this.tools.get(name)!;
  }
  listTools(): ToolDef[] {
    return [...this.tools.values()];
  }
  listResources(): ResDef[] {
    return [...this.resources.values()];
  }
  listPrompts(): PrDef[] {
    return [...this.prompts.values()];
  }
  async callTool(name: string, input: any, bag?: Record<string, unknown>): Promise<any> {
    const def = this.getTool(name);
    if (!def) throw new Error(`Tool not found: ${name}`);
    return def.handler(input, { registry: this, bag });
  }
}
