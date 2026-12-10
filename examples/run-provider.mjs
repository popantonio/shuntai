import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { rulesFrom } from '../cli/config.js';
import { createProxy } from '../cli/proxy.js';

const root = new URL('../', import.meta.url);
const fixtures = JSON.parse(await readFile(new URL('contracts/fixtures-v1.json', root), 'utf8'));
const exec = promisify(execFile);
const programs = new Map([
  ['openai', { command: process.execPath, file: 'packages/typescript/examples/openai.ts',
    prefix: '/openai/v1', rateLimit: 'provider-rate-limit', label: 'OpenAI' }],
  ['anthropic', { command: process.env.PYTHON || 'python', file: 'examples/anthropic_stream.py',
    prefix: '/anthropic', rateLimit: 'anthropic-rate-limit', label: 'Anthropic' }],
]);

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function mockProvider(stream, limit, firstText, calls) {
  return createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    calls.push({ path: req.url, body: JSON.parse(Buffer.concat(parts)), headers: req.headers });
    if (calls.length === 1) {
      res.writeHead(stream.status, stream.headers);
      res.write(stream.chunks[0]);
      await firstText.promise;
      res.end(stream.chunks.slice(1).join(''));
    } else {
      res.writeHead(limit.status, limit.headers).end(JSON.stringify(limit.body));
    }
  });
}

async function runExample(program, env, onText) {
  const result = exec(program.command, [fileURLToPath(new URL(program.file, root))], { env, timeout: 60000 });
  result.child.stdout.on('data', onText);
  try {
    return { ...await result, code: 0 };
  } catch (error) {
    if (typeof error.code !== 'number') throw error;
    return error;
  }
}

function verifyForwarding(calls, request, provider, key) {
  assert.equal(calls.length, 2, 'The third request must stop at the local budget check');
  for (const call of calls) {
    assert.equal(call.path, request.path.slice(provider.length + 1));
    assert.deepEqual(call.body, request.body);
    const authenticated = call.headers.authorization === 'Bearer ' + key || call.headers['x-api-key'] === key;
    assert.ok(authenticated, 'Provider credential missing');
    assert.ok(!Object.keys(call.headers).some(header => header.startsWith('x-shunt-')));
  }
}

function fixtureEnvironment(provider, baseURL, model) {
  const inherited = Object.entries(process.env).filter(([key]) => !/^(?:OPENAI_|ANTHROPIC_|SHUNT_)/i.test(key));
  return {
    ...Object.fromEntries(inherited),
    SHUNT_BASE_URL: baseURL,
    SHUNT_API_KEY: 'fixture-shunt',
    SHUNT_TENANT_ID: 'fixture-tenant',
    SHUNT_AGENT_ID: 'fixture-agent',
    [provider.toUpperCase() + '_API_KEY']: 'fixture-provider',
    [provider.toUpperCase() + '_MODEL']: model,
  };
}

async function checkOutcomes(program, env, onText) {
  const decision = fixtures.cases['budget-exceeded'].response;
  const outcomes = [
    [0, 'Hello'],
    [3, `${program.label} rate limit (HTTP 429)`],
    [2, `Shunt HTTP ${decision.status} ${decision.body.error.code}`],
  ];
  for (const [code, expected] of outcomes) {
    const result = await runExample(program, env, onText);
    assert.equal(result.code, code, result.stderr);
    const output = (code === 0 ? result.stdout : result.stderr).trim();
    assert.equal(output, expected);
    console.log(`[${program.label}] ${output}`);
  }
}

async function demonstrate(provider, program) {
  const stream = fixtures.cases[provider + '-stream'];
  const request = fixtures.requests[stream.request];
  const firstText = Promise.withResolvers();
  const calls = [];
  const upstream = mockProvider(stream.response, fixtures.cases[program.rateLimit].response, firstText, calls);
  const proxy = createProxy({
    upstream: new URL(await listen(upstream)),
    rules: rulesFrom({ budget: { capMicros: 2, requestCostMicros: 1 } }),
  });
  try {
    const baseURL = await listen(proxy) + program.prefix;
    const env = fixtureEnvironment(provider, baseURL, request.body.model);
    const scopes = [];
    proxy.on('request', ({ headers }) => scopes.push([headers['x-shunt-tenant-id'], headers['x-shunt-agent-id'],
      headers['x-shunt-api-key'] === env.SHUNT_API_KEY]));
    await checkOutcomes(program, env, () => firstText.resolve());
    assert.deepEqual(scopes, Array(3).fill([env.SHUNT_TENANT_ID, env.SHUNT_AGENT_ID, true]));
    verifyForwarding(calls, request, provider, 'fixture-provider');
  } finally {
    firstText.resolve();
    for (const server of [proxy, upstream]) {
      server.closeAllConnections();
      server.close();
    }
  }
}

const selected = process.argv.slice(2);
for (const provider of selected.length ? selected : programs.keys()) {
  const program = programs.get(provider);
  if (!program) throw new Error('Choose openai or anthropic');
  await demonstrate(provider, program);
}
