// Reconstructed from the published @petaproc/mcp-sdk 1.0.0 distribution.
// Joow original attribution; this is not the original TypeScript source.
import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { McpHttpGateway } from '../gateways/mcp.http-gateway';

@Controller()
export class McpController {
  constructor(private readonly gateway: McpHttpGateway) {}

  @Post()
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.gateway.handlePost(req, res);
  }

  @Get()
  async get(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.gateway.handleGetOrDelete(req, res);
  }

  @Delete()
  async del(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.gateway.handleGetOrDelete(req, res);
  }
}
