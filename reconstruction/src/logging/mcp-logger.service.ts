// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 artifact; original author: Joow.
// Preserves historical logging semantics for compatibility; not a modern security design.
import { Injectable, Logger } from '@nestjs/common';
import type { McpExecCtx } from '../core/mcp.ctx';

type OpKind = 'tool' | 'resource' | 'prompt';
type Json = Record<string, unknown>;

// The published runtime accepts sessionId even though the public context type omitted it.
type RuntimeContext = McpExecCtx & { sessionId?: string };

function redact(value: unknown, depth = 3): unknown {
    const SENSITIVE = [
        'authorization',
        'apiKey',
        'apikey',
        'token',
        'password',
        'secret',
        'cookie',
    ];
    const MAX_LEN = 1000;
    const trunc = (s: string) => s.length > MAX_LEN ? s.slice(0, MAX_LEN) + '…' : s;
    const walk = (v: unknown, d: number): unknown => {
        if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
        if (typeof v === 'string') return trunc(v);
        if (Array.isArray(v)) return d <= 0 ? '[…]' : v.map((x) => walk(x, d - 1));
        if (typeof v === 'object') {
            if (d <= 0) return '{…}';
            const out: Json = {};
            for (const [k, val] of Object.entries(v)) {
                if (SENSITIVE.includes(k.toLowerCase())) out[k] = '***';
                else out[k] = walk(val, d - 1);
            }
            return out;
        }
        return String(v);
    };
    try {
        return walk(value, depth);
    } catch {
        return '[unserializable]';
    }
}

function nowNs(): bigint {
    return typeof process.hrtime === 'function'
        ? process.hrtime.bigint()
        : BigInt(Date.now()) * 1000000n;
}

function durMs(startNs: bigint): number {
    return Number(nowNs() - startNs) / 1000000;
}

@Injectable()
export class McpLoggerService {
    private readonly log = new Logger('MCP');

    sessionInit(sessionId: string, info?: Json): void {
        this.log.log(JSON.stringify({ evt: 'session_init', sessionId, ...info }));
    }

    sessionClose(sessionId: string, info?: Json): void {
        this.log.log(JSON.stringify({ evt: 'session_close', sessionId, ...info }));
    }

    transportRequest(method: string, path: string, sessionId?: string, info?: Json): void {
        this.log.debug(JSON.stringify({ evt: 'transport_request', method, path, sessionId, ...info }));
    }

    transportError(where: string, err: unknown, sessionId?: string, info?: Json): void {
        const message = err instanceof Error ? err.message : String(err);
        const stack = err instanceof Error ? err.stack : undefined;
        this.log.error(JSON.stringify({ evt: 'transport_error', where, sessionId, message, stack, ...info }));
    }

    rpcError(code: number | string, message: string, sessionId?: string, info?: Json): void {
        this.log.error(JSON.stringify({ evt: 'rpc_error', code, message, sessionId, ...info }));
    }

    begin(kind: OpKind, name: string, payload?: unknown, exec?: McpExecCtx): {
        ok: (extra?: Json) => void;
        err: (err: unknown, extra?: Json) => void;
    } {
        const start = nowNs();
        const requestId = exec?.requestId;
        const sessionId = (exec as RuntimeContext | undefined)?.sessionId ??
            exec?.headers?.['mcp-session-id'];
        this.log.debug(JSON.stringify({ evt: 'op_start', kind, name, sessionId, requestId, payload: redact(payload) }));
        return {
            ok: (extra) => {
                this.log.log(JSON.stringify({
                    evt: 'op_ok', kind, name, sessionId, requestId, durMs: durMs(start), ...extra,
                }));
            },
            err: (err, extra) => {
                const message = err instanceof Error ? err.message : String(err);
                const stack = err instanceof Error ? err.stack : undefined;
                this.log.error(JSON.stringify({
                    evt: 'op_err', kind, name, sessionId, requestId, durMs: durMs(start), message, stack, ...extra,
                }));
            },
        };
    }

    toolStart(name: string, input?: unknown, exec?: McpExecCtx) {
        return this.begin('tool', name, input, exec);
    }

    resourceStart(name: string, args?: unknown, exec?: McpExecCtx) {
        return this.begin('resource', name, args, exec);
    }

    promptStart(name: string, args?: unknown, exec?: McpExecCtx) {
        return this.begin('prompt', name, args, exec);
    }

    toolReturnedError(name: string, mcpError: { meta?: Json; content?: any[] }, exec?: McpExecCtx): void {
        const requestId = exec?.requestId;
        const sessionId = (exec as RuntimeContext | undefined)?.sessionId ??
            exec?.headers?.['mcp-session-id'];
        const code = mcpError?.meta && typeof mcpError.meta['code'] === 'string'
            ? mcpError.meta['code']
            : 'UNKNOWN';
        this.log.error(JSON.stringify({
            evt: 'tool_returned_error', name, sessionId, requestId, code,
            meta: redact(mcpError?.meta ?? {}),
            preview: redact(mcpError?.content?.[0] ?? {}),
        }));
    }
}
