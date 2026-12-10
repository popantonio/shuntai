import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const fixtures = JSON.parse(readFileSync('/fixtures.json', 'utf8'));
const chat = fixtures.requests['openai-chat'];
const success = fixtures.cases['openai-success'].response;
const denied = fixtures.cases['budget-exceeded'].response;
const upstream = 'http://127.0.0.1:8000';
const proxy = 'http://proxy:8787';

function serveMock() {
  let calls = 0;
  createServer(async (req, res) => {
    if (req.url === '/count') { res.end(String(calls)); return; }
    calls++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/chat/completions');
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), chat.body);
    assert.ok(req.headers.authorization === 'Bearer ' + process.env.MOCK_TOKEN, 'Wrong provider credential');
    assert.ok(!Object.keys(req.headers).some(key => key.startsWith('x-shunt-')));
    res.writeHead(success.status, success.headers).end(JSON.stringify(success.body));
  }).listen(8000, '0.0.0.0');
}

async function waitFor(url, status) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    if (response?.status === status) return;
    await delay(100);
  }
  throw new Error('Container did not become ready at ' + url);
}

async function verify() {
  await waitFor(upstream + '/count', 200);
  await waitFor(proxy + '/ready', 404);
  for (const expected of [success, denied]) {
    const response = await fetch(proxy + chat.path, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-shunt-agent-id': 'fixture' },
      body: JSON.stringify(chat.body), signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, expected.status);
    assert.deepEqual(await response.json(), expected.body);
  }
  assert.equal(await (await fetch(upstream + '/count')).text(), '1');
}

if (process.argv[2] === 'serve') serveMock();
else await verify();
