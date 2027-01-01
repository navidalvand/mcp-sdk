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
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpScanner = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const mcp_registry_1 = require("../registries/mcp.registry");
const mcp_decorators_1 = require("../decorators/mcp.decorators");
const mcp_types_1 = require("../types/mcp.types");
let McpScanner = class McpScanner {
    constructor(discovery, metadataScanner, registry, opts) {
        this.discovery = discovery;
        this.metadataScanner = metadataScanner;
        this.registry = registry;
        this.opts = opts;
    }
    scanAndRegister() {
        const includes = new Set(this.opts.include ?? []);
        const wrappers = this.discovery
            .getProviders()
            .filter((w) => w.metatype && w.instance)
            .filter((w) => includes.size === 0 || includes.has(w.metatype));
        for (const w of wrappers) {
            const proto = Object.getPrototypeOf(w.instance);
            this.metadataScanner.scanFromPrototype(w.instance, proto, (key) => {
                const tMeta = Reflect.getMetadata(mcp_decorators_1.McpMetadataKeys.TOOL_KEY, proto, key);
                if (tMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerTool({ meta: tMeta, handler: bound });
                }
                const rMeta = Reflect.getMetadata(mcp_decorators_1.McpMetadataKeys.RESOURCE_KEY, proto, key);
                if (rMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerResource({ meta: rMeta, handler: bound });
                }
                const pMeta = Reflect.getMetadata(mcp_decorators_1.McpMetadataKeys.PROMPT_KEY, proto, key);
                if (pMeta) {
                    const bound = w.instance[key].bind(w.instance);
                    this.registry.registerPrompt({ meta: pMeta, handler: bound });
                }
            });
        }
    }
};
exports.McpScanner = McpScanner;
exports.McpScanner = McpScanner = __decorate([
    (0, common_1.Injectable)(),
    __param(3, (0, common_1.Inject)(mcp_types_1.MCP_OPTIONS)),
    __metadata("design:paramtypes", [core_1.DiscoveryService,
        core_1.MetadataScanner,
        mcp_registry_1.McpRegistry, Object])
], McpScanner);
//# sourceMappingURL=mcp.scanner.js.map