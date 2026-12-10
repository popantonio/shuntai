"""Attach Shunt credentials at the HTTPX2 transport boundary."""

import os
import re
from collections.abc import Iterator
from contextlib import contextmanager

import httpx2


def _secure_gateway(url: httpx2.URL) -> bool:
    if url.scheme == "https":
        return True
    return url.scheme == "http" and url.host in ("localhost", "127.0.0.1", "::1")


def _gateway_url(value: str) -> httpx2.URL:
    try:
        url = httpx2.URL(value)
    except httpx2.InvalidURL:
        raise ValueError("Invalid Shunt provider base URL.") from None
    if not url.is_absolute_url or any((url.userinfo, url.query, url.fragment)):
        raise ValueError("Expected an absolute base URL without credentials, query or fragment.")
    if not _secure_gateway(url):
        raise ValueError("Use HTTPS for the provider base URL or HTTP on loopback.")
    return url


def _scope_id(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}", value):
        raise ValueError("Expected a valid Shunt tenant and agent ID.")
    return value


def _inside_base(url: httpx2.URL, base: httpx2.URL) -> bool:
    if (url.scheme, url.host, url.port) != (base.scheme, base.host, base.port):
        return False
    path = url.path
    if "\\" in path or ".." in path.split("/"):
        return False
    prefix = base.path.rstrip("/")
    return path == prefix or path.startswith(prefix + "/")


class Shunt:
    """Create provider-compatible sync and async HTTP clients for a tenant and agent."""

    def __init__(self, base_url: str, *, tenant_id: str, agent_id: str) -> None:
        self._base = _gateway_url(base_url)
        self._tenant = _scope_id(tenant_id)
        self._agent = _scope_id(agent_id)

    @property
    def base_url(self) -> str:
        return str(self._base).rstrip("/")

    def http_client(self) -> httpx2.Client:
        return httpx2.Client(base_url=self.base_url, transport=_Transport(self))

    def async_http_client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(base_url=self.base_url, transport=_AsyncTransport(self))

    @contextmanager
    def _wire_request(self, request: httpx2.Request) -> Iterator[httpx2.Request]:
        if not _inside_base(request.url, self._base):
            raise ValueError("Request is outside the configured Shunt provider base URL.")
        key = os.environ.get("SHUNT_API_KEY", "")
        if not re.fullmatch(r"[!-~]+", key):
            raise ValueError("Set a valid SHUNT_API_KEY on the server.")
        headers = request.headers.copy()
        headers.update({"X-Shunt-Api-Key": key, "X-Shunt-Tenant-Id": self._tenant, "X-Shunt-Agent-Id": self._agent})
        outgoing = httpx2.Request(request.method, request.url, headers=headers,
                                 stream=request.stream, extensions=request.extensions)
        try:
            yield outgoing
        finally:
            # A transport exception may retain this request after the send.
            del outgoing.headers["X-Shunt-Api-Key"]


class _Transport(httpx2.HTTPTransport):
    def __init__(self, scope: Shunt) -> None:
        super().__init__()
        self._scope = scope

    def handle_request(self, request: httpx2.Request) -> httpx2.Response:
        with self._scope._wire_request(request) as outgoing:
            return super().handle_request(outgoing)


class _AsyncTransport(httpx2.AsyncHTTPTransport):
    def __init__(self, scope: Shunt) -> None:
        super().__init__()
        self._scope = scope

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        with self._scope._wire_request(request) as outgoing:
            return await super().handle_async_request(outgoing)
