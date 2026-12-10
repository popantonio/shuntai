import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { cli, fixtures, post, rulesFile, startProxy, upstreamFixture } from './fixture.js';
import { routeRequest } from '../routes.js';

const chat = fixtures.requests['openai-chat'];

async function assertDecision(response, name) {
  const expected = fixtures.cases[name].response;
  assert.equal(response.status, expected.status);
  for (const [field, value] of Object.entries(expected.headers)) assert.equal(response.headers.get(field), value);
  assert.deepEqual(await response.json(), expected.body);
}

test('four fixture calls reach the upstream, the fifth stays local, and agent scopes are independent', async t => {
  const calls = [];
  const expected = fixtures.cases['openai-success'].response;
  const target = await upstreamFixture(t, async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    calls.push({ path: req.url, body: JSON.parse(Buffer.concat(parts)), headers: req.headers });
    res.writeHead(expected.status, expected.headers).end(JSON.stringify(expected.body));
  });
  const origin = await startProxy(t, target + '/api');
  const headers = { 'x-shunt-api-key': 'local-fixture', 'x-shunt-tenant-id': 'team',
    'x-shunt-agent-id': 'first', authorization: 'Bearer fixture-provider' };
  for (let i = 0; i < 4; i++) {
    const response = await post(origin, chat.path + '?v=1', chat.body, headers);
    assert.deepEqual(await response.json(), expected.body);
  }
  await assertDecision(await post(origin, chat.path, { ...chat.body, metadata: { id: 'new' } }, headers), 'loop-detected');
  assert.equal(calls.length, 4);
  assert.equal(calls[0].path, '/api/v1/chat/completions?v=1');
  assert.deepEqual(calls[0].body, chat.body);
  assert.equal(calls[0].headers.authorization, headers.authorization);
  assert.ok(!Object.keys(calls[0].headers).some(key => key.startsWith('x-shunt-')));
  const other = await post(origin, chat.path, chat.body, { ...headers, 'x-shunt-agent-id': 'second' });
  assert.equal(other.status, 200);
  assert.equal(calls.length, 5);
});

test('concurrent calls share the static spend cap across agents', async t => {
  let calls = 0;
  const target = await upstreamFixture(t, (_req, res) => { calls++; res.end('ok'); });
  const origin = await startProxy(t, target, { budget: { capMicros: 10, requestCostMicros: 5 } });
  const responses = await Promise.all(Array.from({ length: 6 }, (_, id) =>
    post(origin, chat.path, chat.body, { 'x-shunt-agent-id': String(id) })));
  assert.equal(calls, 2);
  const denied = responses.filter(response => response.status !== 200);
  assert.equal(denied.length, 4);
  for (const response of denied) await assertDecision(response, 'budget-exceeded');
});

test('an allowed event stream delivers the first chunk before the upstream finishes', { timeout: 5000 }, async t => {
  const fixture = fixtures.cases['openai-stream'].response;
  let finish;
  const target = await upstreamFixture(t, (_req, res) => {
    res.writeHead(200, fixture.headers);
    res.write(fixture.chunks[0]);
    finish = () => res.end(fixture.chunks[1]);
  });
  const origin = await startProxy(t, target);
  const response = await post(origin, chat.path, fixtures.requests['openai-stream'].body);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(Buffer.from(first.value).toString(), fixture.chunks[0]);
  finish();
  const last = await reader.read();
  assert.equal(Buffer.from(last.value).toString(), fixture.chunks[1]);
  assert.ok((await reader.read()).done);
});

test('MCP calls use the configured endpoint and compare tool arguments independently of JSON-RPC IDs', async t => {
  const paths = [];
  const target = await upstreamFixture(t, (req, res) => { paths.push(req.url); res.end('{}'); });
  const origin = await startProxy(t, target + '/rpc', { exactLimit: 2, budget: { capMicros: 0, requestCostMicros: 1 } });
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'lookup', arguments: { a: 2, b: 3 } } };
  const path = '/mcp/example?session=test';
  assert.equal((await post(origin, path, call)).status, 200);
  const repeated = { ...call, id: 2, params: { ...call.params, arguments: { b: 3, a: 2 } } };
  await assertDecision(await post(origin, path, repeated), 'loop-detected');
  const changed = { ...call, params: { ...call.params, arguments: { a: 9 } } };
  assert.equal((await post(origin, path, changed)).status, 200);
  assert.deepEqual(paths, ['/rpc?session=test', '/rpc?session=test']);
});

test('upstream rate limits pass through and unknown routes do not reach the provider', async t => {
  const limited = fixtures.cases['provider-rate-limit'].response;
  const calls = [];
  const target = await upstreamFixture(t, (req, res) => {
    calls.push(req.url);
    res.writeHead(limited.status, limited.headers).end(JSON.stringify(limited.body));
  });
  const origin = await startProxy(t, target);
  await assertDecision(await post(origin, chat.path, chat.body), 'provider-rate-limit');
  assert.equal((await post(origin, '/elsewhere', {})).status, 404);
  assert.equal((await fetch(origin + chat.path)).status, 405);
  assert.deepEqual(calls, ['/v1/chat/completions']);
});

test('provider and MCP routes keep the configured origin, base path and query', () => {
  const target = new URL('http://127.0.0.1:8000/base/');
  const cases = [
    ['POST', fixtures.requests['anthropic-messages'].path, '/base/v1/messages'],
    ['POST', fixtures.requests['gemini-generate'].path, '/base/v1beta/models/fixture-model:generateContent'],
    ['POST', '/gemini/v1/models/demo:streamGenerateContent?alt=sse', '/base/v1/models/demo:streamGenerateContent?alt=sse'],
    ['GET', '/mcp/example?cursor=a?b', '/base/?cursor=a?b'],
    ['DELETE', '/mcp/example', '/base/'],
  ];
  for (const [method, url, expected] of cases) {
    assert.equal(routeRequest({ url, method }, target).target.href, target.origin + expected);
  }
  for (const url of ['//example.org/openai/v1/chat/completions', 'https://example.org/openai/v1/chat/completions']) {
    assert.throws(() => routeRequest({ url, method: 'POST' }, target), /Unsupported proxy route/);
  }
});

test('invalid request bodies spend nothing and a dispatched failure keeps its static charge', async t => {
  let calls = 0;
  const target = await upstreamFixture(t, (_req, res) => { calls++; res.destroy(); });
  const origin = await startProxy(t, target, { budget: { capMicros: 1, requestCostMicros: 1 } });
  assert.equal((await post(origin, chat.path, null)).status, 400);
  assert.equal(calls, 0);
  const failed = await post(origin, chat.path, chat.body);
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).error.code, 'shunt_upstream_unavailable');
  await assertDecision(await post(origin, chat.path, chat.body), 'budget-exceeded');
  assert.equal(calls, 1);
});

test('invalid rules fail with a diagnostic and nonzero exit before binding', async t => {
  for (const [source, message] of [['{', /valid JSON/], ['{"budget":{"capMicros":0}}', /budget.requestCostMicros/]]) {
    const path = await rulesFile(t, source);
    const result = spawnSync(process.execPath, [cli, '--port', '0', '--rules', path], { encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
});
