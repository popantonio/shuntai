import { env } from 'node:process';

export { getShuntDecision, parseShuntDecision } from './decisions.js';
export type { ShuntDenial } from '../contract.js';

export interface ShuntOptions {
  /** Full provider base URL on the Shunt gateway. */
  baseURL: string;
  tenantId: string;
  agentId: string;
}

function supportsGatewayProtocol(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function providerBase(value: string): URL {
  if (!URL.canParse(value)) throw new TypeError('Expected an absolute provider base URL.');
  const url = new URL(value);
  if ([url.username, url.password, url.search, url.hash].some(Boolean)) {
    throw new TypeError('Expected an absolute provider base URL without credentials, query or fragment.');
  }
  if (!supportsGatewayProtocol(url)) throw new TypeError('Use HTTPS for the provider base URL or HTTP on loopback.');
  return url;
}

function scopeId(value: string): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)) {
    throw new TypeError('Expected a valid Shunt tenant and agent ID.');
  }
  return value;
}

/** Options shared by server-side provider clients that accept baseURL and fetch. */
export function createShunt({ baseURL, tenantId, agentId }: ShuntOptions): { baseURL: string; fetch: typeof fetch } {
  const base = providerBase(baseURL);
  const providerURL = base.origin + base.pathname.replace(/\/+$/, '');
  const tenant = scopeId(tenantId);
  const agent = scopeId(agentId);
  return {
    baseURL: providerURL,
    async fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const destination = url.origin + url.pathname;
      if (destination !== providerURL && !destination.startsWith(providerURL + '/')) {
        throw new TypeError('Request is outside the configured Shunt provider base URL.');
      }
      const key = env.SHUNT_API_KEY;
      if (!key || !/^[!-~]+$/.test(key)) throw new Error('Set a valid SHUNT_API_KEY on the server.');
      request.headers.set('X-Shunt-Api-Key', key);
      request.headers.set('X-Shunt-Tenant-Id', tenant);
      request.headers.set('X-Shunt-Agent-Id', agent);
      return globalThis.fetch(request, { redirect: 'error' });
    },
  };
}
