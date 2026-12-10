# Call an MCP tool through Shunt from Claude Desktop or Cursor

The fixture exposes one tool, `echo`, which returns its `text` argument. Both clients connect through the local Shunt proxy at `http://127.0.0.1:8787/mcp/fixture`. The two configurations use the same tenant and distinct agent IDs, so each client can reproduce the loop independently.

## Start the fixture

From the public distribution root (the directory containing `distribution.json`), use Node.js 22.18 or newer and npm.

```sh
npm ci --prefix examples/mcp
npm --prefix examples/mcp start
```

Keep that terminal open. The command starts the proxy on port 8787 and a stateless MCP server on a separate loopback port. The server replies to HTTP POST requests using Server-Sent Events (SSE). The local proxy accepts the sample credentials.

## Claude Desktop

1. Open **Settings → Developer → Edit Config**. Merge the `shunt-fixture` entry from [claude_desktop_config.json](claude_desktop_config.json) into the existing `mcpServers` object.
2. Replace `/absolute/path/to/examples/mcp/bridge.mjs` with the absolute path to the installed [bridge](bridge.mjs). Windows accepts forward slashes in this JSON path. If Desktop cannot find Node, set `command` to the absolute path printed by `node -p "process.execPath"`.
3. Keep the fixture values in `env`. Fully quit and reopen Claude Desktop, then look for `echo` in the tools for `shunt-fixture`.

Desktop launches the configured process over stdio. The bridge lists and calls tools over Streamable HTTP and decodes SSE responses for Desktop. It forwards the configured Shunt key, tenant and agent. [Claude Desktop local server setup](https://modelcontextprotocol.io/docs/develop/connect-local-servers)

## Cursor

1. Merge the `shunt-fixture` entry from [cursor.mcp.json](cursor.mcp.json) into your project's `.cursor/mcp.json`.
2. Fully quit Cursor, then launch it with `SHUNT_API_KEY` set to the synthetic value `fixture-cursor-key`. On macOS or Linux, run `SHUNT_API_KEY=fixture-cursor-key cursor .`. In PowerShell, run `$env:SHUNT_API_KEY = 'fixture-cursor-key'` followed by `cursor .`.
3. Open Cursor's MCP settings, enable `shunt-fixture` and check its tool list for `echo`. Cursor connects directly to the configured HTTP URL and expands `${env:SHUNT_API_KEY}` in the request header. [Cursor MCP configuration](https://cursor.com/docs/context/mcp)

For a hosted gateway, use its HTTPS `/mcp/<granted-alias>` URL and supply your own key, tenant and agent through private client settings. Keep the example files in source control populated with placeholders.

## Reproduce the fifth-call denial

In either client ask: “Use the shunt-fixture echo tool five times in sequence with the text `hello` each time. Report each tool result.” Approve the calls if prompted. The client lists tools with `tools/list` and sends a fresh JSON-RPC ID for each `tools/call`. One call looks like this:

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"text":"hello"}}}
```

Within the default 60-second window, calls 1–4 return `hello`. On call 5 the proxy returns **HTTP 429** with `error.code` equal to **`shunt_loop_detected`** before the tool executes. Claude's bridge reports the HTTP error as a JSON-RPC error over stdio. A call with `text` set to `changed` succeeds immediately. Restart the fixture or let the window expire after the last attempt to repeat the original sequence.

To reproduce the sequence without relying on a model to make five separate calls, run this from the same distribution root:

```sh
npm --prefix examples/mcp test
```

The check reads both configuration files, substitutes a free loopback port and resolves the Desktop bridge path. An MCP SDK client runs each configured transport, checks tool discovery and all five attempts, and counts executions at the upstream tool. It runs offline after installation, independently of any open desktop app.
