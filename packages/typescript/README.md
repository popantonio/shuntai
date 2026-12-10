# @shuntai/sdk

Use your provider's Node.js client through a Shunt gateway with a tenant and agent scope. The transport adds the three Shunt headers to each outgoing request. The provider client keeps control of authentication, response parsing, abort signals and streaming.

## Configure a client

Set `SHUNT_API_KEY` in the server process environment. Keep the provider key in the environment variable used by its own client. Supply the full provider base URL, including any gateway path prefix. OpenAI chat uses `/openai/v1`. Anthropic messages use `/anthropic`, since its client adds `/v1/messages`.

```ts
import OpenAI from 'openai';
import { createShunt, getShuntDecision } from '@shuntai/sdk';

const shunt = createShunt({
  baseURL: 'https://gateway.example/openai/v1',
  tenantId: 'demo-tenant',
  agentId: 'demo-agent',
});
const client = new OpenAI({ ...shunt, maxRetries: 0 });

try {
  const stream = await client.chat.completions.create({
    model: 'gpt-4.1-mini',
    messages: [{ role: 'user', content: 'Hello' }],
    stream: true,
  });
  for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta.content ?? '');
} catch (error) {
  const denial = getShuntDecision(error);
  if (!denial) throw error;
  process.stderr.write(denial.body.error.code + '\n');
}
```

With Anthropic, pass the same two transport options to `new Anthropic({ ...shunt, maxRetries: 0 })` using its provider base URL. Setting `maxRetries: 0` lets the application handle the first 429 immediately. Omitting it keeps the provider SDK's retry behavior.

## Handle decisions

`getShuntDecision(error)` accepts an exception from either provider SDK. For raw HTTP, call `parseShuntDecision(response.status, body)` with a parsed JSON error body. Both return a typed `ShuntDenial` for the combinations below and `undefined` for other errors, including upstream rate limits.

| HTTP status | Public error code |
| --- | --- |
| 429 | `shunt_budget_exceeded` |
| 429 | `shunt_loop_detected` |
| 451 | `shunt_agent_killed` |

The package exports its transport only for Node.js. The transport reads the current key at request time, confines requests to the configured provider base URL and rejects redirects. HTTPS is required outside loopback.

## Build and test from source

Use Node.js 22 or newer and npm in this package directory. The smoke tests in the standalone source distribution start a loopback fixture server and use the official provider SDKs as development dependencies.

```sh
npm ci
npm test
npm pack
```

The tarball includes compiled ESM, TypeScript declarations, this README and the MIT license. The installed transport uses Node's built-in Fetch API and has no runtime dependencies.
