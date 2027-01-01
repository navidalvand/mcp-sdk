import type { McpExecCtx } from '../core/mcp.ctx';
type OpKind = 'tool' | 'resource' | 'prompt';
type Json = Record<string, unknown>;
export declare class McpLoggerService {
    private readonly log;
    sessionInit(sessionId: string, info?: Json): void;
    sessionClose(sessionId: string, info?: Json): void;
    transportRequest(method: string, path: string, sessionId?: string, info?: Json): void;
    transportError(where: string, err: unknown, sessionId?: string, info?: Json): void;
    rpcError(code: number | string, message: string, sessionId?: string, info?: Json): void;
    begin(kind: OpKind, name: string, payload?: unknown, exec?: McpExecCtx): {
        ok: (extra?: Json) => void;
        err: (err: unknown, extra?: Json) => void;
    };
    toolStart(name: string, input?: unknown, exec?: McpExecCtx): {
        ok: (extra?: Json) => void;
        err: (err: unknown, extra?: Json) => void;
    };
    resourceStart(name: string, args?: unknown, exec?: McpExecCtx): {
        ok: (extra?: Json) => void;
        err: (err: unknown, extra?: Json) => void;
    };
    promptStart(name: string, args?: unknown, exec?: McpExecCtx): {
        ok: (extra?: Json) => void;
        err: (err: unknown, extra?: Json) => void;
    };
    toolReturnedError(name: string, mcpError: {
        meta?: Json;
        content?: any[];
    }, exec?: McpExecCtx): void;
}
export {};
