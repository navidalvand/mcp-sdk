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
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpHttpGateway = void 0;
const common_1 = require("@nestjs/common");
const streamableHttp_js_1 = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const mcp_server_factory_1 = require("../factories/mcp.server-factory");
const mcp_logger_service_1 = require("../logging/mcp-logger.service");
let McpHttpGateway = class McpHttpGateway {
    constructor(factory, mcpLogger) {
        this.factory = factory;
        this.mcpLogger = mcpLogger;
        this.sessions = new Map();
    }
    async handlePost(req, res) {
        const incomingId = req.header('mcp-session-id');
        this.mcpLogger.transportRequest('POST', req.url, incomingId);
        let transport;
        try {
            if (incomingId && this.sessions.has(incomingId)) {
                transport = this.sessions.get(incomingId);
            }
            else {
                transport = new streamableHttp_js_1.StreamableHTTPServerTransport({
                    sessionIdGenerator: () => cryptoRandom(),
                    onsessioninitialized: (sid) => {
                        this.sessions.set(sid, transport);
                        res.setHeader('Mcp-Session-Id', sid);
                        this.mcpLogger.sessionInit(sid, { ua: req.get('user-agent') });
                    },
                });
                const server = this.factory.create();
                await server.connect(transport);
                transport.onerror = (err) => this.mcpLogger.transportError('transport.onerror', err, transport?.sessionId);
                transport.onclose = () => {
                    const sid = transport?.sessionId;
                    if (sid) {
                        this.sessions.delete(sid);
                        this.mcpLogger.sessionClose(sid);
                    }
                };
            }
            await transport
                .handleRequest(req, res, req.body)
                .catch((err) => {
                this.mcpLogger.transportError('handleRequest.catch', err, transport?.sessionId);
            });
        }
        catch (e) {
            this.mcpLogger.transportError('gateway.post', e, transport?.sessionId);
            if (!res.headersSent)
                res.status(500).send('MCP transport error');
        }
    }
    async handleGetOrDelete(req, res) {
        const sessionId = req.header('mcp-session-id');
        this.mcpLogger.transportRequest(req.method, req.url, sessionId);
        if (!sessionId || !this.sessions.has(sessionId)) {
            this.mcpLogger.rpcError(400, 'Invalid or missing session ID', sessionId);
            res.status(400).send('Invalid or missing session ID');
            return;
        }
        const transport = this.sessions.get(sessionId);
        try {
            await transport.handleRequest(req, res);
        }
        catch (e) {
            this.mcpLogger.transportError('gateway.get/delete', e, sessionId);
            if (!res.headersSent)
                res.status(500).end();
        }
    }
};
exports.McpHttpGateway = McpHttpGateway;
exports.McpHttpGateway = McpHttpGateway = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [mcp_server_factory_1.McpServerFactory,
        mcp_logger_service_1.McpLoggerService])
], McpHttpGateway);
function cryptoRandom() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}
//# sourceMappingURL=mcp.http-gateway.js.map