import type { IncomingHttpHeaders } from 'http';
import type { McpRegistry } from '../registries/mcp.registry';
export type McpExecCtx = {
    requestId?: string;
    headers?: IncomingHttpHeaders;
    notify?: (method: string, params?: any) => Promise<void>;
    progress?: (progress: number, total?: number, message?: string) => Promise<void>;
};
export type McpContext = {
    registry: McpRegistry;
    exec?: McpExecCtx;
    bag?: Record<string, unknown>;
};
export declare namespace Mcp {
    type TextPart = {
        type: 'text';
        text: string;
    };
    type Content = TextPart;
    type ToolSuccess = {
        content: Content[];
    };
    type ToolError = {
        isError: true;
        content: TextPart[];
        meta?: Record<string, unknown>;
    };
    type ResourceContent = {
        uri: string;
        text?: string;
        mimeType?: string;
    } | {
        uri: string;
        base64?: string;
        mimeType: string;
    };
    type ResourceSuccess = {
        contents: ResourceContent[];
    };
    type PromptSuccess = {
        messages: any[];
    };
    function text(text: string): ToolSuccess;
    function markdown(md: string): ToolSuccess;
    function json(obj: unknown, pretty?: boolean): ToolSuccess;
    function kv(pairs: Record<string, unknown>): ToolSuccess;
    function empty(): ToolSuccess;
    const resource: {
        text(uri: string, text: string, mimeType?: string): ResourceSuccess;
        json(uri: string, obj: unknown): ResourceSuccess;
        binaryBase64(uri: string, base64: string, mimeType: string): ResourceSuccess;
    };
    const prompt: {
        of(messages: any[]): PromptSuccess;
    };
    function error(code: string, message: string, meta?: Record<string, unknown>): ToolError;
    const errors: {
        invalidArg(message: string): ToolError;
        notFound(message?: string): ToolError;
        unauthorized(message?: string): ToolError;
        conflict(message?: string): ToolError;
        tooManyRequests(message?: string, retryAfterMs?: number): ToolError;
        transient(message?: string, retryAfterMs?: number): ToolError;
        fromException(e: unknown): ToolError;
    };
    function notify(ctx: McpContext | undefined, method: string, params?: any): Promise<void>;
    function report(ctx: McpContext | undefined, progress: number, total?: number, message?: string): Promise<void>;
    function makeCtx(registry: McpRegistry, sdkCtx?: any, bag?: Record<string, unknown>): McpContext;
}
