// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Joow original attribution; this is not the original TypeScript source.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpRegistry } from '../registries/mcp.registry';
import { Mcp } from '../core/mcp.ctx';
import { McpLoggerService } from '../logging/mcp-logger.service';
import { MCP_OPTIONS, McpServerOptions } from '../types/mcp.types';

@Injectable()
export class McpServerFactory {
  private readonly log = new Logger(McpServerFactory.name);

  constructor(
    private readonly registry: McpRegistry,
    private readonly mcpLogger: McpLoggerService,
    @Inject(MCP_OPTIONS) private readonly opts: McpServerOptions,
  ) {}

  create(): McpServer {
    const server = new McpServer({
      name: this.opts.label ?? process.env.MCP_SERVER_LABEL ?? 'nest-mcp',
      version: this.opts.version ?? '1.0.0',
    });

    for (const { meta, handler } of this.registry.listTools()) {
      const inputSchema = toRawShape(meta.inputSchema);
      server.registerTool(
        meta.name,
        { title: meta.title, description: meta.description, inputSchema },
        async (input, sdkCtx) => {
          const ctx = Mcp.makeCtx(this.registry, sdkCtx);
          const span = this.mcpLogger.toolStart(meta.name, input, ctx.exec);
          try {
            const res = await handler(input, ctx);
            if (res && res.isError === true) {
              this.mcpLogger.toolReturnedError(meta.name, res, ctx.exec);
            } else {
              span.ok();
            }
            return normalizeToolResult(res);
          } catch (e) {
            span.err(e);
            return Mcp.errors.fromException(e);
          }
        },
      );
    }

    for (const { meta, handler } of this.registry.listResources()) {
      const common = {
        title: meta.title,
        description: meta.description,
        mimeType: 'mimeType' in meta ? meta.mimeType : undefined,
      };
      if ('uri' in meta) {
        server.registerResource(
          meta.name, meta.uri, common,
          // Preserve the published callback's optional third argument: the
          // static-resource context needs separate modernization/validation.
          async (uri: URL, _args: unknown, sdkCtx?: unknown) => {
            const ctx = Mcp.makeCtx(this.registry, sdkCtx);
            const span = this.mcpLogger.resourceStart(meta.name, { uri }, ctx.exec);
            try {
              const out = await handler(new URL(uri), {}, ctx);
              span.ok();
              return normalizeResourceResult(out);
            } catch (e) {
              span.err(e, { uri });
              throw new Error(e instanceof Error ? e.message : String(e));
            }
          },
        );
      } else {
        const tpl = new ResourceTemplate(meta.template, {
          list: undefined,
          complete: meta.complete,
        });
        server.registerResource(
          meta.name, tpl, common,
          async (uri, args, sdkCtx) => {
            const ctx = Mcp.makeCtx(this.registry, sdkCtx);
            const span = this.mcpLogger.resourceStart(meta.name, { uri: String(uri), args }, ctx.exec);
            try {
              const out = await handler(uri, args, ctx);
              span.ok();
              return normalizeResourceResult(out);
            } catch (e) {
              span.err(e, { uri: String(uri) });
              throw new Error(e instanceof Error ? e.message : String(e));
            }
          },
        );
      }
    }

    for (const { meta, handler } of this.registry.listPrompts()) {
      const argsSchema = meta.argsSchema
        ? Object.fromEntries(Object.entries(meta.argsSchema).map(([k, v]) => [
            k,
            v instanceof z.ZodType ? v : z.string(),
          ]))
        : {};
      server.registerPrompt(
        meta.name,
        { title: meta.title, description: meta.description, argsSchema },
        (args, sdkCtx) => {
          const ctx = Mcp.makeCtx(this.registry, sdkCtx);
          const span = this.mcpLogger.promptStart(meta.name, args, ctx.exec);
          try {
            const out = handler(args, ctx);
            span.ok();
            return out;
          } catch (e) {
            span.err(e);
            return Mcp.prompt.of([{
              role: 'system',
              content: { type: 'text', text: 'Prompt failed: INTERNAL' },
            }]);
          }
        },
      );
    }
    return server;
  }
}

// The legacy public handlers are dynamically typed; the original factory
// intentionally passed through non-string results without shape validation.
function normalizeToolResult(result: any): any {
  if (typeof result === 'string') return { content: [{ type: 'text', text: result }] };
  return result ?? { content: [{ type: 'text', text: '' }] };
}

function normalizeResourceResult(result: any): any {
  return result;
}

function toRawShape(schema: any): z.ZodRawShape | undefined {
  if (!schema) return undefined;
  if (isZodRawShape(schema)) return schema;
  if (schema instanceof z.ZodObject) return schema.shape;
  return { input: schema };
}

function isZodRawShape(value: unknown): value is z.ZodRawShape {
  if (!value || typeof value !== 'object' || '_def' in value) return false;
  const vals = Object.values(value);
  return vals.length > 0 && vals.every(v => v && typeof v === 'object' && '_def' in v);
}
