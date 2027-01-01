import type { Request, Response } from 'express';
import { McpServerFactory } from '../factories/mcp.server-factory';
import { McpLoggerService } from '../logging/mcp-logger.service';
export declare class McpHttpGateway {
    private readonly factory;
    private readonly mcpLogger;
    private sessions;
    constructor(factory: McpServerFactory, mcpLogger: McpLoggerService);
    handlePost(req: Request, res: Response): Promise<void>;
    handleGetOrDelete(req: Request, res: Response): Promise<void>;
}
