// Explicit compatibility adapter for the official v2 stateless HTTP fallback.
// Not a replacement for protected-handler: callers must enforce auth, route,
// admission, and request-origin checks before handing a request to this handler.
import { createMcpHandler, type McpHttpHandler, type McpServerFactory } from '@modelcontextprotocol/server';

export type LegacyCompatibilityOptions = Readonly<{
    allowLegacyStateless?: boolean;
    maxRequestBodySize?: number;
    maxSubscriptions?: number;
}>;

/**
 * Explicit 2025 stateless opt-in; modern 2026 HTTP remains the default.
 * No MCP session IDs, session restoration, or legacy GET/DELETE lifecycle.
 */
export function createLegacyCompatibilityHandler(
    factory: McpServerFactory,
    options: LegacyCompatibilityOptions = {},
): McpHttpHandler {
    const maxRequestBodySize = options.maxRequestBodySize ?? 1024 * 1024;
    const maxSubscriptions = options.maxSubscriptions ?? 32;
    if (!Number.isSafeInteger(maxRequestBodySize) || maxRequestBodySize < 1 ||
        !Number.isSafeInteger(maxSubscriptions) || maxSubscriptions < 1 ||
        (options.allowLegacyStateless !== undefined && typeof options.allowLegacyStateless !== 'boolean')) {
        throw new RangeError('Invalid compatibility options');
    }
    return createMcpHandler(factory, {
        legacy: options.allowLegacyStateless === true ? 'stateless' : 'reject',
        maxRequestBodySize,
        maxSubscriptions,
        logger: {},
    });
}
