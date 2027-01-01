// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 artifact; original author: Joow.
import { Inject, Injectable } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { McpRegistry } from '../registries/mcp.registry';
import { McpMetadataKeys } from '../decorators/mcp.decorators';
import { MCP_OPTIONS, McpServerOptions, PromptMeta, ResourceMeta, ToolMeta } from '../types/mcp.types';

@Injectable()
export class McpScanner {
    constructor(
        private readonly discovery: DiscoveryService,
        private readonly metadataScanner: MetadataScanner,
        private readonly registry: McpRegistry,
        @Inject(MCP_OPTIONS) private readonly opts: McpServerOptions,
    ) {}

    scanAndRegister(): void {
        const includes = new Set(this.opts.include ?? []);
        const wrappers = this.discovery
            .getProviders()
            .filter((w) => w.metatype && w.instance)
            .filter((w) => includes.size === 0 || includes.has(w.metatype!));

        for (const w of wrappers) {
            const proto = Object.getPrototypeOf(w.instance);
            this.metadataScanner.scanFromPrototype(w.instance, proto, (key) => {
                const tMeta = Reflect.getMetadata(McpMetadataKeys.TOOL_KEY, proto, key) as ToolMeta | undefined;
                if (tMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerTool({ meta: tMeta, handler: bound });
                }

                const rMeta = Reflect.getMetadata(McpMetadataKeys.RESOURCE_KEY, proto, key) as ResourceMeta | undefined;
                if (rMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerResource({ meta: rMeta, handler: bound });
                }

                const pMeta = Reflect.getMetadata(McpMetadataKeys.PROMPT_KEY, proto, key) as PromptMeta | undefined;
                if (pMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerPrompt({ meta: pMeta, handler: bound });
                }
            });
        }
    }
}
