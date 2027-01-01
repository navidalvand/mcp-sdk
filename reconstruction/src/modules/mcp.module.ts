// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 artifact; original author: Joow.
import { DynamicModule, Module, OnModuleInit } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, MetadataScanner, RouterModule } from '@nestjs/core';
import { MCP_OPTIONS, McpServerOptions } from '../types/mcp.types';
import { McpRegistry } from '../registries/mcp.registry';
import { McpScanner } from '../scanners/mcp.scanner';
import { McpServerFactory } from '../factories/mcp.server-factory';
import { McpHttpGateway } from '../gateways/mcp.http-gateway';
import { McpController } from '../controllers/mcp.controller';
import { McpLoggerService } from '../logging/mcp-logger.service';

@Module({})
export class McpModule implements OnModuleInit {
    constructor(private readonly scanner: McpScanner) {}

    static register(opts: McpServerOptions): DynamicModule {
        const base = `/${(opts.basePath ?? 'mcp').replace(/^\/|\/$/g, '')}`;
        return {
            module: McpModule,
            imports: [
                DiscoveryModule,
                RouterModule.register([{ path: base, module: McpModule }]),
            ],
            controllers: [McpController],
            providers: [
                { provide: MCP_OPTIONS, useValue: opts },
                McpRegistry,
                McpScanner,
                McpServerFactory,
                McpLoggerService,
                McpHttpGateway,
                DiscoveryService,
                MetadataScanner,
            ],
            exports: [McpRegistry, McpLoggerService],
        };
    }

    onModuleInit(): void {
        this.scanner.scanAndRegister();
    }
}
