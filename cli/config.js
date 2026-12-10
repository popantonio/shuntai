import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { parseArgs } from 'node:util';
import { isJsonObject } from './json.js';
import { credentialFromEnv } from './credentials.js';

function fields(object, allowed, label) {
  if (!isJsonObject(object)) throw new Error(`${label} must be an object`);
  const extra = Object.keys(object).find(key => !allowed.includes(key));
  if (extra !== undefined) throw new Error(`unrecognized field in ${label}: ${extra}`);
}

function integer(value, name, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value)) throw new Error(`${name} must be a safe integer`);
  if (value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function rulesFrom(object) {
  fields(object, ['exactLimit', 'windowMs', 'budget'], 'rules');
  const { exactLimit = 5, windowMs = 60_000, budget } = object;
  integer(exactLimit, 'exactLimit', 1, 128);
  integer(windowMs, 'windowMs', 1);
  if (budget !== undefined) {
    fields(budget, ['capMicros', 'requestCostMicros'], 'budget');
    integer(budget.capMicros, 'budget.capMicros', 0);
    integer(budget.requestCostMicros, 'budget.requestCostMicros', 1);
  }
  return { exactLimit, windowMs, budget };
}

function readRules(path) {
  if (path === undefined) return rulesFrom({});
  const source = readFileSync(path, 'utf8');
  let object;
  try { object = JSON.parse(source); }
  catch { throw new Error('rules file must contain valid JSON'); }
  return rulesFrom(object);
}

function upstreamURL(value) {
  if (!URL.canParse(value)) throw new Error('--upstream requires an absolute HTTP or HTTPS URL');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || [url.username, url.password, url.search, url.hash].some(Boolean)) {
    throw new Error('--upstream requires HTTP or HTTPS without credentials, query or fragment');
  }
  return url;
}

export function options(args) {
  const { values } = parseArgs({ args, options: {
    bind: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '8787' },
    upstream: { type: 'string', default: 'http://127.0.0.1:8000' },
    rules: { type: 'string' }, 'credential-from-env': { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return { help: true };
  if (!isIP(values.bind) && values.bind !== 'localhost') throw new Error('--bind requires an IP address or localhost');
  if (!/^\d+$/.test(values.port)) throw new Error('--port requires a decimal port number');
  return { bind: values.bind, port: integer(Number(values.port), '--port', 0, 65535),
    upstream: upstreamURL(values.upstream), rules: readRules(values.rules),
    authorize: credentialFromEnv(values['credential-from-env']) };
}
