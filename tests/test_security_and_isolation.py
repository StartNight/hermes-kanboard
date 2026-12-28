"""Security, profile isolation, read-only Web vs Desktop writes, and English defaults tests."""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any, Dict, List

import pytest
from fastapi.testclient import TestClient

from conftest import FakeDashboardServices, make_test_app

PREFIX = "/api/plugins/kanboard"
ROOT = Path(__file__).resolve().parent.parent


def test_exports_dashboard_backend_not_legacy_router(api):
    """Hermes's dashboard_router() rejects modules exporting both dashboard_backend and router."""
    assert hasattr(api, "dashboard_backend")
    assert callable(getattr(api.dashboard_backend, "build_router", None))
    assert not hasattr(api, "router")


def test_http_routes_isolate_profiles_and_never_fallback_to_os_environ(monkeypatch, api):
    """HTTP handlers read secrets strictly from services.services.secrets per request."""
    # Poison process-wide os.environ to prove HTTP routes never read it.
    monkeypatch.setenv("KANBOARD_URL", "http://poison.invalid:9999")
    monkeypatch.setenv("KANBOARD_API_TOKEN", "poison-env-token")

    seen: List[tuple[str, str, str]] = []

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        url = api._url()
        token = api._token()
        seen.append((method, url, token))
        if method == "getVersion":
            return f"ver:{token}"
        if method == "getAllProjects":
            return [{"id": 1, "name": f"Proj-{token}", "owner_id": 1}]
        if method == "getAllUsers":
            return [{"id": 1, "username": "u", "name": f"User-{token}"}]
        if method in ("getOverdueTasks", "getBoard"):
            return []
        return True

    monkeypatch.setattr(api, "_call", fake_call)

    services = FakeDashboardServices(
        {"KANBOARD_URL": "http://profile-a.invalid:8080", "KANBOARD_API_TOKEN": "tok-A"}
    )
    app = make_test_app(
        api,
        services,
        prefix=PREFIX,
        desktop_principal={"purpose": "native-http", "profile_id": "a"},
    )
    client = TestClient(app)

    # Profile A health + overview (worker threads in ThreadPoolExecutor must see Profile A)
    ha = client.get(PREFIX + "/health").json()
    assert ha == {"ok": True, "kanboard_version": "ver:tok-A", "url": "http://profile-a.invalid:8080"}
    ba = client.get(PREFIX + "/board").json()
    assert ba["projects"][0]["name"] == "Proj-tok-A"
    assert ba["url"] == "http://profile-a.invalid:8080"

    # Switch active profile to Profile B (same URL, different token -> cache must NOT collide!)
    services.active = {
        "KANBOARD_URL": "http://profile-a.invalid:8080",
        "KANBOARD_API_TOKEN": "tok-B",
    }
    hb = client.get(PREFIX + "/health").json()
    assert hb == {"ok": True, "kanboard_version": "ver:tok-B", "url": "http://profile-a.invalid:8080"}
    bb = client.get(PREFIX + "/board").json()
    assert bb["cached"] is False
    assert bb["projects"][0]["name"] == "Proj-tok-B"

    # Switch active profile to unconfigured Profile C -> must fail closed despite poisoned os.environ
    services.active = {}
    hc = client.get(PREFIX + "/health").json()
    assert hc["ok"] is False
    assert "not configured" in hc["error"].lower()
    assert hc["missing_env"] == ["KANBOARD_URL", "KANBOARD_API_TOKEN"]

    # Confirm poison env was never seen in any main-thread or worker-thread RPC call
    assert all(url != "http://poison.invalid:9999" and tok != "poison-env-token" for _, url, tok in seen)


