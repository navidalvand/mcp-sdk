// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Original package author: Joow; declared license: MIT. Not original source.

import type { IncomingHttpHeaders } from 'http';
import type { McpRegistry } from '../registries/mcp.registry';

export type McpExecCtx = {
  requestId?: string;
  headers?: IncomingHttpHeaders;
  notify?: (method: string, params?: any) => Promise<void>;
  progress?: (progress: number, total?: number, message?: string) => Promise<void>;
};
export type McpContext = {
  registry: McpRegistry;
  exec?: McpExecCtx;
  bag?: Record<string, unknown>;
};

export namespace Mcp {
  export type TextPart = { type: 'text'; text: string };
  export type Content = TextPart;
  export type ToolSuccess = { content: Content[] };
  export type ToolError = {
    isError: true;
    content: TextPart[];
    meta?: Record<string, unknown>;
  };
  export type ResourceContent = {
    uri: string;
    text?: string;
    mimeType?: string;
  } | {
    uri: string;
    base64?: string;
    mimeType: string;
  };
  export type ResourceSuccess = { contents: ResourceContent[] };
  export type PromptSuccess = { messages: any[] };

  export function text(text: string): ToolSuccess {
    return { content: [{ type: 'text', text }] };
  }
  export function markdown(md: string): ToolSuccess {
    return text(md);
  }
  export function json(obj: unknown, pretty = false): ToolSuccess {
    return text(JSON.stringify(obj, null, pretty ? 2 : 0));
  }
  export function kv(pairs: Record<string, unknown>): ToolSuccess {
    return text(Object.entries(pairs).map(([k, v]) => `${k}: ${String(v)}`).join('\n'));
  }
  export function empty(): ToolSuccess {
    return { content: [{ type: 'text', text: '' }] };
  }

  export const resource = {
    text(uri: string, text: string, mimeType?: string): ResourceSuccess {
      return { contents: [{ uri, text, mimeType }] };
    },
    json(uri: string, obj: unknown): ResourceSuccess {
      return { contents: [{ uri, text: JSON.stringify(obj), mimeType: 'application/json' }] };
    },
    binaryBase64(uri: string, base64: string, mimeType: string): ResourceSuccess {
      return { contents: [{ uri, base64, mimeType }] };
    },
  };
  export const prompt = {
    of(messages: any[]): PromptSuccess {
      return { messages };
    },
  };
  export function error(code: string, message: string, meta: Record<string, unknown> = {}): ToolError {
    return {
      isError: true,
      content: [{ type: 'text', text: `${code}: ${message}` }],
      meta: { code, ...meta },
    };
  }
  export const errors = {
    invalidArg(message: string): ToolError {
      return error('INVALID_ARGUMENT', message, { retryable: false });
    },
    notFound(message = 'Not found'): ToolError {
      return error('NOT_FOUND', message, { retryable: false });
    },
    unauthorized(message = 'Unauthorized'): ToolError {
      return error('UNAUTHORIZED', message, { retryable: false });
    },
    conflict(message = 'Conflict'): ToolError {
      return error('CONFLICT', message, { retryable: false });
    },
    tooManyRequests(message = 'Rate limited', retryAfterMs = 1000): ToolError {
      return error('TOO_MANY_REQUESTS', message, { retryable: true, retry_after_ms: retryAfterMs });
    },
    transient(message = 'Transient upstream error', retryAfterMs = 1200): ToolError {
      return error('TRANSIENT_UPSTREAM', message, { retryable: true, retry_after_ms: retryAfterMs });
    },
    fromException(e: unknown): ToolError {
      const msg = e instanceof Error ? e.message : String(e);
      return error('INTERNAL', msg, { retryable: false });
    },
  };

  export async function notify(ctx: McpContext | undefined, method: string, params?: any): Promise<void> {
    if (ctx?.exec?.notify) await ctx.exec.notify(method, params);
  }
  export async function report(ctx: McpContext | undefined, progress: number, total = 100, message?: string): Promise<void> {
    if (ctx?.exec?.progress) await ctx.exec.progress(progress, total, message);
  }
  export function makeCtx(registry: McpRegistry, sdkCtx?: any, bag?: Record<string, unknown>): McpContext {
    const exec: McpExecCtx | undefined = sdkCtx
      ? {
          requestId: sdkCtx?.requestId,
          headers: sdkCtx?.headers,
          notify: sdkCtx?.notify?.bind?.(sdkCtx),
          progress: sdkCtx?.progress?.bind?.(sdkCtx),
        }
      : undefined;
    return { registry, exec, bag };
  }
}
