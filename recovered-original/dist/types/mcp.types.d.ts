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
export declare const MCP_OPTIONS: unique symbol;
