// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Joow original attribution; this is not the original TypeScript source.
// Historical behavior only: not hardened for production exposure.
import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpServerFactory } from '../factories/mcp.server-factory';
import { McpLoggerService } from '../logging/mcp-logger.service';

@Injectable()
export class McpHttpGateway {
  private sessions = new Map<string, StreamableHTTPServerTransport>();

  constructor(
    private readonly factory: McpServerFactory,
    private readonly mcpLogger: McpLoggerService,
  ) {}

  async handlePost(req: Request, res: Response): Promise<void> {
    const incomingId = req.header('mcp-session-id');
    this.mcpLogger.transportRequest('POST', req.url, incomingId);
    let transport: StreamableHTTPServerTransport | undefined;
    try {
      if (incomingId && this.sessions.has(incomingId)) {
        transport = this.sessions.get(incomingId);
      } else {
        const created = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => cryptoRandom(),
          onsessioninitialized: sid => {
            this.sessions.set(sid, created);
            res.setHeader('Mcp-Session-Id', sid);
            this.mcpLogger.sessionInit(sid, { ua: req.get('user-agent') });
          },
        });
        transport = created;
        const server = this.factory.create();
        await server.connect(transport);
        transport.onerror = err => this.mcpLogger.transportError('transport.onerror', err, transport?.sessionId);
        transport.onclose = () => {
          const sid = transport?.sessionId;
          if (sid) {
            this.sessions.delete(sid);
            this.mcpLogger.sessionClose(sid);
          }
        };
      }
      // Map entries are set only with actual transports. Preserve the original
      // failure path if that invariant is broken.
      if (!transport) throw new Error('Missing MCP transport');
      await transport.handleRequest(req, res, req.body).catch(err => {
        this.mcpLogger.transportError('handleRequest.catch', err, transport?.sessionId);
      });
    } catch (e) {
      this.mcpLogger.transportError('gateway.post', e, transport?.sessionId);
      if (!res.headersSent) res.status(500).send('MCP transport error');
    }
  }

  async handleGetOrDelete(req: Request, res: Response): Promise<void> {
    const sessionId = req.header('mcp-session-id');
    this.mcpLogger.transportRequest(req.method, req.url, sessionId);
    const transport = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!sessionId || !transport) {
      this.mcpLogger.rpcError(400, 'Invalid or missing session ID', sessionId);
      res.status(400).send('Invalid or missing session ID');
      return;
    }
    try {
      await transport.handleRequest(req, res);
    } catch (e) {
      this.mcpLogger.transportError('gateway.get/delete', e, sessionId);
      if (!res.headersSent) res.status(500).end();
    }
  }
}

// Historical algorithm, intentionally retained for provenance/parity.
// Math.random is NOT a cryptographic generator; replace in modernization.
function cryptoRandom(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
