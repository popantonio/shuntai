import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFixture } from './fixture.mjs';

async function config(file) {
  const json = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
  return json.mcpServers['shunt-fixture'];
}

function fixtureURL(configured, gateway) {
  const url = new URL(configured);
  assert.equal(url.origin, 'http://127.0.0.1:8787');
  url.port = gateway.port;
  return url;
}

async function desktopTransport(gateway) {
  const { command, args, env } = await config('claude_desktop_config.json');
  const paths = args.map(arg => {
    assert.ok(arg.startsWith('/absolute/path/to/'));
    return fileURLToPath(new URL(arg.slice('/absolute/path/to/'.length), new URL('../../', import.meta.url)));
  });
  return new StdioClientTransport({ command, args: paths, env: {
    ...env, SHUNT_MCP_URL: fixtureURL(env.SHUNT_MCP_URL, gateway).href,
  } });
}

async function cursorTransport(gateway) {
  const { url, headers } = await config('cursor.mcp.json');
  assert.equal(headers['X-Shunt-Api-Key'], '${env:SHUNT_API_KEY}');
  headers['X-Shunt-Api-Key'] = 'fixture-cursor-key';
  return new StreamableHTTPClientTransport(fixtureURL(url, gateway), {
    requestInit: { headers },
    async fetch(input, init) {
      const response = await fetch(input, init);
      if (response.status === 200) assert.match(response.headers.get('content-type'), /^text\/event-stream/);
      return response;
    },
  });
}

function observeGateway(proxy) {
  const exchanges = [];
  proxy.on('request', (req, res) => res.once('finish', () => {
    exchanges.push({ path: req.url, headers: req.headers, status: res.statusCode });
  }));
  return exchanges;
}

async function checkLoop(client, echoes) {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['echo']);
  const echo = text => client.callTool({ name: 'echo', arguments: { text } });
  for (let call = 1; call <= 4; call++) {
    assert.deepEqual((await echo('hello')).content, [{ type: 'text', text: 'hello' }]);
  }
  await assert.rejects(echo('hello'), /shunt_loop_detected/);
  assert.deepEqual(echoes, Array(4).fill('hello'));
  assert.deepEqual((await echo('changed')).content, [{ type: 'text', text: 'changed' }]);
  assert.equal(echoes.length, 5);
}

for (const [agent, transport, key] of [
  ['claude-desktop', desktopTransport, 'fixture-key-replace-for-hosted-use'],
  ['cursor', cursorTransport, 'fixture-cursor-key'],
]) {
  test(`${agent} lists echo, calls it four times and receives HTTP 429 shunt_loop_detected on call five`,
    { timeout: 30000 }, async t => {
      const echoes = [];
      const fixture = await startFixture(0, text => echoes.push(text));
      t.after(() => fixture.close());
      const exchanges = observeGateway(fixture.proxy);
      const client = new Client({ name: 'shunt-example-check', version: '1' });
      try {
        await client.connect(await transport(fixture.gateway));
        await checkLoop(client, echoes);
      } finally {
        await client.close();
      }
      assert.equal(exchanges.filter(exchange => exchange.status === 429).length, 1);
      for (const { path, headers } of exchanges) {
        assert.equal(path, '/mcp/fixture');
        assert.equal(headers['x-shunt-api-key'], key);
        assert.equal(headers['x-shunt-tenant-id'], 'demo');
        assert.equal(headers['x-shunt-agent-id'], agent);
      }
    });
}
