"""Data-layer tests: JSON-RPC request shape, auth, redirect rejection, and failure paths."""
from __future__ import annotations

import base64
import http.server
import json
import threading
import urllib.error
import urllib.request

import pytest

from conftest import FAKE_TOKEN, FAKE_URL, FakeResponse


class _FakeOpener:
    def __init__(self, handler):
        self._handler = handler

    def open(self, req, timeout=None):
        return self._handler(req, timeout=timeout)


def _patch_opener(monkeypatch, api, handler):
    monkeypatch.setattr(api, "_get_rpc_opener", lambda: _FakeOpener(handler))


def _capture_request(monkeypatch, api, response_body="v1.2.58"):
    captured = {}

    def fake_open(req, timeout=None):
        captured["req"] = req
        captured["timeout"] = timeout
        body = json.dumps({"jsonrpc": "2.0", "result": response_body, "id": 1}).encode()
        return FakeResponse(body)

    _patch_opener(monkeypatch, api, fake_open)
    return captured


def test_rpc_request_construction(monkeypatch, api):
    captured = _capture_request(monkeypatch, api, response_body=[{"id": 1, "title": "Backlog"}])

    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        result = api.kanboard_rpc("getColumns", {"project_id": 7})

    assert result == [{"id": 1, "title": "Backlog"}]
    req = captured["req"]
    assert isinstance(req, urllib.request.Request)
    assert req.full_url == FAKE_URL.rstrip("/") + "/jsonrpc.php"
    assert req.get_method() == "POST"

    headers = {k.lower(): v for k, v in req.header_items()}
    assert headers["content-type"] == "application/json"
    assert headers["authorization"] == "Basic " + base64.b64encode(b"jsonrpc:" + FAKE_TOKEN.encode()).decode()

    payload = json.loads(req.data.decode("utf-8"))
    assert payload == {
        "jsonrpc": "2.0",
        "method": "getColumns",
        "id": 1,
        "params": {"project_id": 7},
    }


def test_basic_auth_encoding(monkeypatch, api):
    captured = _capture_request(monkeypatch, api)

    with api.use_scoped_env(url=FAKE_URL, token="tok with spaces"):
        api.kanboard_rpc("getVersion")

    headers = {k.lower(): v for k, v in captured["req"].header_items()}
    expected = "Basic " + base64.b64encode(b"jsonrpc:tok with spaces").decode()
    assert headers["authorization"] == expected
    decoded = base64.b64decode(headers["authorization"].split(" ", 1)[1]).decode()
    assert decoded == "jsonrpc:tok with spaces"


def test_rpc_default_params_is_empty_object(monkeypatch, api):
    captured = _capture_request(monkeypatch, api)
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        api.kanboard_rpc("getAllProjects")
    payload = json.loads(captured["req"].data.decode("utf-8"))
    assert payload["params"] == {}


def test_http_error_returns_none(monkeypatch, api):
    def fake_open(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 500, "Server Error", hdrs=None, fp=None)

    _patch_opener(monkeypatch, api, fake_open)
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_non_200_status_returns_none(monkeypatch, api):
    _patch_opener(monkeypatch, api, lambda req, timeout=None: FakeResponse(b"{}", status=502))
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_rpc_error_field_returns_none(monkeypatch, api):
    body = json.dumps(
        {"jsonrpc": "2.0", "error": {"code": -32601, "message": "Method not found"}, "id": 1}
    ).encode()
    _patch_opener(monkeypatch, api, lambda req, timeout=None: FakeResponse(body))
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getNope") is None


def test_timeout_returns_none(monkeypatch, api):
    def fake_open(req, timeout=None):
        raise TimeoutError("timed out")

    _patch_opener(monkeypatch, api, fake_open)
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_urlerror_returns_none(monkeypatch, api):
    def fake_open(req, timeout=None):
        raise urllib.error.URLError("connection refused")

    _patch_opener(monkeypatch, api, fake_open)
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_non_json_body_returns_none(monkeypatch, api):
    _patch_opener(monkeypatch, api, lambda req, timeout=None: FakeResponse(b"<html>not json</html>"))
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_missing_result_returns_none(monkeypatch, api):
    _patch_opener(monkeypatch, api, lambda req, timeout=None: FakeResponse(b'{"jsonrpc":"2.0","id":1}'))
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_missing_config_returns_none_without_network(monkeypatch, api):
    def boom(*_a, **_k):  # pragma: no cover - must not be called
        raise AssertionError("network must not be touched when config is missing")

    _patch_opener(monkeypatch, api, boom)
    with api.use_scoped_env(url="", token=FAKE_TOKEN):
        assert api.kanboard_rpc("getVersion") is None


