/** Modern local Nest registration. No controllers, listeners, or implicit legacy routes. */
import { Module, type DynamicModule, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService } from '@nestjs/core';
import type { McpServer } from '@modelcontextprotocol/server';
import { McpRegistry, type ProviderClass } from './registry.js';
import { createServer, type ServerControls } from './factory.js';

export type McpModuleOptions = Readonly<{
    label:string;
    include: readonly ProviderClass[];
    version?:string;
}>;
const validLabel = (label:string) => typeof label==='string' && /^[a-zA-Z0-9._-]{1,128}$/.test(label);
export function mcpRegistryToken(label:string):string {
    if(!validLabel(label))throw new Error('Invalid registry label');
    return 'petaproc.mcp.registry:'+label;
}

/** Inject by mcpRegistryToken(label). Available only after application bootstrap;
 * each createServer call returns a fresh protocol server, owned by its caller. */
export class McpRegistryHandle implements OnApplicationBootstrap, OnModuleDestroy {
    #registry?:McpRegistry;
    #closed=false;
    constructor(private readonly options:Readonly<Required<McpModuleOptions>>,private readonly discovery:DiscoveryService){}
    get label():string {return this.options.label;}
    get version():string {return this.options.version;}
    get registry():McpRegistry {
        if(this.#closed || !this.#registry)throw new Error('MCP registry unavailable');
        return this.#registry;
    }
    createServer(controls?:ServerControls):McpServer {
        return createServer(this.registry,this.version,controls);
    }
    onApplicationBootstrap():void {
        if(this.#closed || this.#registry)throw new Error('Invalid MCP registry lifecycle');
        const duplicateCheck=this.discovery.getProviders().filter(wrapper=>wrapper.token===mcpRegistryToken(this.label));
        if(duplicateCheck.length!==1 || duplicateCheck[0].instance!==this)throw new Error('Duplicate MCP registry label');
        this.#registry=McpRegistry.fromDiscovery(this.label,this.options.include,this.discovery);
    }
    onModuleDestroy():void {
        this.#closed=true;
        this.#registry=undefined;
    }
}

@Module({})
export class McpModule {
    /** Explicit selection is mandatory (an empty list exposes no capabilities).
     * Unlike the v1 register() API, no HTTP route or transport is installed.
     * Registrations are non-global; import the dynamic module to inject its handle.
     * Call handle.createServer() after Nest bootstrap and bind a transport explicitly. */
    static register(options:McpModuleOptions):DynamicModule {
        const token=mcpRegistryToken(options.label);
        const version=options.version??'2.0.0-pre';
        if(typeof version!=='string'|| !version.trim()||version.length>128||/[\u0000-\u001f\u007f]/.test(version))
            throw new Error('Invalid MCP registry version');
        if(!Array.isArray(options.include)||options.include.some(provider=>typeof provider!=='function'))
            throw new Error('Explicit MCP provider selection required');
        if(new Set(options.include).size!==options.include.length)throw new Error('Duplicate provider selection');
        const snapshot=Object.freeze({label:options.label,version,include:Object.freeze([...options.include])});
        return {
            module:McpModule,
            imports:[DiscoveryModule],
            providers:[{
                provide:token,
                inject:[DiscoveryService],
                useFactory:(discovery:DiscoveryService)=>new McpRegistryHandle(snapshot,discovery),
            }],
            exports:[token],
        };
    }
}
