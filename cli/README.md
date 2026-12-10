# Local proxy

Run the standalone development proxy with Node.js 22 or newer. It uses Node's standard library. The default listener is `127.0.0.1:8787` and the default upstream is `http://127.0.0.1:8000`. A local provider or mock at that address is sufficient.

From the extracted distribution root, run

```sh
node cli/shunt.js --rules cli/rules.example.json
```

Set the provider client's base URL to the listener plus its provider prefix, for example `http://127.0.0.1:8787/openai/v1`. The client supplies its usual provider credentials at runtime. Optional `X-Shunt-Tenant-Id` and `X-Shunt-Agent-Id` headers partition loop detection. Omitted IDs default to `local`. The CLI strips Shunt headers before forwarding and requires no Shunt key.

## Listener and upstream

| Option | Meaning |
| --- | --- |
| `--bind IP` | Listen on this address. An explicit `0.0.0.0` exposes the unauthenticated development proxy on all IPv4 interfaces. |
| `--port PORT` | Set the listening port. Use `0` to print an allocated port. |
| `--upstream URL` | Select one HTTP or HTTPS provider endpoint for the process. Supply credentials in requests. |
| `--rules FILE` | Read a static JSON rules file at startup. |
| `--credential-from-env PROVIDER` | Read the selected provider's key at startup and use it on matching requests to the configured upstream. The choices are `openai` (`OPENAI_API_KEY`), `anthropic` (`ANTHROPIC_API_KEY`) and `gemini` (`GEMINI_API_KEY`). By default the client supplies its own provider credentials. |

For example, `node cli/shunt.js --upstream https://api.openai.com` forwards `/openai/v1/chat/completions` to `/v1/chat/completions` on that host. Use a separate instance for each upstream. For LLM requests the proxy replaces the provider prefix with the configured upstream base path. MCP requests go to the exact configured endpoint path. The query string and provider response stream pass through. The accepted paths and methods are listed in the [public HTTP contract](../contracts/http-v1.json).

## Local rules

The [example rules](rules.example.json) set a process-wide cap of 10,000 microdollars and a static charge of 1,000 microdollars per admitted LLM request. One microdollar is one millionth of a US dollar. Choose a charge appropriate to your local workload. This models spend using a fixed amount per request, independently of provider token usage or invoices.

| Field | Default and behavior |
| --- | --- |
| `exactLimit` | `5`. The fifth matching attempt in the window receives HTTP 429 with `shunt_loop_detected`. Accepts integers from 1 to 128. |
| `windowMs` | `60000`. Positive integer duration of the sliding window in milliseconds. |
| `budget.capMicros` | Omit the `budget` object for unlimited spend. A zero cap denies all billable requests. |
| `budget.requestCostMicros` | Required positive integer when a budget is configured. MCP requests cost zero. |

Admission checks the remaining cap and loop window before contacting the upstream. A request that exactly fits the remaining cap is allowed. A request that would exceed it receives HTTP 429 with `shunt_budget_exceeded`. Concurrent requests share the same balance. A forwarded request consumes its configured charge even if the provider returns an error. Locally denied calls consume nothing.

Loop detection stores hashes of the scope, route and normalized request. JSON key order, LLM streaming options and top-level `metadata` do not affect a match. MCP `tools/call` compares the alias, tool name and arguments independently of the JSON-RPC ID. Denied repeats also count until they expire. The process tracks up to 4,096 live fingerprints. At capacity, a new fingerprint receives HTTP 503 until a slot expires. JSON request bodies are limited to 4 MiB. Restarting clears the window and restores the static budget.

## Run the offline fixture

```sh
node --test cli/test/*.test.js
```

The tests start the CLI and a loopback mock provider. They verify the fifth repeat, a shared cap under concurrent requests, scoped credentials, streaming, MCP tool arguments and invalid rules. Denial bodies are checked against the [public fixture exchanges](../contracts/fixtures-v1.json).
