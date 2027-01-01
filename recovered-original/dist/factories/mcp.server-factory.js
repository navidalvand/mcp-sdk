"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var McpServerFactory_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpServerFactory = void 0;
const common_1 = require("@nestjs/common");
const zod_1 = require("zod");
const mcp_js_1 = require("@modelcontextprotocol/sdk/server/mcp.js");
const mcp_registry_1 = require("../registries/mcp.registry");
const mcp_ctx_1 = require("../core/mcp.ctx");
const mcp_logger_service_1 = require("../logging/mcp-logger.service");
const mcp_types_1 = require("../types/mcp.types");
let McpServerFactory = McpServerFactory_1 = class McpServerFactory {
    constructor(registry, mcpLogger, opts) {
        this.registry = registry;
        this.mcpLogger = mcpLogger;
        this.opts = opts;
        this.log = new common_1.Logger(McpServerFactory_1.name);
    }
    create() {
        const server = new mcp_js_1.McpServer({
            name: this.opts.label ?? process.env.MCP_SERVER_LABEL ?? 'nest-mcp',
            version: this.opts.version ?? '1.0.0',
        });
        for (const { meta, handler } of this.registry.listTools()) {
            const inputSchema = toRawShape(meta.inputSchema);
            server.registerTool(meta.name, { title: meta.title, description: meta.description, inputSchema: inputSchema }, async (input, sdkCtx) => {
                const ctx = mcp_ctx_1.Mcp.makeCtx(this.registry, sdkCtx);
                const span = this.mcpLogger.toolStart(meta.name, input, ctx.exec);
                try {
                    const res = await handler(input, ctx);
                    if (res && res.isError === true) {
                        this.mcpLogger.toolReturnedError(meta.name, res, ctx.exec);
                    }
                    else {
                        span.ok();
                    }
                    return normalizeToolResult(res);
                }
                catch (e) {
                    span.err(e);
                    return mcp_ctx_1.Mcp.errors.fromException(e);
                }
            });
        }
        for (const { meta, handler } of this.registry.listResources()) {
            const common = {
                title: meta.title,
                description: meta.description,
                mimeType: 'mimeType' in meta ? meta.mimeType : undefined,
            };
            if ('uri' in meta) {
                server.registerResource(meta.name, meta.uri, common, async (uri, _args, sdkCtx) => {
                    const ctx = mcp_ctx_1.Mcp.makeCtx(this.registry, sdkCtx);
                    const span = this.mcpLogger.resourceStart(meta.name, { uri }, ctx.exec);
                    try {
                        const out = await handler(new URL(uri), {}, ctx);
                        span.ok();
                        return normalizeResourceResult(out);
                    }
                    catch (e) {
                        span.err(e, { uri });
                        throw new Error(e instanceof Error ? e.message : String(e));
                    }
                });
            }
            else {
                const tpl = new mcp_js_1.ResourceTemplate(meta.template, {
                    list: undefined,
                    complete: meta.complete,
                });
                server.registerResource(meta.name, tpl, common, async (uri, args, sdkCtx) => {
                    const ctx = mcp_ctx_1.Mcp.makeCtx(this.registry, sdkCtx);
                    const span = this.mcpLogger.resourceStart(meta.name, { uri: String(uri), args }, ctx.exec);
                    try {
                        const out = await handler(uri, args, ctx);
                        span.ok();
                        return normalizeResourceResult(out);
                    }
                    catch (e) {
                        span.err(e, { uri: String(uri) });
                        throw new Error(e instanceof Error ? e.message : String(e));
                    }
                });
            }
        }
        for (const { meta, handler } of this.registry.listPrompts()) {
            const argsSchema = meta.argsSchema
                ? Object.fromEntries(Object.entries(meta.argsSchema).map(([k, v]) => [
                    k,
                    v instanceof zod_1.z.ZodType ? v : zod_1.z.string(),
                ]))
                : {};
            server.registerPrompt(meta.name, { title: meta.title, description: meta.description, argsSchema: argsSchema }, (args, sdkCtx) => {
                const ctx = mcp_ctx_1.Mcp.makeCtx(this.registry, sdkCtx);
                const span = this.mcpLogger.promptStart(meta.name, args, ctx.exec);
                try {
                    const out = handler(args, ctx);
                    span.ok();
                    return out;
                }
                catch (e) {
                    span.err(e);
                    return mcp_ctx_1.Mcp.prompt.of([
                        {
                            role: 'system',
                            content: { type: 'text', text: 'Prompt failed: INTERNAL' },
                        },
                    ]);
                }
            });
        }
        return server;
    }
};
exports.McpServerFactory = McpServerFactory;
exports.McpServerFactory = McpServerFactory = McpServerFactory_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(2, (0, common_1.Inject)(mcp_types_1.MCP_OPTIONS)),
    __metadata("design:paramtypes", [mcp_registry_1.McpRegistry,
        mcp_logger_service_1.McpLoggerService, Object])
], McpServerFactory);
function normalizeToolResult(result) {
    if (typeof result === 'string')
        return { content: [{ type: 'text', text: result }] };
    return result ?? { content: [{ type: 'text', text: '' }] };
}
function normalizeResourceResult(result) {
    return result;
}
function toRawShape(schema) {
    if (!schema)
        return undefined;
    if (isZodRawShape(schema))
        return schema;
    if (schema instanceof zod_1.ZodObject) {
        return schema.shape;
    }
    return { input: schema };
}
function isZodRawShape(value) {
    if (!value || typeof value !== 'object' || '_def' in value)
        return false;
    const vals = Object.values(value);
    return (vals.length > 0 &&
        vals.every((v) => v && typeof v === 'object' && '_def' in v));
}
//# sourceMappingURL=mcp.server-factory.js.map