export class LocalError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const providers = [
  ['openai', /^\/openai\/v1\/chat\/completions$/],
  ['anthropic', /^\/anthropic\/v1\/messages$/],
  ['gemini', /^\/gemini\/v1(?:beta)?\/models\/[\w.-]+:(?:generateContent|streamGenerateContent)$/],
  ['mcp', /^\/mcp\/[\w.-]+$/],
];

export function routeRequest(request, upstream) {
  const [path] = request.url.split('?', 1);
  const match = providers.find(([, pattern]) => pattern.test(path));
  if (!match) {
    throw new LocalError(404, 'shunt_route_not_found', 'Unsupported proxy route.');
  }
  const [provider] = match;
  const methods = provider === 'mcp' ? ['POST', 'GET', 'DELETE'] : ['POST'];
  if (!methods.includes(request.method)) throw new LocalError(405, 'shunt_method_not_allowed', 'Unsupported method.');
  const target = new URL(upstream);
  if (provider !== 'mcp') target.pathname = target.pathname.replace(/\/$/, '') + path.slice(provider.length + 1);
  target.search = request.url.slice(path.length);
  return { provider, path, target };
}

export function scopeFor(headers) {
  return ['x-shunt-tenant-id', 'x-shunt-agent-id'].map(name => {
    const id = headers[name] ?? 'local';
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) {
      throw new LocalError(400, 'shunt_invalid_scope', 'Invalid local tenant or agent ID.');
    }
    return id;
  });
}
