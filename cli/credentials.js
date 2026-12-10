const providers = new Map([
  ['openai', { variable: 'OPENAI_API_KEY', header: 'authorization', prefix: 'Bearer ' }],
  ['anthropic', { variable: 'ANTHROPIC_API_KEY', header: 'x-api-key', prefix: '' }],
  ['gemini', { variable: 'GEMINI_API_KEY', header: 'x-goog-api-key', prefix: '' }],
]);

function readKey(env, variable) {
  const key = env[variable];
  if (!key || !/^[!-~]+$/.test(key)) throw new Error(`Set a valid ${variable} at runtime`);
  return key;
}

// Only an explicitly selected provider may use a credential from the proxy process.
export function credentialFromEnv(provider, env = process.env) {
  if (provider === undefined) return undefined;
  const spec = providers.get(provider);
  if (!spec) throw new Error('--credential-from-env requires openai, anthropic or gemini');
  const key = readKey(env, spec.variable);
  return (route, headers) => {
    if (route.provider !== provider) return;
    delete headers.authorization;
    delete headers['x-api-key'];
    delete headers['x-goog-api-key'];
    if (provider === 'gemini') route.target.searchParams.delete('key');
    headers[spec.header] = spec.prefix + key;
  };
}
