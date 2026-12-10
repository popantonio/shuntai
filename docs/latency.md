# Measured latency

The benchmark reports the 95th percentile of **added dispatch time** for warm traffic. Each sample pairs a request through Shunt with a direct request to the same controlled streaming upstream. For each pair, subtract the direct time to upstream arrival from the proxied time to upstream arrival, then take p95 across the differences. Time to the client's first response byte is a separate measurement.

## Results from December 3, 2026

Values below are warm p95 added dispatch in milliseconds. The columns give the number of concurrent requests. LLM and MCP responses both used Server-Sent Events.

| Environment | LLM ×1 | LLM ×8 | MCP ×1 | MCP ×8 |
| --- | ---: | ---: | ---: | ---: |
| Single-host prototype, Windows | 0.362 | 0.397 | 0.282 | 0.229 |
| Single-host prototype, Docker Linux | 0.592 | 0.359 | 0.231 | 0.376 |
| Cloudflare staging, Bucharest (OTP), decision RPC confirmation | 12 | 28 | 13 | 24 |

**Single host.** Node.js 24.22.0 ran the regional authority prototype with the ingress and SQLite policy store on the same host. Both paths used one loopback HTTP listener, which measured dispatch at the upstream callback. The run alternated which path went first, discarded four warm-up batches and measured 96 batches per workload and concurrency. Policy evaluation succeeded for all 1,728 measured pairs on each host. At concurrency 8 on Linux, the LLM p95 for added dispatch was 0.359 ms and the p95 for added first byte was 11.56 ms.

**Hosted staging.** The 96-batch confirmation used Bucharest ingress, automatic authority placement, an RPC to a SQLite-backed Durable Object for admission, a private streaming origin and asynchronous D1 audit. Dispatch timestamps were recorded in whole milliseconds. Of 1,728 pairs, 1,725 completed with healthy policy and three cold pairs were excluded. These measurements describe the regional authority implementations. The local CLI quickstart exercises policy behavior with a simulated provider.
