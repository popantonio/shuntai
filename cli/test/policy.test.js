import assert from 'node:assert/strict';
import test from 'node:test';
import { options, rulesFrom } from '../config.js';
import { createPolicy, fingerprint } from '../policy.js';

const route = { path: '/openai/v1/chat/completions', provider: 'openai' };

test('the sliding window expires individual hits and loop denials spend nothing', () => {
  const admit = createPolicy(rulesFrom({ exactLimit: 3, windowMs: 10, budget: { capMicros: 3, requestCostMicros: 1 } }));
  assert.equal(admit(route, 'a', 0), undefined);
  assert.equal(admit(route, 'a', 5), undefined);
  assert.equal(admit(route, 'a', 8), 'loop');
  assert.equal(admit(route, 'a', 10), 'loop');
  assert.equal(admit(route, 'a', 18), undefined);
  assert.equal(admit(route, 'b', 25), 'budget');
});

test('exact fingerprints preserve meaningful payload and scope differences', () => {
  const hash = (body, tenant = 'tenant') => fingerprint([tenant, 'agent'], route, body);
  assert.equal(hash({ a: [1, 2], b: 1 }), hash({ b: 1, a: [1, 2], stream: true }));
  assert.notEqual(hash({ a: [1, 2] }), hash({ a: [2, 1] }));
  assert.notEqual(hash({}), hash({}, 'other'));
  assert.equal(fingerprint([], { provider: 'mcp' }, { method: 'tools/list' }), undefined);
});

test('a full window keeps active fingerprints and frees expired slots', () => {
  const admit = createPolicy(rulesFrom({ exactLimit: 2, windowMs: 100 }));
  for (let i = 0; i < 4096; i++) assert.equal(admit(route, String(i), 0), undefined);
  assert.equal(admit(route, 'new', 99), 'capacity');
  assert.equal(admit(route, '0', 99), 'loop');
  assert.equal(admit(route, 'new', 100), undefined);
});

test('configuration defaults to loopback and rejects invalid flags or rules', () => {
  const config = options([]);
  assert.equal(config.bind, '127.0.0.1');
  assert.equal(config.upstream.host, '127.0.0.1:8000');
  assert.deepEqual(config.rules, { exactLimit: 5, windowMs: 60000, budget: undefined });
  for (const invalid of [null, [], { cap: 2 }, { windowMs: null }, { exactLimit: 0 }, { budget: {} },
    { budget: { capMicros: -1, requestCostMicros: 1 } }, { budget: { capMicros: 1, requestCostMicros: 0.1 } }]) {
    assert.throws(() => rulesFrom(invalid));
  }
  for (const args of [['--port', '65536'], ['--bind', 'invalid'], ['--upstream', 'file:///local'], ['--unknown']]) {
    assert.throws(() => options(args));
  }
});
