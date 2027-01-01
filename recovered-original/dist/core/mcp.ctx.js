"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Mcp = void 0;
var Mcp;
(function (Mcp) {
    function text(text) {
        return { content: [{ type: 'text', text }] };
    }
    Mcp.text = text;
    function markdown(md) {
        return text(md);
    }
    Mcp.markdown = markdown;
    function json(obj, pretty = false) {
        return text(JSON.stringify(obj, null, pretty ? 2 : 0));
    }
    Mcp.json = json;
    function kv(pairs) {
        const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${String(v)}`);
        return text(lines.join('\n'));
    }
    Mcp.kv = kv;
    function empty() {
        return { content: [{ type: 'text', text: '' }] };
    }
    Mcp.empty = empty;
    Mcp.resource = {
        text(uri, text, mimeType) {
            return { contents: [{ uri, text, mimeType }] };
        },
        json(uri, obj) {
            return {
                contents: [
                    { uri, text: JSON.stringify(obj), mimeType: 'application/json' },
                ],
            };
        },
        binaryBase64(uri, base64, mimeType) {
            return { contents: [{ uri, base64, mimeType }] };
        },
    };
    Mcp.prompt = {
        of(messages) {
            return { messages };
        },
    };
    function error(code, message, meta = {}) {
        return {
            isError: true,
            content: [{ type: 'text', text: `${code}: ${message}` }],
            meta: { code, ...meta },
        };
    }
    Mcp.error = error;
    Mcp.errors = {
        invalidArg(message) {
            return error('INVALID_ARGUMENT', message, { retryable: false });
        },
        notFound(message = 'Not found') {
            return error('NOT_FOUND', message, { retryable: false });
        },
        unauthorized(message = 'Unauthorized') {
            return error('UNAUTHORIZED', message, { retryable: false });
        },
        conflict(message = 'Conflict') {
            return error('CONFLICT', message, { retryable: false });
        },
        tooManyRequests(message = 'Rate limited', retryAfterMs = 1000) {
            return error('TOO_MANY_REQUESTS', message, {
                retryable: true,
                retry_after_ms: retryAfterMs,
            });
        },
        transient(message = 'Transient upstream error', retryAfterMs = 1200) {
            return error('TRANSIENT_UPSTREAM', message, {
                retryable: true,
                retry_after_ms: retryAfterMs,
            });
        },
        fromException(e) {
            const msg = e instanceof Error ? e.message : String(e);
            return error('INTERNAL', msg, { retryable: false });
        },
    };
    async function notify(ctx, method, params) {
        if (ctx?.exec?.notify)
            await ctx.exec.notify(method, params);
    }
    Mcp.notify = notify;
    async function report(ctx, progress, total = 100, message) {
        if (ctx?.exec?.progress)
            await ctx.exec.progress(progress, total, message);
    }
    Mcp.report = report;
    function makeCtx(registry, sdkCtx, bag) {
        const exec = sdkCtx
            ? {
                requestId: sdkCtx?.requestId,
                headers: sdkCtx?.headers,
                notify: sdkCtx?.notify?.bind?.(sdkCtx),
                progress: sdkCtx?.progress?.bind?.(sdkCtx),
            }
            : undefined;
        return { registry, exec, bag };
    }
    Mcp.makeCtx = makeCtx;
})(Mcp || (exports.Mcp = Mcp = {}));
//# sourceMappingURL=mcp.ctx.js.map