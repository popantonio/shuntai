import { once } from 'node:events';
import { createServer } from 'node:http';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { rulesFrom } from '../../cli/config.js';
import { createProxy } from '../../cli/proxy.js';

function fixtureApp(onEcho) {
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  app.post('/mcp', async (request, response) => {
    const server = new McpServer({ name: 'shunt-fixture', version: '1' });
    server.registerTool('echo', {
      description: 'Return the supplied text.', inputSchema: { text: z.string() },
    }, ({ text }) => {
      onEcho(text);
      return { content: [{ type: 'text', text }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on('close', () => { void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  });
  app.all('/mcp', (_request, response) => response.set('Allow', 'POST').sendStatus(405));
  return app;
}

async function listen(server, port) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return new URL(`http://127.0.0.1:${server.address().port}`);
}

function stop(server) {
  const closed = new Promise(resolve => server.close(resolve));
  server.closeAllConnections();
  return closed;
}

export async function startFixture(port, onEcho = () => {}) {
  const upstream = createServer(fixtureApp(onEcho));
  const origin = await listen(upstream, 0);
  const proxy = createProxy({ upstream: new URL('/mcp', origin), rules: rulesFrom({}) });
  try {
    const gateway = await listen(proxy, port);
    return {
      gateway, proxy,
      close: () => Promise.all([stop(proxy), stop(upstream)]),
    };
  } catch (error) {
    await stop(upstream);
    throw error;
  }
}

if (import.meta.main) {
  const { gateway } = await startFixture(8787);
  console.log(`Shunt MCP fixture listening at ${new URL('/mcp/fixture', gateway)}`);
}
