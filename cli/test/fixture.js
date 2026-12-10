import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const cli = fileURLToPath(new URL('../shunt.js', import.meta.url));
export const fixtures = JSON.parse(await readFile(new URL('../../contracts/fixtures-v1.json', import.meta.url), 'utf8'));

export async function upstreamFixture(t, handle) {
  const server = createServer(handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

export async function rulesFile(t, contents) {
  const directory = await mkdtemp(join(tmpdir(), 'shunt-local-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'rules.json');
  await writeFile(path, contents);
  return path;
}

export async function startProxy(t, upstream, rules) {
  const args = [cli, '--port', '0', '--upstream', upstream];
  if (rules) args.push('--rules', await rulesFile(t, JSON.stringify(rules)));
  const env = { ...process.env };
  delete env.SHUNT_API_KEY;
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => { child.kill(); await closed; });
  const lines = createInterface({ input: child.stdout });
  const [line] = await Promise.race([once(lines, 'line'), closed.then(() => { throw new Error('Proxy exited before listening'); })]);
  lines.close();
  const match = /^Listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
  if (!match) throw new Error('Proxy did not bind to loopback');
  return match[1];
}

export function post(origin, path, body, headers = {}) {
  return fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body) });
}
