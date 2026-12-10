import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in the Claude Desktop server configuration.`);
  return value;
}

const endpoint = new URL(required('SHUNT_MCP_URL'));
const local = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
if (!local && endpoint.protocol !== 'https:') throw new Error('Use HTTPS or a loopback HTTP endpoint.');
const headers = {
  'X-Shunt-Api-Key': required('SHUNT_API_KEY'),
  'X-Shunt-Tenant-Id': required('SHUNT_TENANT_ID'),
  'X-Shunt-Agent-Id': required('SHUNT_AGENT_ID'),
};
const identity = { name: 'shunt-tool-bridge', version: '1' };
const remote = new Client(identity);
await remote.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers, redirect: 'error' } }));

const stdio = new Server(identity, { capabilities: { tools: {} } });
stdio.setRequestHandler(ListToolsRequestSchema, (request, { signal }) => remote.listTools(request.params, { signal }));
stdio.setRequestHandler(CallToolRequestSchema, async (request, { signal }) => {
  try {
    return await remote.callTool(request.params, undefined, { signal });
  } catch (error) {
    if (error instanceof StreamableHTTPError) {
      throw new McpError(-32000, `Gateway HTTP ${error.code}: ${error.message}`, { httpStatus: error.code });
    }
    throw error;
  }
});
process.stdin.once('end', () => { void remote.close(); });
await stdio.connect(new StdioServerTransport());
