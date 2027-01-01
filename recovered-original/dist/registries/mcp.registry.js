"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var McpRegistry_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpRegistry = void 0;
const common_1 = require("@nestjs/common");
let McpRegistry = McpRegistry_1 = class McpRegistry {
    constructor() {
        this.log = new common_1.Logger(McpRegistry_1.name);
        this.tools = new Map();
        this.resources = new Map();
        this.prompts = new Map();
    }
    registerTool(def) {
        if (this.tools.has(def.meta.name))
            throw new Error(`Duplicate tool: ${def.meta.name}`);
        this.tools.set(def.meta.name, def);
    }
    registerResource(def) {
        if (this.resources.has(def.meta.name))
            throw new Error(`Duplicate resource: ${def.meta.name}`);
        this.resources.set(def.meta.name, def);
    }
    registerPrompt(def) {
        if (this.prompts.has(def.meta.name))
            throw new Error(`Duplicate prompt: ${def.meta.name}`);
        this.prompts.set(def.meta.name, def);
    }
    getTool(name) {
        return this.tools.get(name);
    }
    listTools() {
        return [...this.tools.values()];
    }
    listResources() {
        return [...this.resources.values()];
    }
    listPrompts() {
        return [...this.prompts.values()];
    }
    async callTool(name, input, bag) {
        const def = this.getTool(name);
        if (!def)
            throw new Error(`Tool not found: ${name}`);
        return def.handler(input, { registry: this, bag });
    }
};
exports.McpRegistry = McpRegistry;
exports.McpRegistry = McpRegistry = McpRegistry_1 = __decorate([
    (0, common_1.Injectable)()
], McpRegistry);
//# sourceMappingURL=mcp.registry.js.map