import { DynamicModule, OnModuleInit } from '@nestjs/common';
import { McpServerOptions } from '../types/mcp.types';
import { McpScanner } from '../scanners/mcp.scanner';
export declare class McpModule implements OnModuleInit {
    private readonly scanner;
    constructor(scanner: McpScanner);
    static register(opts: McpServerOptions): DynamicModule;
    onModuleInit(): void;
}
