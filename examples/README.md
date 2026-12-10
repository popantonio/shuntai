# Stream through Shunt with OpenAI or Anthropic

The [OpenAI TypeScript example](../packages/typescript/examples/openai.ts) and [Anthropic Python example](anthropic_stream.py) each send one streaming request. Both use a Shunt transport with the official provider SDK and print text as it arrives.

## Run against fixtures

Start in the directory containing `distribution.json` (`oss/` in the monorepo or the root of the extracted source ZIP). The fixture runner needs Node.js 22.18 or newer. Install dependencies for the example you want to run.

**OpenAI** requires npm. Build the public TypeScript SDK and run the example with the locked OpenAI client.

```sh
npm ci --prefix packages/typescript
npm --prefix packages/typescript run build
node examples/run-provider.mjs openai
```

**Anthropic** requires Python 3.11 or newer. Create a virtual environment with `python -m venv .venv`. Activate it with `. .venv/bin/activate` on macOS or Linux, or `.\.venv\Scripts\Activate.ps1` in PowerShell. Then run

```sh
python -m pip install ./packages/python "anthropic==2.17.0"
node examples/run-provider.mjs anthropic
```

With both sets of dependencies installed, `node examples/run-provider.mjs` runs both examples. It uses the active `python` executable, or the interpreter specified by `PYTHON`. After installation, the runner uses loopback sockets, synthetic credentials and the shared [fixture exchanges](../contracts/fixtures-v1.json).

```text
[OpenAI] Hello
[OpenAI] OpenAI rate limit (HTTP 429)
[OpenAI] Shunt HTTP 429 shunt_budget_exceeded
[Anthropic] Hello
[Anthropic] Anthropic rate limit (HTTP 429)
[Anthropic] Shunt HTTP 429 shunt_budget_exceeded
```

For each provider the runner starts a fresh local Shunt proxy with a budget of two requests. On the first call, the fixture provider waits for the example to print the first text fragment before sending the rest. On the second, it returns a provider rate limit. On the third, Shunt denies the request before it reaches the provider. The examples disable SDK retries so each invocation makes one attempt.

## Run a single request through your gateway

Set these variables in the process environment before running the example. Supply credentials for the gateway and provider you intend to use.

| Variable | Value |
| --- | --- |
| `SHUNT_BASE_URL` | Full gateway provider base, e.g. `http://127.0.0.1:8787/openai/v1` for OpenAI or `http://127.0.0.1:8787/anthropic` for Anthropic |
| `SHUNT_API_KEY` | Shunt credential read by the public SDK |
| `SHUNT_TENANT_ID`, `SHUNT_AGENT_ID` | Tenant and agent identifiers to attach to the request |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI credential and model for the TypeScript example |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Anthropic credential and model for the Python example |

Run `node packages/typescript/examples/openai.ts` or `python examples/anthropic_stream.py`. A successful stream writes text to stdout and exits with status 0. A recognized Shunt decision writes its status and Shunt error code to stderr and exits with status 2. A provider rate limit writes the provider name and status to stderr and exits with status 3. Other errors propagate from the provider client.
