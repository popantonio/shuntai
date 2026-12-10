import assert from 'node:assert/strict';
import test from 'node:test';
import { credentialFromEnv } from '../credentials.js';

test('an environment credential is opt-in and limited to the selected provider', () => {
  const env = { OPENAI_API_KEY: 'fixture' };
  assert.equal(credentialFromEnv(undefined, env), undefined);
  const headers = { 'x-api-key': 'from-client' };
  credentialFromEnv('openai', env)({ provider: 'anthropic' }, headers);
  assert.deepEqual(headers, { 'x-api-key': 'from-client' });
  assert.throws(() => credentialFromEnv('unknown', env), /--credential-from-env/);
  assert.throws(() => credentialFromEnv('anthropic', env), /ANTHROPIC_API_KEY/);
  assert.throws(() => credentialFromEnv('openai', { OPENAI_API_KEY: 'broken\nkey' }), {
    message: 'Set a valid OPENAI_API_KEY at runtime',
  });
});

test('the selected provider receives its native authentication header', () => {
  const cases = [
    ['openai', 'OPENAI_API_KEY', 'authorization', 'Bearer fixture'],
    ['anthropic', 'ANTHROPIC_API_KEY', 'x-api-key', 'fixture'],
    ['gemini', 'GEMINI_API_KEY', 'x-goog-api-key', 'fixture'],
  ];
  for (const [provider, variable, header, expected] of cases) {
    const target = new URL('https://provider.example/v1?key=old&alt=sse');
    const headers = { authorization: 'Bearer old', 'x-api-key': 'old', 'x-goog-api-key': 'old' };
    credentialFromEnv(provider, { [variable]: 'fixture' })({ provider, target }, headers);
    assert.deepEqual(headers, { [header]: expected });
    if (provider === 'gemini') assert.equal(target.search, '?alt=sse');
  }
});
