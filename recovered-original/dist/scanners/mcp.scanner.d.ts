import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { McpRegistry } from '../registries/mcp.registry';
import { McpServerOptions } from '../types/mcp.types';
export declare class McpScanner {
    private readonly discovery;
    private readonly metadataScanner;
    private readonly registry;
    private readonly opts;
    constructor(discovery: DiscoveryService, metadataScanner: MetadataScanner, registry: McpRegistry, opts: McpServerOptions);
    scanAndRegister(): void;
}
