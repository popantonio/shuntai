# Local proxy image

The image runs the [local CLI](../cli/README.md) directly as the unprivileged `node` user. It listens on container port 8787. Build from the root of the extracted public source archive with a Linux Docker engine.

```sh
docker build --file docker/Dockerfile --tag shuntai/local-proxy:local .
```

The [Dockerfile](Dockerfile) pins the official Node 24 Alpine image by digest. Its build context filter selects the MIT license and the CLI runtime files. There is no dependency installation step.

## Run with mounted rules

The following command works in a POSIX shell or PowerShell from the distribution root. Set `OPENAI_API_KEY` in the host environment before starting the container. Docker passes its value at runtime. The mount supplies the [example rules](../cli/rules.example.json) read-only.

```sh
docker run --rm --read-only -p 127.0.0.1:8787:8787 -v "${PWD}/cli/rules.example.json:/rules.json:ro" --env OPENAI_API_KEY shuntai/local-proxy:local --rules /rules.json --upstream https://api.openai.com --credential-from-env openai
```

Set an OpenAI client's base URL to `http://127.0.0.1:8787/openai/v1`. The process uses the selected provider key only for matching routes to its configured upstream. For Anthropic or Gemini, choose the corresponding upstream, environment variable and provider in the [CLI options](../cli/README.md). For clients that supply their own provider headers, omit `--env` and `--credential-from-env`.

The published host port is loopback-only. For a containerized mock, use its container name on a shared Docker network as the upstream host. For a mock on the Docker Desktop host, use `host.docker.internal`. Restart the container to load changed rules and reset the in-memory budget.

## Verify the built image

```sh
python docker/smoke.py shuntai/local-proxy:local
```

The smoke test checks the inherited base layers and compares every application-layer file against this distribution. It then runs the image with a read-only filesystem, a mounted one-request budget and a synthetic runtime key. Separate mock and proxy containers communicate on an internal Docker network. The test verifies one forwarded request, a local 429 budget denial, a single upstream call and exit code 0 on SIGTERM.
