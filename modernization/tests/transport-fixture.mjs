import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
export const fixtureFactory = () => {
    const server = new McpServer({ name: 'transport-fixture', version: '1.0.0' }, {logger:{}});
    server.registerTool('echo', {inputSchema:z.object({text:z.string()})}, ({text}) => ({content:[{type:'text',text}]}));
    return server;
};
