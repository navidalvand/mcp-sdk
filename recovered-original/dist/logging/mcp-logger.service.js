"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpLoggerService = void 0;
const common_1 = require("@nestjs/common");
function redact(value, depth = 3) {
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
    const trunc = (s) => s.length > MAX_LEN ? s.slice(0, MAX_LEN) + '…' : s;
    const walk = (v, d) => {
        if (v == null || typeof v === 'number' || typeof v === 'boolean')
            return v;
        if (typeof v === 'string')
            return trunc(v);
        if (Array.isArray(v))
            return d <= 0 ? '[…]' : v.map((x) => walk(x, d - 1));
        if (typeof v === 'object') {
            if (d <= 0)
                return '{…}';
            const out = {};
            for (const [k, val] of Object.entries(v)) {
                if (SENSITIVE.includes(k.toLowerCase()))
                    out[k] = '***';
                else
                    out[k] = walk(val, d - 1);
            }
            return out;
        }
        return String(v);
    };
    try {
        return walk(value, depth);
    }
    catch {
        return '[unserializable]';
    }
}
function nowNs() {
    return typeof process.hrtime === 'function'
        ? process.hrtime.bigint()
        : BigInt(Date.now()) * 1000000n;
}
function durMs(startNs) {
    const end = nowNs();
    return Number(end - startNs) / 1000000;
}
let McpLoggerService = class McpLoggerService {
    constructor() {
        this.log = new common_1.Logger('MCP');
    }
    sessionInit(sessionId, info) {
        this.log.log(JSON.stringify({ evt: 'session_init', sessionId, ...info }));
    }
    sessionClose(sessionId, info) {
        this.log.log(JSON.stringify({ evt: 'session_close', sessionId, ...info }));
    }
    transportRequest(method, path, sessionId, info) {
        this.log.debug(JSON.stringify({
            evt: 'transport_request',
            method,
            path,
            sessionId,
            ...info,
        }));
    }
    transportError(where, err, sessionId, info) {
        const message = err instanceof Error ? err.message : String(err);
        const stack = err instanceof Error ? err.stack : undefined;
        this.log.error(JSON.stringify({
            evt: 'transport_error',
            where,
            sessionId,
            message,
            stack,
            ...info,
        }));
    }
    rpcError(code, message, sessionId, info) {
        this.log.error(JSON.stringify({ evt: 'rpc_error', code, message, sessionId, ...info }));
    }
    begin(kind, name, payload, exec) {
        const start = nowNs();
        const requestId = exec?.requestId;
        const sessionId = exec?.sessionId ??
            exec?.headers?.['mcp-session-id'];
        this.log.debug(JSON.stringify({
            evt: 'op_start',
            kind,
            name,
            sessionId,
            requestId,
            payload: redact(payload),
        }));
        return {
            ok: (extra) => {
                this.log.log(JSON.stringify({
                    evt: 'op_ok',
                    kind,
                    name,
                    sessionId,
                    requestId,
                    durMs: durMs(start),
                    ...extra,
                }));
            },
            err: (err, extra) => {
                const message = err instanceof Error ? err.message : String(err);
                const stack = err instanceof Error ? err.stack : undefined;
                this.log.error(JSON.stringify({
                    evt: 'op_err',
                    kind,
                    name,
                    sessionId,
                    requestId,
                    durMs: durMs(start),
                    message,
                    stack,
                    ...extra,
                }));
            },
        };
    }
    toolStart(name, input, exec) {
        return this.begin('tool', name, input, exec);
    }
    resourceStart(name, args, exec) {
        return this.begin('resource', name, args, exec);
    }
    promptStart(name, args, exec) {
        return this.begin('prompt', name, args, exec);
    }
    toolReturnedError(name, mcpError, exec) {
        const requestId = exec?.requestId;
        const sessionId = exec?.sessionId ??
            exec?.headers?.['mcp-session-id'];
        const code = mcpError?.meta && typeof mcpError.meta['code'] === 'string'
            ? mcpError.meta['code']
            : 'UNKNOWN';
        this.log.error(JSON.stringify({
            evt: 'tool_returned_error',
            name,
            sessionId,
            requestId,
            code,
            meta: redact(mcpError?.meta ?? {}),
            preview: redact(mcpError?.content?.[0] ?? {}),
        }));
    }
};
exports.McpLoggerService = McpLoggerService;
exports.McpLoggerService = McpLoggerService = __decorate([
    (0, common_1.Injectable)()
], McpLoggerService);
//# sourceMappingURL=mcp-logger.service.js.map