# ShuntAI

The edge circuit breaker & budget firewall for AI agents and MCP.

Shunt sits between an agent and its model provider or MCP server. It can stop a repeated tool call or reject a request that would exceed a spend cap before it reaches the upstream. Published measurements cover warm dispatch on a single-host prototype and in Cloudflare staging. [Measured latency and test conditions](docs/latency.md)

## Quickstart

Run these commands from the directory containing `distribution.json` (`oss/` in the monorepo or the root of the extracted source ZIP). Use Node.js 22.18 or newer and npm. The demo starts its own loopback proxy and simulated OpenAI provider with synthetic credentials.

```sh
npm ci --prefix packages/typescript
npm --prefix packages/typescript run build
node examples/run-provider.mjs openai
```

```text
[OpenAI] Hello
[OpenAI] OpenAI rate limit (HTTP 429)
[OpenAI] Shunt HTTP 429 shunt_budget_exceeded
```

The first call streams text. The second reaches the provider, which returns its own rate limit. Both calls consume the proxy's two-request budget. Shunt rejects the third call locally. Check `error.code` to distinguish a Shunt decision from a provider's HTTP 429. [Provider examples](examples/README.md)

## Open-source tools

The SDKs, local proxy, Docker build and examples ship together as MIT-licensed source.

| What you want to do | Where to start |
| --- | --- |
| Route a provider SDK through Shunt with a tenant and agent ID | [TypeScript · @shuntai/sdk](packages/typescript/README.md) or [Python · shuntai](packages/python/README.md) |
| Run a local gateway with an in-memory repetition window and a fixed charge per LLM request | [Node.js CLI](cli/README.md) and [example rules](cli/rules.example.json) |
| Run the same proxy in a container with mounted rules | [Docker build and smoke test](docker/README.md) |
| Stream from OpenAI or Anthropic and handle a budget denial | [Runnable provider examples](examples/README.md) |
| Connect Claude Desktop or Cursor and see the fifth identical tool call denied | [MCP configuration and echo tool](examples/mcp/README.md) |

The [HTTP contract](contracts/http-v1.json) defines the OpenAI, Anthropic, Gemini and MCP routes, headers and decision codes. The [fixture exchanges](contracts/fixtures-v1.json) record representative requests and responses. For example, HTTP 429 with `shunt_loop_detected` identifies a repetition rule. To inspect a recorded budget denial offline, run `python examples/read_decision.py budget-exceeded`.

## Cloud controls

In a Shunt Cloud workspace, owners issue, rotate and revoke scoped keys. They can set tenant and agent spend caps per UTC hour, day or month and publish loop thresholds. The dashboard shows settled spend, reserved and estimated ceilings, blocked calls and audit events for the selected tenant or agent.

Linked owners and operators can act on a Slack or Telegram incident with **Kill Agent**, **Allow 10m** or **Reset Loop**. The temporary override keeps spend caps in effect. Workspace roles, persistent policies, the audit dashboard, chat alerts and billing belong to the managed service. The local CLI reads its own rules file and resets its counters on restart.

## Build the public distribution

Use Python 3.9 or newer to build and check the archive from this directory. These commands use the Python standard library.

```sh
python build.py
python -m unittest discover -s tests -v
```

`dist/shuntai-source.zip` contains the files listed in the [distribution manifest](distribution.json). Extract it to run the same quickstart or rebuild the archive. For the npm package and Python wheel, follow the build instructions in the SDK guides above. [MIT license](LICENSE) · [Machine-readable index](llms.txt)
