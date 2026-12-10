# shuntai

Use the synchronous or asynchronous Python client from your provider with a Shunt gateway. The transport reads `SHUNT_API_KEY` from the server environment on each request and adds the configured tenant and agent. The provider client keeps its native response types, stream iterators and exceptions.

## Configure a client

Supply the full gateway base URL for the provider. OpenAI chat uses `/openai/v1`. Anthropic adds `/v1/messages` to a base ending in `/anthropic`. Keep the provider key in the environment variable used by its own SDK.

```python
import openai
from shuntai import Shunt, get_shunt_decision

shunt = Shunt("https://gateway.example/openai/v1", tenant_id="demo", agent_id="assistant")
with openai.OpenAI(base_url=shunt.base_url, http_client=shunt.http_client(), max_retries=0) as client:
    try:
        with client.chat.completions.create(
            model="gpt-4.1-mini", messages=[{"role": "user", "content": "Hello"}], stream=True
        ) as stream:
            for event in stream:
                print(event.choices[0].delta.content or "", end="")
    except openai.APIStatusError as error:
        denial = get_shunt_decision(error)
        if denial is None:
            raise
        print(denial.status, denial.code)
```

For asynchronous calls, pass `shunt.async_http_client()` to `openai.AsyncOpenAI` or `anthropic.AsyncAnthropic` and use the provider's `async with` and `async for` interfaces. Setting `max_retries=0` makes the first HTTP 429 immediately visible.

## Decisions and credentials

`get_shunt_decision(error)` returns a typed decision with `status`, `code` and `message`. Budget and loop denials both return 429 with distinct codes, `shunt_budget_exceeded` and `shunt_loop_detected`. A killed agent returns 451 with `shunt_agent_killed`. Other errors, including upstream rate limits, return `None`. Use `parse_shunt_decision(status, body)` for a parsed JSON response from a raw HTTP client.

The transport adds the Shunt key to a private request copy for dispatch. Public HTTPX2 requests and provider exceptions retain their original request headers. HTTPS is required outside loopback, and every destination is checked against the configured gateway and path.

## Build and test from source

Use Python 3.11 or newer. From this package directory in the extracted source distribution, run the following commands in a virtual environment.

```sh
python -m pip install build
python -m build --wheel
python -m pip install dist/shuntai-0.1.0-py3-none-any.whl
python -m pip install -r requirements-test.txt
python -I -m unittest discover -s tests -v
```

The wheel uses HTTPX2. The smoke tests exercise OpenAI 3.63.0 and Anthropic 2.17.0 against a loopback fixture server using synthetic credentials.
