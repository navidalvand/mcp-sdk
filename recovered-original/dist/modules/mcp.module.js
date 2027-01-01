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
var McpModule_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpModule = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const mcp_types_1 = require("../types/mcp.types");
const mcp_registry_1 = require("../registries/mcp.registry");
const mcp_scanner_1 = require("../scanners/mcp.scanner");
const mcp_server_factory_1 = require("../factories/mcp.server-factory");
const mcp_http_gateway_1 = require("../gateways/mcp.http-gateway");
const mcp_controller_1 = require("../controllers/mcp.controller");
const mcp_logger_service_1 = require("../logging/mcp-logger.service");
let McpModule = McpModule_1 = class McpModule {
    constructor(scanner) {
        this.scanner = scanner;
    }
    static register(opts) {
        const base = `/${(opts.basePath ?? 'mcp').replace(/^\/|\/$/g, '')}`;
        return {
            module: McpModule_1,
            imports: [
                core_1.DiscoveryModule,
                core_1.RouterModule.register([{ path: base, module: McpModule_1 }]),
            ],
            controllers: [mcp_controller_1.McpController],
            providers: [
                { provide: mcp_types_1.MCP_OPTIONS, useValue: opts },
                mcp_registry_1.McpRegistry,
                mcp_scanner_1.McpScanner,
                mcp_server_factory_1.McpServerFactory,
                mcp_logger_service_1.McpLoggerService,
                mcp_http_gateway_1.McpHttpGateway,
                core_1.DiscoveryService,
                core_1.MetadataScanner,
            ],
            exports: [mcp_registry_1.McpRegistry, mcp_logger_service_1.McpLoggerService],
        };
    }
    onModuleInit() {
        this.scanner.scanAndRegister();
    }
};
exports.McpModule = McpModule;
exports.McpModule = McpModule = McpModule_1 = __decorate([
    (0, common_1.Module)({}),
    __metadata("design:paramtypes", [mcp_scanner_1.McpScanner])
], McpModule);
//# sourceMappingURL=mcp.module.js.map