"""Data-layer tests: JSON-RPC request shape, auth, and no-raise failure paths."""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request

import pytest

from conftest import FAKE_TOKEN, FAKE_URL, FakeResponse


def _capture_request(monkeypatch, api, response_body="v1.2.58"):
    captured = {}

    def fake_urlopen(req, timeout=None):
        captured["req"] = req
        captured["timeout"] = timeout
        body = json.dumps({"jsonrpc": "2.0", "result": response_body, "id": 1}).encode()
        return FakeResponse(body)

    monkeypatch.setattr(api.urllib.request, "urlopen", fake_urlopen)
    return captured


def test_rpc_request_construction(monkeypatch, api):
    captured = _capture_request(monkeypatch, api, response_body=[{"id": 1, "title": "待办"}])

    result = api.kanboard_rpc("getColumns", {"project_id": 7})

    assert result == [{"id": 1, "title": "待办"}]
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
    monkeypatch.setenv("KANBOARD_API_TOKEN", "tok with spaces")
    captured = _capture_request(monkeypatch, api)

    api.kanboard_rpc("getVersion")

    headers = {k.lower(): v for k, v in captured["req"].header_items()}
    expected = "Basic " + base64.b64encode(b"jsonrpc:tok with spaces").decode()
    assert headers["authorization"] == expected
    decoded = base64.b64decode(headers["authorization"].split(" ", 1)[1]).decode()
    assert decoded == "jsonrpc:tok with spaces"


def test_rpc_default_params_is_empty_object(monkeypatch, api):
    captured = _capture_request(monkeypatch, api)
    api.kanboard_rpc("getAllProjects")
    payload = json.loads(captured["req"].data.decode("utf-8"))
    assert payload["params"] == {}


def test_http_error_returns_none(monkeypatch, api):
    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 500, "Server Error", hdrs=None, fp=None)

    monkeypatch.setattr(api.urllib.request, "urlopen", fake_urlopen)
    assert api.kanboard_rpc("getVersion") is None


def test_non_200_status_returns_none(monkeypatch, api):
    monkeypatch.setattr(
        api.urllib.request,
        "urlopen",
        lambda req, timeout=None: FakeResponse(b"{}", status=502),
    )
    assert api.kanboard_rpc("getVersion") is None


def test_rpc_error_field_returns_none(monkeypatch, api):
    body = json.dumps(
        {"jsonrpc": "2.0", "error": {"code": -32601, "message": "Method not found"}, "id": 1}
    ).encode()
    monkeypatch.setattr(
        api.urllib.request, "urlopen", lambda req, timeout=None: FakeResponse(body)
    )
    assert api.kanboard_rpc("getNope") is None


def test_timeout_returns_none(monkeypatch, api):
    def fake_urlopen(req, timeout=None):
        raise TimeoutError("timed out")

    monkeypatch.setattr(api.urllib.request, "urlopen", fake_urlopen)
    assert api.kanboard_rpc("getVersion") is None


def test_urlerror_returns_none(monkeypatch, api):
    def fake_urlopen(req, timeout=None):
        raise urllib.error.URLError("connection refused")

    monkeypatch.setattr(api.urllib.request, "urlopen", fake_urlopen)
    assert api.kanboard_rpc("getVersion") is None


def test_non_json_body_returns_none(monkeypatch, api):
    monkeypatch.setattr(
        api.urllib.request,
        "urlopen",
        lambda req, timeout=None: FakeResponse(b"<html>not json</html>"),
    )
    assert api.kanboard_rpc("getVersion") is None


def test_missing_result_returns_none(monkeypatch, api):
    monkeypatch.setattr(
        api.urllib.request,
        "urlopen",
        lambda req, timeout=None: FakeResponse(b'{"jsonrpc":"2.0","id":1}'),
    )
    assert api.kanboard_rpc("getVersion") is None


def test_missing_config_returns_none_without_network(monkeypatch, api):
    monkeypatch.delenv("KANBOARD_URL", raising=False)

    def boom(*_a, **_k):  # pragma: no cover - must not be called
        raise AssertionError("network must not be touched when config is missing")

    monkeypatch.setattr(api.urllib.request, "urlopen", boom)
    assert api.kanboard_rpc("getVersion") is None


def test_call_raises_kanboard_error_with_detail(monkeypatch, api):
    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", hdrs=None, fp=None)

    monkeypatch.setattr(api.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(api.KanboardError) as excinfo:
        api._call("getVersion")
    assert "401" in str(excinfo.value)


def test_non_http_url_scheme_rejected(monkeypatch, api):
    monkeypatch.setenv("KANBOARD_URL", "file:///etc/passwd")

    def boom(*_a, **_k):  # pragma: no cover - must not be called
        raise AssertionError("network must not be touched for non-http URLs")

    monkeypatch.setattr(api.urllib.request, "urlopen", boom)
    with pytest.raises(api.KanboardError) as excinfo:
        api._call("getVersion")
    assert "http://" in str(excinfo.value)


def test_call_recovers_when_global_opener_holds_dead_proxy(monkeypatch, api):
    """A cached ProxyHandler pointing at a dead local proxy must not break urlopen."""
    import http.server
    import threading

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
        stale = urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": dead_proxy, "https": dead_proxy})
        )
        monkeypatch.setattr(api.urllib.request, "_opener", stale)
        monkeypatch.setattr(api.urllib.request, "getproxies", lambda: {})
        with api.use_scoped_env(url=url, token="test-token"):
            assert api._call("getVersion") == "v1.2.58"
        assert urllib.request._opener is not stale
    finally:
        server.shutdown()
        server.server_close()
