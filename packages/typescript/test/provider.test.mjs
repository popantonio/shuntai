import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { format } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { createShunt, getShuntDecision, parseShuntDecision } from '@shuntai/sdk';

const fixtures = JSON.parse(await readFile(new URL('../../../contracts/fixtures-v1.json', import.meta.url), 'utf8'));
const scope = { tenantId: 'fixture-tenant', agentId: 'fixture-agent' };

// Each test file runs in its own Node process. Only this fixture value reaches loopback.
process.env.SHUNT_API_KEY = 'fixture-shunt-key';

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

function openai(origin, options = {}) {
  const shunt = createShunt({ baseURL: origin + '/openai/v1', ...scope });
  return new OpenAI({ ...shunt, apiKey: 'fixture-openai', maxRetries: 0, ...options });
}

test('the OpenAI iterator yields the first fixture event while the gateway still holds the last', { timeout: 5000 }, async t => {
  const { request, response } = fixtures.cases['openai-stream'];
  const recorded = fixtures.requests[request];
  let received, finish;
  const origin = await listen(t, async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    received = { path: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(parts)) };
    res.writeHead(response.status, response.headers);
    res.write(response.chunks[0]);
    finish = () => res.end(response.chunks[1]);
  });
  const stream = await openai(origin).chat.completions.create(recorded.body);
  const iterator = stream[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.equal(first.value.choices[0].delta.content, 'Hello');
  assert.equal(received.path, recorded.path);
  assert.deepEqual(received.body, recorded.body);
  assert.equal(received.headers.authorization, 'Bearer fixture-openai');
  assert.equal(received.headers['x-shunt-api-key'], process.env.SHUNT_API_KEY);
  assert.equal(received.headers['x-shunt-tenant-id'], scope.tenantId);
  assert.equal(received.headers['x-shunt-agent-id'], scope.agentId);
  finish();
  assert.equal((await iterator.next()).done, true);
});

for (const name of ['budget-exceeded', 'loop-detected', 'agent-killed', 'provider-rate-limit']) {
  test(`OpenAI SDK exposes the recorded ${name} response`, async t => {
    const { request, response } = fixtures.cases[name];
    const origin = await listen(t, (_req, res) => {
      res.writeHead(response.status, response.headers).end(JSON.stringify(response.body));
    });
    const logs = [];
    const log = (...args) => logs.push(format(...args));
    const client = openai(origin, { logLevel: 'debug', logger: { debug: log, info: log, warn: log, error: log } });
    await assert.rejects(client.chat.completions.create(fixtures.requests[request].body), error => {
      assert.ok(error instanceof OpenAI.APIError);
      assert.equal(error.status, response.status);
      const expected = name === 'provider-rate-limit' ? undefined : { status: response.status, body: response.body };
      assert.deepEqual(getShuntDecision(error), expected);
      return true;
    });
    assert.ok(logs.length > 0);
    assert.ok(!logs.join('\n').includes(process.env.SHUNT_API_KEY));
  });
}

test('Anthropic preserves its own URL and credentials and exposes a nested Shunt denial', async t => {
  const request = fixtures.requests['anthropic-messages'];
  const { response } = fixtures.cases['loop-detected'];
  let received;
  const origin = await listen(t, (req, res) => {
    received = { path: req.url, headers: req.headers };
    res.writeHead(response.status, response.headers).end(JSON.stringify(response.body));
  });
  const options = createShunt({ baseURL: origin + '/anthropic/', ...scope });
  const client = new Anthropic({ ...options, apiKey: 'fixture-anthropic', maxRetries: 0 });
  await assert.rejects(client.messages.create(request.body), error => {
    assert.ok(error instanceof Anthropic.APIError);
    assert.deepEqual(getShuntDecision(error), { status: response.status, body: response.body });
    return true;
  });
  assert.equal(received.path, request.path);
  assert.equal(received.headers.authorization, 'Bearer fixture-anthropic');
  assert.equal(received.headers['x-shunt-api-key'], process.env.SHUNT_API_KEY);
});

test('a redirect cannot send the Shunt key to another origin', async t => {
  let visits = 0;
  const other = await listen(t, (_req, res) => { visits++; res.end(); });
  const origin = await listen(t, (_req, res) => res.writeHead(307, { location: other }).end());
  const shunt = createShunt({ baseURL: origin, ...scope });
  await assert.rejects(shunt.fetch(origin, { redirect: 'follow' }), TypeError);
  assert.equal(visits, 0);
});

test('raw HTTP classification requires the documented status, code and message', () => {
  const { status, body } = fixtures.cases['agent-killed'].response;
  assert.deepEqual(parseShuntDecision(status, body), { status, body });
  assert.equal(parseShuntDecision(429, body), undefined);
  assert.equal(parseShuntDecision(451, { error: { code: body.error.code } }), undefined);
  assert.equal(getShuntDecision(new Error('network unavailable')), undefined);
});
