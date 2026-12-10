#!/usr/bin/env node
import { options } from './config.js';
import { createProxy } from './proxy.js';

function main() {
  const config = options(process.argv.slice(2));
  if (config.help) {
    console.log('Usage: node shunt.js [--bind IP] [--port PORT] [--upstream URL] [--rules FILE] ' +
      '[--credential-from-env openai|anthropic|gemini]\n' +
      'Defaults: --bind 127.0.0.1 --port 8787 --upstream http://127.0.0.1:8000');
    return;
  }
  const server = createProxy(config);
  server.on('error', error => { console.error(`Local proxy: ${error.code ?? 'server error'}`); process.exitCode = 1; });
  const stop = () => { server.close(); server.closeAllConnections(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.listen(config.port, config.bind, () => {
    const { address, family, port } = server.address();
    console.log(`Listening on http://${family === 'IPv6' ? '[' + address + ']' : address}:${port}`);
  });
}

try { main(); }
catch (error) { console.error(`Local proxy: ${error.message}`); process.exitCode = 1; }
