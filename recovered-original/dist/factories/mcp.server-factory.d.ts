import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpRegistry } from '../registries/mcp.registry';
import { McpLoggerService } from '../logging/mcp-logger.service';
import { McpServerOptions } from '../types/mcp.types';
export declare class McpServerFactory {
    private readonly registry;
    private readonly mcpLogger;
    private readonly opts;
    private readonly log;
    constructor(registry: McpRegistry, mcpLogger: McpLoggerService, opts: McpServerOptions);
    create(): McpServer;
}