def test_web_and_anonymous_writes_are_rejected_with_403(monkeypatch, api):
    """Mutating routes must reject anonymous requests, custom-header spoofing, and browser Web Dashboard requests."""
    rpc_calls: List[str] = []

    def fake_call(method: str, params: Dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
        rpc_calls.append(method)
        if method == "getVersion":
            return "v1.2.58"
        if method == "createTask":
            return 101
        return True

    monkeypatch.setattr(api, "_call", fake_call)
    services = FakeDashboardServices()

    # 1. Anonymous / unauthenticated client (no native_http_principal, no hosted_http_authenticated)
    anon_client = TestClient(make_test_app(api, services, prefix=PREFIX))
    assert anon_client.get(PREFIX + "/health").json()["ok"] is True

    for method, path, body in (
        ("POST", "/tasks", {"project_id": 1, "title": "Hack"}),
        ("PATCH", "/task/1", {"title": "Hack"}),
        ("DELETE", "/task/1", None),
        ("POST", "/projects", {"name": "Hack"}),
        ("PUT", "/task/1/tags", {"project_id": 1, "tags": ["x"]}),
    ):
        resp = anon_client.request(
            method,
            PREFIX + path,
            json=body,
            # Custom header spoofing must never grant write access.
            headers={"X-Hermes-Desktop": "1", "X-Client-Surface": "desktop"},
        )
        assert resp.status_code == 403, f"{method} {path} should be 403 for anonymous caller"
        assert "read-only" in resp.json()["detail"].lower()

    # 2. Browser Web Dashboard client — even when hosted_http_authenticated is True,
    #    browser-enforced Origin / Sec-Fetch-* / Cookie headers must block writes!
    web_client = TestClient(
        make_test_app(api, services, prefix=PREFIX, hosted_authenticated=True)
    )
    # Read route works cleanly with browser Origin
    assert web_client.get(PREFIX + "/health", headers={"Origin": "http://localhost:9119"}).json()["ok"] is True

    for browser_headers in (
        {"Origin": "http://localhost:9119"},
        {"Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin"},
        {"Cookie": "hermes_session=abc"},
    ):
        resp = web_client.post(
            PREFIX + "/tasks",
            json={"project_id": 1, "title": "From Web"},
            headers=browser_headers,
        )
        assert resp.status_code == 403
        assert "web dashboard" in resp.json()["detail"].lower()

    # Zero mutating RPC calls should have executed
    assert rpc_calls == ["getVersion", "getVersion"]


def test_authorized_desktop_writes_succeed_in_both_in_process_and_hosted_modes(monkeypatch, api):
    """Authorized Desktop callers succeed under native_http_principal and hosted_http_authenticated."""
    monkeypatch.setattr(api, "_call", lambda method, params=None, timeout=8.0: 55 if method == "createTask" else True)
    services = FakeDashboardServices()

    # Mode 1: In-process with native_http_principal (no Origin / Sec-Fetch-* / Cookie)
    desktop_native = TestClient(
        make_test_app(
            api,
            services,
            prefix=PREFIX,
            desktop_principal={"purpose": "native-http", "profile_id": "default"},
        )
    )
    res1 = desktop_native.post(PREFIX + "/tasks", json={"project_id": 1, "title": "Desktop task"})
    assert res1.status_code == 200
    assert res1.json() == {"ok": True, "id": 55}

    # Mode 2: Hosted plugin-host with hosted_http_authenticated=True (no browser headers)
    desktop_hosted = TestClient(
        make_test_app(api, services, prefix=PREFIX, hosted_authenticated=True)
    )
    res2 = desktop_hosted.post(PREFIX + "/tasks", json={"project_id": 1, "title": "Hosted Desktop task"})
    assert res2.status_code == 200
    assert res2.json() == {"ok": True, "id": 55}


def test_backend_errors_default_to_english(monkeypatch, api):
    """Backend error strings must be English by default (zero CJK characters)."""
    services = FakeDashboardServices({})
    client = TestClient(
        make_test_app(
            api,
            services,
            prefix=PREFIX,
            desktop_principal={"purpose": "native-http", "profile_id": "default"},
        )
    )
    cjk = re.compile(r"[\u4e00-\u9fff]")

    for resp in (
        client.get(PREFIX + "/health"),
        client.get(PREFIX + "/board"),
        client.post(PREFIX + "/tasks", json={"project_id": 1, "title": ""}),
        client.post(PREFIX + "/projects", json={"name": ""}),
    ):
        payload = resp.json()
        assert payload["ok"] is False
        assert not cjk.search(payload.get("error", "")), f"Non-English error: {payload}"

    # 403 detail is also English
    anon = TestClient(make_test_app(api, services, prefix=PREFIX))
    denied = anon.post(PREFIX + "/tasks", json={"project_id": 1, "title": "x"})
    assert denied.status_code == 403
    assert not cjk.search(denied.json().get("detail", ""))


def test_web_dashboard_bundle_defaults_to_english_and_switches_on_zh():
    """dashboard/dist/index.js must default to English when locale is unset/en and switch on zh."""
    script = """
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(process.argv[1], 'utf8');

function runWithLocale(locale) {
  let registered = null;
  const elements = [];
  const React = {
    Fragment: 'Fragment',
    createElement(type, props, ...children) {
      elements.push({ type, props, children });
      return { type, props, children };
    }
  };
  const stateVals = [];
  const ctx = {
    window: {
      location: { hash: '' },
      addEventListener() {},
      removeEventListener() {},
      __HERMES_PLUGIN_SDK__: {
        locale,
        React,
        components: { Card: 'Card', CardContent: 'CardContent', Button: 'Button' },
        hooks: {
          useState(init) {
            const v = typeof init === 'function' ? init() : init;
            stateVals.push(v);
            return [v, () => {}];
          },
          useEffect() {},
          useRef(v) { return { current: v }; }
        },
        fetchJSON() { return new Promise(() => {}); }
      },
      __HERMES_PLUGINS__: { register(id, comp) { registered = comp; } }
    },
    document: { documentElement: { lang: '' } },
    Date, Math, Object, Array, String, Number, parseInt, RegExp
  };
  vm.runInNewContext(code, ctx);
  const tree = registered();
  return JSON.stringify(tree);
}

const enDefault = runWithLocale('');
const enExplicit = runWithLocale('en-US');
const frFallback = runWithLocale('fr-FR');
const zhExplicit = runWithLocale('zh-CN');

if (!enDefault.includes('Loading Kanboard')) process.exit(10);
if (!enExplicit.includes('Loading Kanboard')) process.exit(11);
if (!frFallback.includes('Loading Kanboard')) process.exit(12);
if (/[\\u4e00-\\u9fff]/.test(enDefault)) process.exit(13);
if (!zhExplicit.includes('正在读取 Kanboard')) process.exit(14);
console.log('OK');
"""
    proc = subprocess.run(
        ["node", "-e", script, str(ROOT / "dashboard" / "dist" / "index.js")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"node i18n check failed ({proc.returncode}): {proc.stderr}"
    assert "OK" in proc.stdout
