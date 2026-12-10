import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream';
import { isJsonObject } from './json.js';
import { createPolicy, fingerprint } from './policy.js';
import { LocalError, routeRequest, scopeFor } from './routes.js';

const denials = {
  loop: new LocalError(429, 'shunt_loop_detected', 'A request loop was detected.'),
  budget: new LocalError(429, 'shunt_budget_exceeded', 'The configured budget has been exceeded.'),
  capacity: new LocalError(503, 'shunt_local_capacity', 'The local repetition window is full.'),
};
const unavailable = new LocalError(502, 'shunt_upstream_unavailable', 'The upstream request could not be completed.');
const hopByHop = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te',
  'trailer', 'transfer-encoding', 'upgrade', 'host', 'forwarded', 'via', 'proxy-connection'];

function forwardHeaders(headers) {
  const excluded = new Set([...hopByHop, ...(headers.connection ?? '').toLowerCase().split(',').map(s => s.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([key]) =>
    !excluded.has(key) && !/^(?:x-shunt-|x-forwarded-|cf-)/.test(key)));
}

function reply(response, error) {
  if (response.destroyed || response.writableEnded) return;
  if (response.headersSent) { response.destroy(); return; }
  response.writeHead(error.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
}

async function requestBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new LocalError(413, 'shunt_request_too_large', 'Request exceeds 4 MiB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function requestKey(scope, route, body) {
  try {
    const payload = JSON.parse(body);
    if (isJsonObject(payload)) return fingerprint(scope, route, payload);
  } catch { /* Invalid or excessively nested JSON is rejected before dispatch. */ }
  throw new LocalError(400, 'shunt_invalid_request', 'Expected a JSON request object.');
}

function dispatch(request, response, target, { body, headers }) {
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  if (body.length || request.method === 'POST') headers['content-length'] = String(body.length);
  const call = send(target, { method: request.method, headers }, upstream => {
    if ([301, 302, 303, 307, 308].includes(upstream.statusCode)) {
      upstream.destroy();
      reply(response, unavailable);
      return;
    }
    response.writeHead(upstream.statusCode, forwardHeaders(upstream.headers));
    pipeline(upstream, response, () => { /* pipeline closes both sides on disconnect. */ });
  });
  response.once('close', () => call.destroy());
  call.on('error', () => reply(response, unavailable));
  call.end(body);
}

export function createProxy({ upstream, rules, authorize }) {
  const admit = createPolicy(rules);
  return createServer(async (request, response) => {
    try {
      const route = routeRequest(request, upstream);
      const scope = scopeFor(request.headers);
      const body = await requestBody(request);
      const key = request.method === 'POST' ? requestKey(scope, route, body) : undefined;
      if (response.destroyed) return;
      const denied = admit(route, key);
      if (denied) { reply(response, denials[denied]); return; }
      const headers = forwardHeaders(request.headers);
      authorize?.(route, headers);
      dispatch(request, response, route.target, { body, headers });
    } catch (error) {
      request.resume();
      reply(response, error instanceof LocalError ? error : unavailable);
    }
  });
}
