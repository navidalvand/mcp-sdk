// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Original package author: Joow; declared license: MIT. Not original source.

export type ToolMeta = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: any;
};
export type ResourceMeta = {
  name: string;
  title?: string;
  description?: string;
  uri: string;
  mimeType?: string;
} | {
  name: string;
  title?: string;
  description?: string;
  template: string;
  mimeType?: string;
  complete?: Record<string, (value: string, ctx?: any) => string[]>;
};
export type PromptMeta = {
  name: string;
  title?: string;
  description?: string;
  argsSchema?: any;
};
export type McpModuleOptions = {
  basePath?: string;
  enableCorsHint?: boolean;
};
export type McpServerOptions = {
  label: string;
  version?: string;
  basePath?: string;
  include?: Function[];
  enableCorsHint?: boolean;
};
export const MCP_OPTIONS = Symbol('MCP_OPTIONS');
