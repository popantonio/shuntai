import os
import unittest
from unittest.mock import patch

import httpx2
from shuntai import Shunt, get_shunt_decision, parse_shunt_decision

BASE = "https://gateway.example/openai/v1"
SCOPE = {"tenant_id": "t-1", "agent_id": "a.2"}


class ClientTests(unittest.TestCase):
    def test_scoped_copy_and_rotation(self):
        seen = []

        def capture(_, request):
            seen.append((request.headers["x-shunt-api-key"], request.headers["x-shunt-agent-id"]))
            return httpx2.Response(200)

        shunt = Shunt(BASE, **SCOPE)
        with patch.object(httpx2.HTTPTransport, "handle_request", capture), patch.dict(os.environ), shunt.http_client() as client:
            for key in ("first-private-fixture", "rotated-private-fixture"):
                os.environ["SHUNT_API_KEY"] = key
                response = client.get("status", headers={"x-shunt-agent-id": "old"})
                self.assertNotIn("x-shunt-api-key", response.request.headers)
                self.assertEqual(response.request.headers["x-shunt-agent-id"], "old")
                self.assertNotIn(key, repr(shunt))
        self.assertEqual(seen, [("first-private-fixture", "a.2"), ("rotated-private-fixture", "a.2")])

    def test_transport_failure_scrubs_its_retained_request(self):
        def fail(_, request):
            raise httpx2.ConnectError("fixture failure", request=request)

        with patch.dict(os.environ, SHUNT_API_KEY="private-fixture"), patch.object(httpx2.HTTPTransport, "handle_request", fail):
            with Shunt(BASE, **SCOPE).http_client() as client, self.assertRaises(httpx2.ConnectError) as failure:
                client.get("status")
            self.assertNotIn("x-shunt-api-key", failure.exception.request.headers)

    def test_invalid_key_and_destination_stop_before_dispatch(self):
        shunt = Shunt(BASE, **SCOPE)
        with patch.object(httpx2.HTTPTransport, "handle_request") as send, patch.dict(os.environ), shunt.http_client() as client:
            os.environ.pop("SHUNT_API_KEY", None)
            with self.assertRaisesRegex(ValueError, "valid SHUNT_API_KEY"):
                client.get("status")
            os.environ["SHUNT_API_KEY"] = "private-fixture\nvalue"
            with self.assertRaisesRegex(ValueError, "^Set a valid SHUNT_API_KEY on the server[.]$"):
                client.get("status")
            for target in ("https://other.example/openai/v1", BASE + "0", BASE + "/%2e%2e/other"):
                with self.subTest(target=target), self.assertRaisesRegex(ValueError, "outside"):
                    client.get(target)
            send.assert_not_called()

    def test_redirect_is_checked_before_a_second_send(self):
        redirect = httpx2.Response(307, headers={"location": "https://other.example/"})
        with patch.dict(os.environ, SHUNT_API_KEY="fixture"), patch.object(httpx2.HTTPTransport, "handle_request", return_value=redirect) as send:
            with Shunt(BASE, **SCOPE).http_client() as client, self.assertRaisesRegex(ValueError, "outside"):
                client.get("status", follow_redirects=True)
            self.assertEqual(send.call_count, 1)

    def test_config_errors_redact_input(self):
        for value in ("http://gateway.example/", "https://secret-user@gateway.example", BASE + "?secret-key", "relative"):
            with self.subTest(value=value), self.assertRaises(ValueError) as invalid:
                Shunt(value, **SCOPE)
            self.assertNotIn(value, str(invalid.exception))
        with self.assertRaises(ValueError):
            Shunt(BASE, tenant_id="", agent_id="a")

    def test_denial_requires_matching_status_code_and_message(self):
        body = {"error": {"code": "shunt_agent_killed", "message": "Stopped"}}
        self.assertIsNone(parse_shunt_decision(429, body))
        self.assertIsNone(parse_shunt_decision(451, {"error": {"code": "shunt_agent_killed"}}))
        self.assertIsNone(get_shunt_decision(RuntimeError("network failure")))
