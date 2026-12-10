import { createHash } from 'node:crypto';
import { isJsonObject } from './json.js';

// JSON object keys are unordered. Array order and nested argument values are significant.
function sortedKeys(_key, value) {
  if (!isJsonObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

export function fingerprint(scope, route, payload) {
  let content;
  if (route.provider === 'mcp') {
    if (payload?.method !== 'tools/call') return undefined;
    content = [payload.params?.name, payload.params?.arguments];
  } else {
    const { stream: _stream, stream_options: _options, metadata: _metadata, ...significant } = payload;
    content = significant;
  }
  const normalized = JSON.stringify([scope, route.path, content], sortedKeys);
  return createHash('sha256').update(normalized).digest('hex');
}

class RecentRequests {
  #entries = new Map();

  observe(key, now, { exactLimit, windowMs }) {
    const since = now - windowMs;
    // Entries stay in last-seen order, so expiration visits only the oldest keys.
    for (const [digest, times] of this.#entries) {
      if (times.at(-1) > since) break;
      this.#entries.delete(digest);
    }
    const previous = this.#entries.get(key);
    if (!previous && this.#entries.size >= 4096) return 'capacity';
    const times = (previous ?? []).filter(time => time > since);
    times.push(now);
    if (times.length > exactLimit) times.shift();
    this.#entries.delete(key);
    this.#entries.set(key, times);
    return times.length >= exactLimit ? 'loop' : undefined;
  }
}

export function createPolicy(rules) {
  const recent = new RecentRequests();
  let remaining = rules.budget?.capMicros ?? Infinity;
  // Synchronous admission commits the charge before another request can be admitted.
  return function admit(route, key, now = performance.now()) {
    const cost = route.provider === 'mcp' ? 0 : rules.budget?.requestCostMicros ?? 0;
    if (cost > remaining) return 'budget';
    const denial = key && recent.observe(key, now, rules);
    if (denial) return denial;
    remaining -= cost;
    return undefined;
  };
}
