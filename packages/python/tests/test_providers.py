import os
import unittest
from unittest.mock import patch

import anthropic
import openai
from gateway import gateway
from shuntai import Shunt, get_shunt_decision

KEY = "fixture-shunt-credential"
PROVIDER_KEY = "fixture-provider-credential"
SCOPE = {"tenant_id": "tenant-fixture", "agent_id": "agent-fixture"}


def openai_client(origin):
    shunt = Shunt(origin + "/openai/v1", **SCOPE)
    return openai.OpenAI(api_key=PROVIDER_KEY, base_url=shunt.base_url, http_client=shunt.http_client(), max_retries=0)


def anthropic_client(origin):
    shunt = Shunt(origin + "/anthropic", **SCOPE)
    return anthropic.AsyncAnthropic(api_key=PROVIDER_KEY, base_url=shunt.base_url,
                                    http_client=shunt.async_http_client(), max_retries=0)


@patch.dict(os.environ, {"SHUNT_API_KEY": KEY})
class OpenAITests(unittest.TestCase):
    def test_scoped_chat_preserves_the_native_response(self):
        with gateway("openai-success") as (origin, exchange), openai_client(origin) as client:
            result = client.chat.completions.create(**exchange.request["body"])
        self.assertEqual(result.choices[0].message.content, "Hello")
        (path, headers, body), = exchange.received
        self.assertEqual((path, body), (exchange.request["path"], exchange.request["body"]))
        self.assertEqual(headers["Authorization"], f"Bearer {PROVIDER_KEY}")
        self.assertEqual(headers["X-Shunt-Api-Key"], KEY)
        self.assertEqual(headers["X-Shunt-Tenant-Id"], SCOPE["tenant_id"])
        self.assertEqual(headers["X-Shunt-Agent-Id"], SCOPE["agent_id"])

    def test_first_native_stream_event_arrives_before_the_last_is_sent(self):
        with (
            gateway("openai-stream") as (origin, exchange),
            openai_client(origin) as client,
            client.chat.completions.create(**exchange.request["body"]) as stream,
        ):
            first = next(stream)
            self.assertEqual(first.choices[0].delta.content, "Hello")
            self.assertFalse(exchange.stream_timed_out)
            exchange.finish_stream.set()
            self.assertEqual(list(stream), [])

    def test_native_errors_and_logs_exclude_the_shunt_key(self):
        for case in ("budget-exceeded", "loop-detected", "agent-killed", "provider-rate-limit"):
            with self.subTest(case=case), gateway(case) as (origin, exchange), openai_client(origin) as client:
                with self.assertLogs("openai", level="DEBUG") as logs, self.assertRaises(openai.APIStatusError) as failed:
                    client.chat.completions.create(**exchange.request["body"])
                error = failed.exception
                self.assertNotIn("x-shunt-api-key", error.request.headers)
                diagnostics = repr(error) + repr(logs.output)
                for secret in (KEY, PROVIDER_KEY):
                    self.assertNotIn(secret, diagnostics)
                self.assertEqual(error.status_code, exchange.response["status"])
                denial = get_shunt_decision(error)
                if case == "provider-rate-limit":
                    self.assertIsNone(denial)
                    self.assertEqual(error.response.headers["retry-after"], "3")
                else:
                    self.assertEqual(denial.code, exchange.response["body"]["error"]["code"])
                    self.assertEqual(denial.message, exchange.response["body"]["error"]["message"])
                    self.assertEqual(denial.status, error.status_code)


class AsyncProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_anthropic_success(self):
        with patch.dict(os.environ, {"SHUNT_API_KEY": KEY}), gateway("anthropic-success") as (origin, exchange):
            async with anthropic_client(origin) as client:
                result = await client.messages.create(**exchange.request["body"])
            self.assertEqual(result.content[0].text, "Hello")
            (path, headers, _), = exchange.received
            self.assertEqual(path, exchange.request["path"])
            self.assertIn(PROVIDER_KEY, (headers["x-api-key"], (headers["authorization"] or "").removeprefix("Bearer ")))
            self.assertEqual(headers["x-shunt-api-key"], KEY)

    async def test_native_anthropic_denial(self):
        with patch.dict(os.environ, {"SHUNT_API_KEY": KEY}), gateway("agent-killed") as (origin, exchange):
            async with anthropic_client(origin) as client:
                with self.assertRaises(anthropic.APIStatusError) as failed:
                    await client.messages.create(model="fixture-model", max_tokens=8, messages=[{"role": "user", "content": "Hello"}])
            error = failed.exception
            self.assertNotIn("x-shunt-api-key", error.request.headers)
            self.assertEqual(get_shunt_decision(error).code, exchange.response["body"]["error"]["code"])

    async def test_async_openai_stream(self):
        with patch.dict(os.environ, {"SHUNT_API_KEY": KEY}), gateway("openai-stream") as (origin, exchange):
            shunt = Shunt(origin + "/openai/v1", **SCOPE)
            async with openai.AsyncOpenAI(base_url=shunt.base_url, http_client=shunt.async_http_client(),
                                          api_key=PROVIDER_KEY, max_retries=0) as client:
                stream = await client.chat.completions.create(**exchange.request["body"])
                async with stream:
                    first = await anext(stream)
                    self.assertEqual(first.choices[0].delta.content, "Hello")
                    self.assertFalse(exchange.stream_timed_out)
                    exchange.finish_stream.set()
                    self.assertEqual([event async for event in stream], [])
