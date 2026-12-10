import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { inspect } from 'node:util';
import { createShunt } from '@shuntai/sdk';

const config = { baseURL: 'https://gateway.example/openai/v1/', tenantId: 't-1', agentId: 'a.2' };
const endpoint = config.baseURL + 'chat/completions';

test('the Node export is unavailable under browser resolution', () => {
  const result = spawnSync(process.execPath, ['--conditions=browser', '--input-type=module', '-e', "import '@shuntai/sdk'"], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ERR_PACKAGE_PATH_NOT_EXPORTED/);
});

test('only the transport sees the current key and the configured scope takes precedence', async t => {
  const shunt = createShunt(config);
  const headers = { 'x-api-key': 'provider-value', 'x-shunt-tenant-id': 'other', 'x-shunt-api-key': 'old' };
  const incoming = new Request(endpoint, { headers });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async request => { calls.push(request); return new Response(); });
  for (const key of ['first-test-value', 'rotated-test-value']) {
    process.env.SHUNT_API_KEY = key;
    await shunt.fetch(incoming);
    assert.equal(calls.at(-1).headers.get('x-shunt-api-key'), key);
    assert.ok(!inspect(shunt).includes(key));
  }
  assert.equal(calls[0].headers.get('x-api-key'), 'provider-value');
  assert.equal(calls[0].headers.get('x-shunt-tenant-id'), config.tenantId);
  assert.equal(incoming.headers.get('x-shunt-api-key'), 'old');
});

test('missing or malformed keys and out-of-scope URLs fail before a request is sent', async t => {
  const shunt = createShunt(config);
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  delete process.env.SHUNT_API_KEY;
  await assert.rejects(shunt.fetch(endpoint), /Set a valid SHUNT_API_KEY/);
  process.env.SHUNT_API_KEY = 'sensitive-fixture\nvalue';
  await assert.rejects(shunt.fetch(endpoint), { message: 'Set a valid SHUNT_API_KEY on the server.' });
  process.env.SHUNT_API_KEY = 'valid-fixture';
  for (const url of ['https://other.example/openai/v1', 'https://gateway.example/openai/v10']) {
    await assert.rejects(shunt.fetch(url), /outside the configured/);
  }
  assert.equal(network.mock.callCount(), 0);
});

test('configuration accepts TLS and loopback HTTP and rejects invalid scope', () => {
  assert.equal(createShunt(config).baseURL, 'https://gateway.example/openai/v1');
  for (const baseURL of ['http://gateway.example', 'https://user:pass@gateway.example', 'not-a-url']) {
    assert.throws(() => createShunt({ ...config, baseURL }), TypeError);
  }
  for (const id of ['', 'bad id', 'a'.repeat(129), undefined]) {
    assert.throws(() => createShunt({ ...config, tenantId: id }), TypeError);
    assert.throws(() => createShunt({ ...config, agentId: id }), TypeError);
  }
});