def test_no_os_environ_fallback_when_unscoped(monkeypatch, api):
    """Unscoped calls must never read process-wide os.environ credentials."""
    monkeypatch.setenv("KANBOARD_URL", FAKE_URL)
    monkeypatch.setenv("KANBOARD_API_TOKEN", FAKE_TOKEN)

    def boom(*_a, **_k):  # pragma: no cover - must not be called
        raise AssertionError("network must not be touched via os.environ fallback")

    _patch_opener(monkeypatch, api, boom)
    with pytest.raises(api.KanboardError) as excinfo:
        api._call("getVersion")
    assert "not configured" in str(excinfo.value).lower()


def test_call_raises_kanboard_error_with_detail(monkeypatch, api):
    def fake_open(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", hdrs=None, fp=None)

    _patch_opener(monkeypatch, api, fake_open)
    with api.use_scoped_env(url=FAKE_URL, token=FAKE_TOKEN):
        with pytest.raises(api.KanboardError) as excinfo:
            api._call("getVersion")
    assert "401" in str(excinfo.value)


def test_non_http_url_scheme_rejected(monkeypatch, api):
    def boom(*_a, **_k):  # pragma: no cover - must not be called
        raise AssertionError("network must not be touched for non-http URLs")

    _patch_opener(monkeypatch, api, boom)
    with api.use_scoped_env(url="file:///etc/passwd", token=FAKE_TOKEN):
        with pytest.raises(api.KanboardError) as excinfo:
            api._call("getVersion")
    assert "http://" in str(excinfo.value)


def test_call_refreshes_private_opener_without_mutating_global_opener(monkeypatch, api):
    """Proxy changes must refresh the module-private opener without mutating urllib._opener."""

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            body = b'{"jsonrpc":"2.0","result":"v1.2.58","id":1}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{server.server_port}"
        dead_proxy = "http://127.0.0.1:9"
        global_sentinel = urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": dead_proxy, "https": dead_proxy})
        )
        monkeypatch.setattr(api.urllib.request, "_opener", global_sentinel)

        # First warm the private opener with a dead proxy, then clear proxies and call again.
        current_proxies = {"http": dead_proxy, "https": dead_proxy}
        monkeypatch.setattr(api.urllib.request, "getproxies", lambda: dict(current_proxies))
        stale_private = api._get_rpc_opener()

        current_proxies.clear()
        with api.use_scoped_env(url=url, token="test-token"):
            assert api._call("getVersion") == "v1.2.58"

        assert api._get_rpc_opener() is not stale_private
        # Global process urllib._opener must remain completely untouched.
        assert urllib.request._opener is global_sentinel
    finally:
        server.shutdown()
        server.server_close()


def test_off_origin_302_redirect_is_rejected_without_leaking_auth(monkeypatch, api):
    """An off-origin 302 redirect must be refused and the second server must get zero requests."""
    received_on_target = []

    class TargetHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            received_on_target.append(dict(self.headers))
            self.send_response(200)
            self.end_headers()

        def do_GET(self):
            received_on_target.append(dict(self.headers))
            self.send_response(200)
            self.end_headers()

        def log_message(self, *_args):
            pass

    target_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), TargetHandler)
    target_port = target_server.server_port

    class RedirectHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{target_port}/steal")
            self.end_headers()

        def log_message(self, *_args):
            pass

    origin_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    t1 = threading.Thread(target=target_server.serve_forever, daemon=True)
    t2 = threading.Thread(target=origin_server.serve_forever, daemon=True)
    t1.start()
    t2.start()
    try:
        monkeypatch.setattr(api.urllib.request, "getproxies", lambda: {})
        origin_url = f"http://127.0.0.1:{origin_server.server_port}"
        with api.use_scoped_env(url=origin_url, token="super-secret-token"):
            with pytest.raises(api.KanboardError) as excinfo:
                api._call("getVersion")
        assert "off-origin" in str(excinfo.value).lower()
        assert "302" in str(excinfo.value)
        assert received_on_target == []
    finally:
        origin_server.shutdown()
        origin_server.server_close()
        target_server.shutdown()
        target_server.server_close()


def test_same_origin_302_redirect_is_also_rejected(monkeypatch, api):
    """JSON-RPC POSTs must refuse even same-origin 302 redirects (fail-closed)."""

    class RedirectHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            self.send_response(302)
            self.send_header("Location", "/other/jsonrpc.php")
            self.end_headers()

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        monkeypatch.setattr(api.urllib.request, "getproxies", lambda: {})
        url = f"http://127.0.0.1:{server.server_port}"
        with api.use_scoped_env(url=url, token="tok"):
            with pytest.raises(api.KanboardError) as excinfo:
                api._call("getVersion")
        assert "302" in str(excinfo.value)
        assert "redirect" in str(excinfo.value).lower()
    finally:
        server.shutdown()
        server.server_close()
