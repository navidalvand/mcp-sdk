// New v2 transport adapter; not recovered v1 source.
import { createServer as createNodeServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMcpHandler, type McpServerFactory } from '@modelcontextprotocol/server';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';

type LocalHttpOptions = Readonly<{
    port?: number;
    maxRequestBodySize?: number;
    maxConcurrentRequests?: number;
}>;
const positiveLimit = (value: number, label: string) => {
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(label);
    return value;
};
/** Local development/test entry only. No auth or public network exposure. */
export async function serveLocalHttp(factory: McpServerFactory, options: LocalHttpOptions = {}) {
    const maxRequestBodySize = positiveLimit(options.maxRequestBodySize ?? 1024 * 1024, 'Invalid request size');
    const maxConcurrentRequests = positiveLimit(options.maxConcurrentRequests ?? 32, 'Invalid concurrency');
    const port = options.port ?? 0;
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
    const handler = createMcpHandler(factory, { legacy: 'reject', maxRequestBodySize, maxSubscriptions: maxConcurrentRequests, logger: {} });
    const adapter = toNodeHandler(handler, { maxRequestBodySize });
    const validateHost = localhostHostValidation();
    const validateOrigin = localhostOriginValidation();
    let active = 0;
    let closing = false;
    const server = createNodeServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
        if (!validateHost(req, res) || !validateOrigin(req, res)) return;
        if (req.url !== '/mcp') { res.writeHead(404).end(); return; }
        if (closing || active >= maxConcurrentRequests) { res.writeHead(503, { 'Retry-After': '1' }).end(); return; }
        active++;
        // Keep the slot until the asynchronous SDK adapter completes, not merely when
        // the peer disconnects. A provider that ignores abort can still consume a slot.
        void Promise.resolve(adapter(req, res)).catch(() => {
            if (!res.headersSent) res.writeHead(500).end();
            else res.destroy();
        }).finally(() => { active--; });
    });
    try {
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, '127.0.0.1', () => {
                server.removeListener('error', reject);
                resolve();
            });
        });
    } catch (error) {
        await handler.close();
        throw error;
    }
    const address = server.address() as AddressInfo;
    let closePromise: Promise<void> | undefined;
    return {
        url: new URL(`http://127.0.0.1:${address.port}/mcp`),
        close: () => closePromise ??= (async () => {
            closing = true;
            const stopped = new Promise<void>((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
            });
            try { await handler.close(); }
            finally {
                server.closeAllConnections();
                await stopped;
            }
        })(),
    };
}

/** Protocol stdout is exclusively owned by the SDK. Provider logs must use stderr. */
export function serveLocalStdio(factory: McpServerFactory, maxBufferSize = 1024 * 1024) {
    return serveStdio(factory, {
        legacy: 'reject',
        maxSubscriptions: 32,
        transport: new StdioServerTransport(process.stdin, process.stdout, {
            maxBufferSize: positiveLimit(maxBufferSize, 'Invalid stdio buffer size'),
        }),
    });
}
