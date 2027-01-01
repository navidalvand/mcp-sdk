"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpMetadataKeys = void 0;
exports.McpTool = McpTool;
exports.McpResource = McpResource;
exports.McpPrompt = McpPrompt;
require("reflect-metadata");
const TOOL_KEY = Symbol('MCP_TOOL');
const RESOURCE_KEY = Symbol('MCP_RESOURCE');
const PROMPT_KEY = Symbol('MCP_PROMPT');
function McpTool(meta) {
    return (target, key) => {
        Reflect.defineMetadata(TOOL_KEY, meta, target, key);
    };
}
function McpResource(meta) {
    return (target, key) => {
        Reflect.defineMetadata(RESOURCE_KEY, meta, target, key);
    };
}
function McpPrompt(meta) {
    return (target, key) => {
        Reflect.defineMetadata(PROMPT_KEY, meta, target, key);
    };
}
exports.McpMetadataKeys = { TOOL_KEY, RESOURCE_KEY, PROMPT_KEY };
//# sourceMappingURL=mcp.decorators.js.map