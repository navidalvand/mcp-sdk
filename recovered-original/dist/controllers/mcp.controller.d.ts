import type { Request, Response } from 'express';
import { McpHttpGateway } from '../gateways/mcp.http-gateway';
export declare class McpController {
    private readonly gateway;
    constructor(gateway: McpHttpGateway);
    post(req: Request, res: Response): Promise<void>;
    get(req: Request, res: Response): Promise<void>;
    del(req: Request, res: Response): Promise<void>;
}
